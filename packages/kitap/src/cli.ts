import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Length } from "./book";
import { INTERPRET_SCHEMA, runLiveAgent, SUMMARY_SCHEMA } from "./canli";
import type { SummaryOutput } from "./canli";
import { Run, STEPS } from "./run";
import type { CheckResult, Step } from "./run";
import {
  botTest,
  buildGame,
  checkAudio,
  checkContinuity,
  checkDirection,
  checkEdits,
  checkExtras,
  checkJudge,
  checkRelease,
  checkScenes,
  checkStructure,
  checkVisualReview,
  checkVisuals,
  chooseStructure,
  makeGroups,
  writePaths,
  writePilot,
  writeReport,
} from "./stages";
import type { NodeCheck } from "./stages";

// The orchestrator's only tool besides its agents. Runs from studio/ as ./bin/kitap.
const USAGE = `Kullanım:
  kitap yeni "<fikir>" [--tur T] [--ton T] [--uzunluk tam|hizli] [--ad koşu-adı]
  kitap kontrol <koşu> <adım> [tur]
      hikâye: fikir | dunya | tretman | kk1 | onay1
      yapı:   yapi | yonetim | onay2
      içerik: sahneler | kk4 | duzelti | ekler
      plan:   gorsel | ses | onay3
      yayın:  kk5 | bot | onay4
  kitap sec <koşu> <dunya|tretman|yapi>
  kitap gruplar <koşu>        sahne yazarlarına düğüm grupları
  kitap yollar <koşu>         KK 4 için örnek oynanışlar (yollar.md)
  kitap pilot <koşu>          Onay 3 için pilot sahneler (pilot.md)
  kitap derle <koşu>          oyun/game.json
  kitap uret <koşu> [--gorsel threejs|comfyui|api] [--ses tarayici|say|elevenlabs|piper] [--sadece d1,d2]
  kitap rapor <koşu>          rapor.md (Onay 4 bunu okur)
  kitap oyna <koşu> [--port N] [--yorumcusuz]
  kitap durum <koşu>
  kitap not <koşu> "<karar>"`;

// bin/kitap passes the studio folder; it lives outside the repo (e.g. ~/Desktop/studio).
const studio = process.env.KITAP_STUDIO ?? fileURLToPath(new URL("../../../studio/", import.meta.url));
const runsDir = join(studio, "runs");
const [command, ...rest] = process.argv.slice(2);

const VALUED = new Set(["--tur", "--ton", "--uzunluk", "--ad", "--gorsel", "--ses", "--sadece", "--port"]);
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

function print(step: string, round: number, result: CheckResult & { redo?: string[]; target?: string }): never {
  const label = result.passed ? "GEÇTİ" : result.stop ? "DURDU" : result.formatError ? "BİÇİM HATASI" : "RET";
  console.log(`${step} tur ${round}: ${label} (puan ${Number.isInteger(result.score) ? result.score : result.score.toFixed(1)})`);
  for (const note of result.notes.slice(0, 40)) console.log(`- ${note}`);
  if (result.notes.length > 40) console.log(`- … ${result.notes.length - 40} not daha (kapilar.jsonl)`);
  if (result.formatError) console.log("→ aynı ajan aynı dosyayı yukarıdaki hatalara göre yeniden yazsın; bu bir tur sayılmaz.");
  if (result.feedbackFile) console.log(`→ geri bildirim: ${result.feedbackFile}`);
  if (result.redo?.length) console.log(`→ yeniden yazılacak: ${result.redo.join(", ")}`);
  if (result.target) console.log(`→ hedef: ${result.target}`);
  process.exit(result.passed ? 0 : 1);
}

switch (command) {
  case "yeni": {
    const idea = positional.join(" ").trim();
    const length = Length.safeParse(flag("--uzunluk") ?? "tam");
    if (!idea || !length.success) fail(USAGE);
    const id = flag("--ad") ?? `${stamp()}-${slug(idea)}`;
    Run.create(runsDir, id, { idea, genre: flag("--tur"), tone: flag("--ton"), length: length.data! });
    console.log(`koşu: ${id}\nklasör: runs/${id}`);
    break;
  }
  case "kontrol": {
    const [id, step, roundArg] = positional;
    const run = open(id);
    const round = Number(roundArg ?? 1);
    if (STEPS.includes(step as Step)) print(step!, round, run.check(step as Step, round));
    const later: Record<string, () => CheckResult | NodeCheck> = {
      yapi: () => checkStructure(run, round),
      yonetim: () => checkDirection(run, round),
      onay2: () => checkJudge(run, "onay2", round),
      sahneler: () => checkScenes(run, round),
      kk4: () => checkContinuity(run, round),
      duzelti: () => checkEdits(run),
      ekler: () => checkExtras(run),
      gorsel: () => checkVisuals(run, round),
      ses: () => checkAudio(run, round),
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
      const chosen = chooseStructure(run);
      console.log(chosen.usable ? `yapi: ${chosen.round}. tur seçildi${chosen.passed ? " (onaylı)" : " (onaylanmadı, en iyi sürüm)"} → yapi.json, yonetim.json, iskelet.md` : "yapi: kod kapılarından geçen tur yok; hat durmalı.");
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
  case "rapor":
    console.log(`→ ${writeReport(open(positional[0]))}`);
    break;
  case "uret": {
    const run = open(positional[0]);
    const image = flag("--gorsel") ?? "threejs";
    const voice = ({ tarayici: "browser", say: "say", elevenlabs: "elevenlabs", piper: "piper" } as Record<string, string>)[flag("--ses") ?? "tarayici"];
    if (!["threejs", "comfyui", "api"].includes(image) || !voice) fail(USAGE);
    const { produce, checkProduction, UretimHatasi } = await import("@oyun/uretim");
    const gameDir = run.path("oyun");
    const only = flag("--sadece")?.split(",").filter(Boolean);
    let game: Awaited<ReturnType<typeof produce>>;
    try {
      game = await produce(run.read("oyun/game.json") as never, {
        gameDir,
        image: image as "threejs",
        voice: voice as "browser",
        only,
        configDir: join(studio, "uretim"),
        log: (line: string) => console.log(`  ${line}`),
      });
    } catch (error) {
      if (!(error instanceof UretimHatasi)) throw error;
      // Keep what was produced; a re-run only retries what failed.
      run.write("oyun/game.json", error.game);
      print("kk6", 1, run.record("kk6", 1, { passed: false, score: -error.failures.length, notes: [`${error.failures.length} varlık üretilemedi; aynı komutu yeniden çalıştırmak yalnızca bunları dener.`, ...error.failures.slice(0, 20).map((f) => `${f.id}: ${f.message}`)] }));
    }
    run.write("oyun/game.json", game);
    const kk6 = await checkProduction(game, gameDir, { image: image as "threejs", voice: voice as "browser" });
    const notes = kk6.findings.map((f: { node?: string; message: string }) => (f.node ? `[${f.node}] ${f.message}` : f.message));
    print("kk6", 1, run.record("kk6", 1, { passed: kk6.passed, score: -notes.length, notes: notes.length ? notes : [`görsel: ${image}, ses: ${voice}`] }));
  }
  case "oyna": {
    const run = open(positional[0]);
    if (!run.has("oyun/game.json")) fail("Önce: kitap derle <koşu>");
    const dist = fileURLToPath(new URL("../../player/dist/index.html", import.meta.url));
    if (!existsSync(dist)) {
      console.log("Oynatıcı derleniyor…");
      const repo = fileURLToPath(new URL("../../../", import.meta.url));
      const built = spawnSync("npm", ["run", "oynatici:derle", "--silent"], {
        cwd: repo,
        stdio: "inherit",
        timeout: 180_000,
        // npm is npm.cmd on Windows, which needs a shell.
        shell: process.platform === "win32",
      });
      if (built.status !== 0) fail("Oynatıcı derlenemedi.");
    }
    const { startServer } = await import("@oyun/player/server");
    const live = !rest.includes("--yorumcusuz");
    await startServer({
      gameDir: run.path("oyun"),
      port: Number(flag("--port") ?? 4173),
      api: live
        ? {
            interpret: (body: unknown) => runLiveAgent<{ intent: string | null }>(studio, "yorumcu", body, INTERPRET_SCHEMA, 15_000),
            summarize: (body: unknown) => runLiveAgent<SummaryOutput>(studio, "ozet", body, SUMMARY_SCHEMA, 40_000),
          }
        : undefined,
    });
    console.log("Durdurmak için Ctrl+C.");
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
