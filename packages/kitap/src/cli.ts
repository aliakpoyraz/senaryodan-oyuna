import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Card, cardEntries, Length, Treatment, World } from "./book";
import { nameTokens } from "./checks";
import { extractFrames } from "./kareler";
import { checkUi, checkUiJudge } from "./arayuz";
import { Run, STEPS } from "./run";
import type { CheckResult, Step } from "./run";
import {
  auditFlow,
  auditGame,
  botTest,
  buildGame,
  checkAudio,
  checkCastList,
  checkContinuity,
  checkDirection,
  checkEdits,
  checkExtras,
  checkOzet,
  checkReading,
  checkYorum,
  checkJudge,
  checkRelease,
  checkScenes,
  checkStructure,
  checkVisualReview,
  checkVisuals,
  chooseStructure,
  makeGroups,
  startRepair,
  writePaths,
  writePilot,
  writeReport,
} from "./stages";
import type { NodeCheck } from "./stages";

// The orchestrator's only tool besides its agents. Runs from studio/ as ./bin/kitap.
const USAGE = `Kullanım:
  kitap yeni "<fikir>" [--tur T] [--ton T] [--uzunluk tam|hizli] [--kart '<json>'|kart.json] [--ad koşu-adı]
      kart (hepsi isteğe bağlı, her biri en çok 80 karakter): {"ad","yer","esya","korku","yoldas"}
  kitap kontrol <koşu> <adım> [tur]
      hikâye: fikir | dunya | tretman | kk1 | onay1
      yapı:   yapi | yonetim | onay2 | kadro (yalnızca onarımda)
      içerik: sahneler | kk4 | okur | duzelti [tur] | ekler | yorum [tur] | ozet [tur]
      plan:   gorsel | ses | arayuz | onayarayuz | onay3
      yayın:  kk5 | bot | onay4
  kitap sec <koşu> <dunya|tretman|yapi> [--zorla]   (--zorla: yapıda Onay 2'siz en iyi turu al)
  kitap gruplar <koşu>        sahne yazarlarına düğüm grupları
  kitap yollar <koşu>         KK 4 ve ilk okur için örnek oynanışlar (yollar.md; her düğüm en az bir kez)
  kitap pilot <koşu>          Onay 3 için pilot sahneler (pilot.md)
  kitap derle <koşu>          oyun/game.json
  kitap uret <koşu> [--gorsel threejs|comfyui|api|minimax] [--video yok|comfyui|minimax] [--hizli | --video-kapsam tumu|onemli] [--ses tarayici|otomatik|say|elevenlabs|piper] [--dudaksiz] [--sadece d1,d2] [--tahmin]
      --ses otomatik: ELEVENLABS_API_KEY varsa ElevenLabs (kredi harcar), yoksa yerel Piper
  kitap lora <koşu> [--tek] [--sadece k1,k2] [--veri]
      ana karakterlere LoRA: her biri için ~30 hareketlik eğitim verisi (FLUX.2 klein, ana.png'den)
      ve etiketleri, sonra AI Toolkit ile LoRA: Z-Image Turbo (~50 dk/karakter) ya da LORA_MODEL=sdxl /
      COMFYUI_GORSEL=sdxl-lora ile fotoğerçekçi RealVisXL SDXL (1024 px, ~35 dk); lora/loralar.json'a
      yazar, COMFYUI_GORSEL=zimage-lora|sdxl-lora ile uret bunları kullanır. --tek: en çok bir karakter eğitir
      (yeniden çalıştırınca sıradakine geçer); --veri: yalnız eğitim verisi. Bitince "LORA HAZIR".
  kitap denetle <koşu | game.json>
      akış denetimi: diyalog payı, konuşanın ekranda olması, boş, tekrar eden ve donan planlar. Koşuda her
      düğümün bulgusunu ajanının geri bildirimine (sahneler/, gorsel/) yazar; bitmiş oyunun onarımı buradan başlar.
  kitap onar [koşu] [--surdur]
      bitmiş oyunun onarımını başlatır (ya da sürdürür; koşu verilmezse en son bitmiş oyun): sıradaki adımı kitap durum söyler, ayrıntı CLAUDE.md "Onarım".
      --surdur: yalnızca süren onarımı sürdürür; yenisini açmaz; çıkış kodu onarım bittiyse 4, hiç açılmadıysa 3
  kitap rapor <koşu>          rapor.md (Onay 4 bunu okur)
  kitap hazirlik [--gorsel …] [--video …] [--ses …] [--dudaksiz] [--denemesiz | --yeniden]
      hattı başlatmadan önce bu bilgisayarı denetler (uret'in bayraklarıyla); ComfyUI kullanılıyorsa
      ilk seferde bir deneme üretimi yapar (bellek ve süre). Hata varsa çıkış kodu 1.
  kitap oyna <koşu> [--port N]
  kitap paket <koşu>          yayin/ klasörü: güncel oynatıcı + oyun, statik barındırıcıya (Netlify) olduğu gibi yüklenir
  kitap durum <koşu>
  kitap not <koşu> "<karar>"`;

// bin/kitap passes the studio folder; by default it is the repo's studio/.
const studio = process.env.KITAP_STUDIO ?? fileURLToPath(new URL("../../../studio/", import.meta.url));
const runsDir = join(studio, "runs");
const [command, ...rest] = process.argv.slice(2);

/** The latest run that became a game. */
function newestGame(): string {
  const runs = existsSync(runsDir) ? readdirSync(runsDir).filter((d) => /^\d{8}-\d{4}/.test(d) && existsSync(join(runsDir, d, "oyun", "game.json"))) : [];
  return runs.sort().at(-1) ?? fail("runs/ altında bitmiş oyun yok.");
}

const VALUED = new Set(["--tur", "--ton", "--uzunluk", "--ad", "--kart", "--gorsel", "--video", "--ses", "--sadece", "--port", "--video-kapsam"]);
const flag = (name: string) => {
  const at = rest.indexOf(name);
  return at >= 0 ? rest[at + 1] : undefined;
};
const positional = rest.filter((a, i) => !a.startsWith("--") && !VALUED.has(rest[i - 1] ?? ""));
const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};
const open = (id: string | undefined): Run => {
  const dir = join(runsDir, id ?? fail(USAGE));
  if (!existsSync(dir)) fail(`Böyle bir koşu yok: runs/${id}`);
  return new Run(dir);
};

/** The production flags `uret` and `hazirlik` share. */
function productionFlags() {
  const image = flag("--gorsel") ?? "threejs";
  const voice = ({ tarayici: "browser", otomatik: "auto", say: "say", elevenlabs: "elevenlabs", piper: "piper" } as Record<string, string>)[flag("--ses") ?? "tarayici"];
  const video = ({ yok: "none", comfyui: "comfyui", minimax: "minimax" } as Record<string, string>)[flag("--video") ?? "yok"];
  if (!["threejs", "comfyui", "api", "minimax"].includes(image) || !voice || !video) fail(USAGE);
  return { image: image as "threejs" | "comfyui" | "api" | "minimax", video: video as "none" | "comfyui" | "minimax", voice: voice as "browser" | "auto", lipsync: !rest.includes("--dudaksiz") };
}

const LEVEL_LABEL = { tamam: "TAMAM", bilgi: "     ", uyari: "UYARI", hata: "HATA " } as const;

function printFinding(f: { level: keyof typeof LEVEL_LABEL; text: string; fix?: string }): void {
  console.log(`  ${LEVEL_LABEL[f.level]}  ${f.text}`);
  if (f.fix) console.log(`         → ${f.fix}`);
}

function print(step: string, round: number, result: CheckResult & { redo?: string[]; reedit?: string[]; target?: string }): never {
  const label = result.passed ? "GEÇTİ" : result.stop ? "DURDU" : result.formatError ? "BİÇİM HATASI" : "RET";
  console.log(`${step} tur ${round}: ${label} (puan ${Number.isInteger(result.score) ? result.score : result.score.toFixed(1)})`);
  for (const note of result.notes.slice(0, 40)) console.log(`- ${note}`);
  if (result.notes.length > 40) console.log(`- … ${result.notes.length - 40} not daha (kapilar.jsonl)`);
  if (result.formatError) console.log("→ aynı ajan aynı dosyayı yukarıdaki hatalara göre yeniden yazsın; bu bir tur sayılmaz.");
  if (result.feedbackFile) console.log(`→ geri bildirim: ${result.feedbackFile}`);
  if (result.redo?.length) console.log(`→ yeniden yazılacak: ${result.redo.join(", ")}`);
  if (result.reedit?.length) console.log(`→ Türkçe editörden yeniden geçecek: ${result.reedit.join(", ")}`);
  if (result.target) console.log(`→ hedef: ${result.target}`);
  process.exit(result.passed ? 0 : 1);
}

switch (command) {
  case "yeni": {
    const idea = positional.join(" ").trim();
    const length = Length.safeParse(flag("--uzunluk") ?? "tam");
    if (!idea || !length.success) fail(USAGE);
    const id = flag("--ad") ?? `${stamp()}-${slug(idea)}`;
    const kart = readCard(flag("--kart"));
    const kacinilacak = recentRuns(runsDir);
    Run.create(runsDir, id, { idea, genre: flag("--tur"), tone: flag("--ton"), length: length.data!, ...(kart ? { kart } : {}), ...(kacinilacak ? { kacinilacak } : {}) });
    console.log(`koşu: ${id}\nklasör: runs/${id}`);
    if (kart) console.log(`kart: ${cardEntries(kart).map(([k, v]) => `${k}=${v}`).join(", ")}`);
    if (kacinilacak) console.log(`kaçınılacak adlar: ${kacinilacak.adlar.join(", ") || "-"}`);
    break;
  }
  case "kontrol": {
    const [id, step, roundArg] = positional;
    const run = open(id);
    const round = Number(roundArg ?? 1);
    if (STEPS.includes(step as Step)) print(step!, round, run.check(step as Step, round));
    // Downloads fonts and takes screenshots, so it is the one asynchronous check.
    if (step === "arayuz") print(step, round, await checkUi(run, round));
    const later: Record<string, () => CheckResult | NodeCheck> = {
      yapi: () => checkStructure(run, round),
      yonetim: () => checkDirection(run, round),
      kadro: () => checkCastList(run),
      onay2: () => checkJudge(run, "onay2", round),
      sahneler: () => checkScenes(run, round),
      kk4: () => checkContinuity(run, round),
      okur: () => checkReading(run, round),
      duzelti: () => checkEdits(run, round),
      ekler: () => checkExtras(run),
      yorum: () => checkYorum(run, round),
      ozet: () => checkOzet(run, round),
      gorsel: () => checkVisuals(run, round),
      ses: () => checkAudio(run, round),
      onayarayuz: () => checkUiJudge(run, round),
      onay3: () => checkJudge(run, "onay3", round),
      kk5: () => checkVisualReview(run, round),
      bot: () => botTest(run),
      onay4: () => checkRelease(run, round),
    };
    const check = later[step ?? ""] ?? fail(USAGE);
    print(step!, round, check());
  }
  case "sec": {
    const [id, base] = positional;
    const run = open(id);
    if (base === "yapi") {
      const chosen = chooseStructure(run, rest.includes("--zorla"));
      console.log(
        chosen.usable
          ? `yapi: ${chosen.round}. tur seçildi${chosen.passed ? " (onaylı)" : " (onaylanmadı, --zorla ile en iyi sürüm)"} → yapi.json, yonetim.json, iskelet.md`
          : "yapi: hem kod kapılarından (son dağılımı dahil) hem Onay 2'den geçen tur yok; hat içerik aşamasından önce durmalı.",
      );
      process.exit(chosen.usable ? 0 : 1);
    }
    if (base !== "dunya" && base !== "tretman") fail(USAGE);
    const chosen = run.choose(base as "dunya" | "tretman");
    console.log(`${base}: ${chosen.round}. tur seçildi${chosen.passed ? " (onaylı)" : " (onaylanmadı, en iyi sürüm)"} → ${base}.json`);
    process.exit(base === "dunya" && !chosen.passed ? 1 : 0);
  }
  case "gruplar": {
    const groups = makeGroups(open(positional[0]));
    groups.forEach((g, i) => console.log(`grup ${i + 1}: ${g.join(", ")}`));
    console.log(`→ gruplar.json (${groups.length} grup, ${groups.flat().length} düğüm)`);
    break;
  }
  case "yollar":
    console.log(`→ ${writePaths(open(positional[0]))}`);
    break;
  case "pilot":
    console.log(`pilot düğümler: ${writePilot(open(positional[0])).join(", ")}\n→ pilot.md`);
    break;
  case "derle":
    print("derleme", 1, buildGame(open(positional[0])));
  case "onar": {
    const run = open(positional[0] ?? newestGame());
    const title = (run.read("oyun/game.json") as { meta?: { title?: string } }).meta?.title;
    // For ONAR.cmd, which asks after every session: is there a step left? A finished repair is not started over.
    if (rest.includes("--surdur") && !run.repairPending()) {
      const finished = run.repair() !== undefined;
      console.log(`${finished ? "Bu oyunun onarımı bitmiş" : "Süren onarım yok"}: ${basename(run.dir)}`);
      process.exitCode = finished ? 4 : 3;
      break;
    }
    console.log(`Onarılacak koşu: ${basename(run.dir)}${title ? ` (${title})` : ""}`);
    for (const note of startRepair(run)) console.log(note);
    console.log(`sıradaki: ${run.next()}`);
    break;
  }
  case "denetle": {
    const target = positional[0];
    const bare = target?.endsWith(".json");
    const audit = bare ? auditGame(JSON.parse(readFileSync(isAbsolute(target!) ? target! : join(process.env.INIT_CWD ?? process.cwd(), target!), "utf8"))) : auditFlow(open(target));
    console.log(audit.line);
    for (const note of audit.notes) console.log(`- ${note}`);
    if (audit.guessed) console.log("Not: düğümlerde kadro (cast) yok, sahnede kimin olduğu tahmin edildi. Onarımda önce kadro.json yazılır.");
    console.log(audit.scenes.length ? `→ sahne-yazari yeniden yazacak (${audit.scenes.length}): ${audit.scenes.join(", ")}` : "→ sahne metinlerinde düzeltilecek düğüm yok");
    console.log(audit.shots.length ? `→ gorsel-yonetmen yeniden yazacak (${audit.shots.length}): ${audit.shots.join(", ")}` : "→ planlarda düzeltilecek düğüm yok");
    break;
  }
  case "rapor": {
    // Onay 4 reads the sample playthroughs too: rebuild them from the text that ships,
    // or a fix made after the last `kitap yollar` reads as if it were still missing.
    const run = open(positional[0]);
    console.log(`→ ${writePaths(run)}\n→ ${writeReport(run)}`);
    break;
  }
  case "hazirlik": {
    const settings = productionFlags();
    const { checkReadiness } = await import("./hazirlik");
    console.log("Hazırlık kontrolü");
    const report = await checkReadiness({
      studio,
      ...settings,
      smoke: rest.includes("--denemesiz") ? "never" : rest.includes("--yeniden") ? "always" : "auto",
      report: printFinding,
    });
    const errors = report.findings.filter((f) => f.level === "hata").length;
    const warnings = report.findings.filter((f) => f.level === "uyari").length;
    console.log(report.ready ? `HAZIR${warnings ? ` (${warnings} uyarı)` : ""}` : `HAZIR DEĞİL: ${errors} hata. Yukarıdaki HATA satırlarını giderip yeniden çalıştırın.`);
    process.exit(report.ready ? 0 : 1);
  }
  case "lora": {
    const run = open(positional[0]);
    const { prepareLoras } = await import("@oyun/uretim");
    const summary = await prepareLoras({
      game: run.read("oyun/game.json") as never,
      runDir: run.path(""),
      configDir: join(studio, "uretim"),
      only: flag("--sadece")?.split(",").filter(Boolean),
      one: rest.includes("--tek"),
      dataOnly: rest.includes("--veri"),
      log: (line: string) => console.log(`  ${line}`),
    });
    const names = summary.plans.map((p) => `${p.id} (${p.shots} çekim, tetik ${p.trigger})`).join(", ");
    console.log(`  karakterler: ${names || "yok"}`);
    if (summary.remaining.length) console.log(`LORA EKSİK: ${summary.remaining.join(", ")} (aynı komutu yeniden çalıştırın)`);
    else console.log(`LORA HAZIR: ${summary.ready.join(", ") || "eğitilecek karakter yok"}`);
    break;
  }

  case "uret": {
    const run = open(positional[0]);
    // Character LoRAs of this run (kitap lora) for COMFYUI_GORSEL=zimage-lora / sdxl-lora.
    if (!process.env.LORA_KAYIT && existsSync(run.path("lora/loralar.json"))) process.env.LORA_KAYIT = run.path("lora/loralar.json");
    const image = flag("--gorsel") ?? "threejs";
    const requested = ({ tarayici: "browser", otomatik: "auto", say: "say", elevenlabs: "elevenlabs", piper: "piper" } as Record<string, string>)[flag("--ses") ?? "tarayici"];
    const video = ({ yok: "none", comfyui: "comfyui", minimax: "minimax" } as Record<string, string>)[flag("--video") ?? "yok"];
    // --hizli: clips only for the key shots (first shot of every scene, motion "full"), at most 3 s.
    const fast = rest.includes("--hizli");
    const videoScope = ({ tumu: "all", onemli: "key" } as Record<string, string>)[flag("--video-kapsam") ?? (fast ? "onemli" : "tumu")];
    if (!["threejs", "comfyui", "api", "minimax"].includes(image) || !requested || !video || !videoScope) fail(USAGE);
    const { produce, checkProduction, UretimHatasi, estimateProduction, formatDuration, resolveVoiceMode } = await import("@oyun/uretim");
    // Checked against what actually runs: "otomatik" becomes ElevenLabs or Piper here.
    const voice = resolveVoiceMode(requested as "auto");
    if (requested === "auto") console.log(`  ses: ${voice === "elevenlabs" ? "ElevenLabs (ELEVENLABS_API_KEY var; kredi harcar)" : "Piper (yerel model; ELEVENLABS_API_KEY yok)"}`);
    const maxClipSeconds = fast ? 3 : undefined;
    const lipsync = !rest.includes("--dudaksiz");
    const gameDir = run.path("oyun");
    const configDir = join(studio, "uretim");
    const { checkReadiness, measuredRates } = await import("./hazirlik");
    // Timings measured by `kitap hazirlik` on this computer beat the guessed rates.
    const measured = measuredRates(studio);
    Object.assign(process.env, measured);
    if (Object.keys(measured).length) console.log("  tahmin: bu bilgisayarda ölçülen sürelerle (kitap hazirlik)");
    if (!rest.includes("--tahmin") && (image !== "threejs" || video !== "none" || voice !== "browser")) {
      // The quick half of `kitap hazirlik`: a missing model fails here, not hours in.
      const pre = await checkReadiness({ studio, image: image as "threejs", video: video as "none", voice, lipsync, smoke: "never", general: false, report: (f) => (f.level === "uyari" || f.level === "hata") && printFinding(f) });
      if (!pre.ready) fail("Üretim başlatılmadı: hazırlık kontrolünde hata var (ayrıntı: ./bin/kitap hazirlik <aynı bayraklar>).");
    }
    const only = flag("--sadece")?.split(",").filter(Boolean);
    // The published game of a repair and what this run made so far: their unchanged shots are not made again.
    const kept = existsSync(run.path("onarim")) ? readdirSync(run.path("onarim")).filter((f) => /^game-.*\.json$/.test(f)).map((f) => `onarim/${f}`) : [];
    const estimate = estimateProduction(run.read("oyun/game.json") as never, {
      previous: [...kept, "oyun/game.json"].map((f) => run.read(f) as never),
      image: image as "threejs",
      video: video as "none",
      videoScope: videoScope as "all",
      only,
      voice: voice as "browser",
      maxClipSeconds,
      lipsync,
      configDir,
    });
    if (estimate.images + estimate.clips + estimate.lipsync > 0) {
      const lips = estimate.lipsync ? `, ${estimate.lipsync} dudak senkronu` : "";
      const total = estimate.videoSeconds ? `, toplam ${formatDuration(estimate.videoSeconds)} video` : "";
      console.log(`  tahmini süre: ${formatDuration(estimate.seconds)} (üretilecek ${estimate.images} görsel, ${estimate.clips} klip${lips}${total}; değişmeyen planlar sayılmaz)`);
      if (estimate.videoCostUsd !== undefined) console.log(`  MiniMax klip maliyeti: en çok ~$${estimate.videoCostUsd.toFixed(2)} (liste fiyatı; görseller ayrıca ücretlendirilir)`);
    }
    if (rest.includes("--tahmin")) break;
    let game: Awaited<ReturnType<typeof produce>>;
    try {
      game = await produce(run.read("oyun/game.json") as never, {
        gameDir,
        image: image as "threejs",
        voice: voice as "browser",
        video: video as "none",
        videoScope: videoScope as "all",
        maxClipSeconds,
        lipsync,
        only,
        configDir,
        log: (line: string) => console.log(`  ${line}`),
      });
    } catch (error) {
      if (!(error instanceof UretimHatasi)) throw error;
      // Keep what was produced; a re-run only retries what failed.
      run.write("oyun/game.json", error.game);
      if (video !== "none" && lipsync && !only && error.failures.every((f) => f.id.startsWith("vid/lip/"))) {
        run.record("konusma", 1, { passed: false, score: -error.failures.length, notes: [`${error.failures.length} konuşan klip üretilemedi`] });
      }
      print("kk6", 1, run.record("kk6", 1, { passed: false, score: -error.failures.length, notes: [`${error.failures.length} varlık üretilemedi; aynı komutu yeniden çalıştırmak yalnızca bunları dener.`, ...error.failures.slice(0, 20).map((f) => `${f.id}: ${f.message}`)] }));
    }
    run.write("oyun/game.json", game);
    const kk6 = await checkProduction(game, gameDir, { image: image as "threejs", voice: voice as "browser", video: video as "none", videoScope: videoScope as "all" });
    const notes = kk6.findings.map((f: { node?: string; message: string }) => (f.node ? `[${f.node}] ${f.message}` : f.message));
    if (video !== "none") {
      // KK 5 looks at clips through stills: three frames of each.
      const frames = extractFrames(run, game as never);
      console.log(`  KK 5 için kareler: ${frames.clips} klip${frames.note ? ` (${frames.note})` : ""}`);
    }
    // The last stage of a repair (Run.repairNext) waits for this line.
    if (video !== "none" && lipsync && !only) run.record("konusma", 1, { passed: true, score: 0, notes: [`${Object.keys(game.assets ?? {}).filter((id) => id.startsWith("vid/lip/")).length} konuşan klip`] });
    print("kk6", 1, run.record("kk6", 1, { passed: kk6.passed, score: -notes.length, notes: notes.length ? notes : [`görsel: ${image}, video: ${video}, ses: ${voice}`] }));
    break;
  }
  case "oyna": {
    const run = open(positional[0]);
    if (!run.has("oyun/game.json")) fail("Önce: kitap derle <koşu>");
    const { ensurePlayer } = await import("@oyun/player/build");
    await ensurePlayer();
    const { startServer } = await import("@oyun/player/server");
    // --yorumcusuz is still accepted: play needs no agent anymore, free text and the summary come from the build.
    await startServer({ gameDir: run.path("oyun"), port: Number(flag("--port") ?? 4173) });
    console.log("Durdurmak için Ctrl+C.");
    break;
  }
  case "paket": {
    const run = open(positional[0]);
    if (!run.has("oyun/game.json")) fail("Önce: kitap derle <koşu>");
    const { ensurePlayer, packGame } = await import("@oyun/player/build");
    await ensurePlayer();
    const { files, bytes } = packGame(run.path("oyun"), run.path("yayin"));
    run.record("paket", 1, { passed: true, score: 0, notes: [`${files} dosya`] });
    console.log(`Yayın klasörü hazır: ${run.path("yayin")} (${files} dosya, ${Math.round(bytes / 1024 ** 2)} MB)`);
    console.log("Bu klasörün tamamını statik barındırıcıya yükle (Netlify: Deploys sekmesine sürükle-bırak). Oynatıcı ve oyun birlikte güncellenir.");
    break;
  }
  case "durum": {
    const run = open(positional[0]);
    const seen = new Map<string, string>();
    for (const g of run.gates()) seen.set(`${g.step}#${g.round}`, `${g.step} tur ${g.round}: ${g.passed ? "geçti" : g.formatError ? "biçim hatası" : "ret"}`);
    for (const line of seen.values()) console.log(line);
    console.log(`sıradaki: ${run.next()}`);
    break;
  }
  case "not": {
    const [id, ...text] = positional;
    open(id).note(text.join(" "));
    break;
  }
  default:
    fail(USAGE);
}

/** The player card from a JSON string or a JSON file; empty fields are dropped. */
function readCard(arg: string | undefined): Card | undefined {
  if (!arg) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(arg.trim().startsWith("{") ? arg : readFileSync(arg, "utf8"));
  } catch (error) {
    return fail(`--kart okunamadı: ${(error as Error).message}`);
  }
  const cleaned = Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([, v]) => typeof v !== "string" || v.trim() !== ""));
  const card = Card.safeParse(cleaned);
  if (!card.success) return fail(`--kart geçersiz: ${card.error.issues.map((i) => `${i.path.join(".") || "(kök)"}: ${i.message}`).join("; ")}\nAlanlar: ad, yer, esya, korku, yoldas; her biri en çok 80 karakter.`);
  return cardEntries(card.data).length ? card.data : undefined;
}

/** Character names and themes of the last runs: the next run should not reuse them. */
function recentRuns(dir: string, count = 5): { adlar: string[]; temalar: string[] } | undefined {
  if (!existsSync(dir)) return undefined;
  const adlar = new Set<string>();
  const temalar: string[] = [];
  const runs = readdirSync(dir).filter((d) => /^\d{8}-\d{4}/.test(d)).sort().reverse();
  let used = 0;
  for (const id of runs) {
    if (used >= count) break;
    const world = World.safeParse(readJson(join(dir, id, "dunya.json")));
    // Older runs predate the current world schema; their names still count.
    const names = world.success ? world.data.characters.map((c) => c.name) : namesOf(readJson(join(dir, id, "dunya.json")));
    const treatment = Treatment.safeParse(readJson(join(dir, id, "tretman.json")));
    const theme = treatment.success ? treatment.data.theme : themeOf(readJson(join(dir, id, "tretman.json")));
    if (names.length === 0 && !theme) continue;
    used++;
    for (const name of names) for (const token of nameTokens(name)) adlar.add(token);
    if (theme) temalar.push(theme);
  }
  return adlar.size || temalar.length ? { adlar: [...adlar], temalar } : undefined;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function namesOf(world: unknown): string[] {
  const characters = (world as { characters?: { name?: unknown }[] } | undefined)?.characters;
  return Array.isArray(characters) ? characters.map((c) => c.name).filter((n): n is string => typeof n === "string") : [];
}

function themeOf(treatment: unknown): string | undefined {
  const theme = (treatment as { theme?: unknown } | undefined)?.theme;
  return typeof theme === "string" ? theme : undefined;
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function slug(text: string): string {
  const map: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" };
  return (
    text
      .toLocaleLowerCase("tr")
      .replace(/[çğıöşü]/g, (c) => map[c] ?? c)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .split("-")
      .slice(0, 4)
      .join("-") || "kosu"
  );
}
