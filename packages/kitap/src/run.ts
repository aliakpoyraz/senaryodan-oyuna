import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import * as z from "zod";
import type { Personal } from "@oyun/schema";
import { Approval, Brief, KK1Rubric, Request, Treatment, World } from "./book";
import { checkBriefCard, checkKK1Quotes, checkTreatment, checkWorld, kk1Passed, worldWarnings } from "./checks";

/**
 * A run folder is the game book on disk:
 *
 *   istek.json          what the user asked for (written by `kitap yeni`)
 *   fikir.json          girdi bekçisi
 *   kisisel.json        start-screen slots from the player card (written by `kitap sec dunya`)
 *   turlar/dunya-N.json, turlar/tretman-N.json            producers, one file per round
 *   turlar/tretman-N.kk1.json, turlar/tretman-N.onay1.json  gate and judge on round N
 *   turlar/<adım>-N.geri.md   why round N was rejected, for the producer's next round
 *   dunya.json, tretman.json  the chosen round (`kitap sec`)
 *   kapilar.jsonl       every check, one line each
 *   gunluk.md           the orchestrator's decision log
 */

export const MAX_ROUNDS = 3;

export type Step = "fikir" | "dunya" | "tretman" | "kk1" | "onay1";
export const STEPS: Step[] = ["fikir", "dunya", "tretman", "kk1", "onay1"];

export interface GateLine {
  at: string;
  /** A story step, or a later gate such as "yapi", "sahneler", "kk4", "bot". */
  step: string;
  round: number;
  passed: boolean;
  score: number;
  notes: string[];
  formatError?: boolean;
}

export interface CheckResult {
  passed: boolean;
  score: number;
  notes: string[];
  /** Feedback file for the producer's next round, written on a rejection. */
  feedbackFile?: string;
  /** The idea was refused: the build stops here. */
  stop?: string;
  /** The file is missing or malformed: the same agent rewrites the same round. */
  formatError?: boolean;
}

/** The nodes a repair works on, and a hash of the writer's text of every node when it started. */
export const REPAIR_SCOPE = "onarim/kapsam.json";
export interface RepairScope {
  scenes: string[];
  shots: string[];
  metin: Record<string, string>;
}

export class Run {
  constructor(readonly dir: string) {}

  static create(runsDir: string, id: string, request: Request): Run {
    const dir = join(runsDir, id);
    if (existsSync(dir)) throw new Error(`Bu koşu zaten var: ${dir}`);
    mkdirSync(join(dir, "turlar"), { recursive: true });
    const run = new Run(dir);
    run.write("istek.json", Request.parse(request));
    writeFileSync(join(dir, "gunluk.md"), `# Karar günlüğü · ${id}\n\n`);
    return run;
  }

  path(...parts: string[]): string {
    return join(this.dir, ...parts);
  }

  has(file: string): boolean {
    return existsSync(this.path(file));
  }

  read(file: string): unknown {
    return JSON.parse(readFileSync(this.path(file), "utf8"));
  }

  write(file: string, value: unknown): void {
    writeFileSync(this.path(file), `${JSON.stringify(value, null, 2)}\n`);
  }

  roundsOf(base: string): number[] {
    return this.rounds(base);
  }

  text(file: string): string {
    return readFileSync(this.path(file), "utf8");
  }

  request(): Request {
    return Request.parse(this.read("istek.json"));
  }

  note(text: string): void {
    appendFileSync(this.path("gunluk.md"), `- ${new Date().toLocaleString("tr-TR")} · ${text}\n`);
  }

  gates(): GateLine[] {
    if (!this.has("kapilar.jsonl")) return [];
    return readFileSync(this.path("kapilar.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as GateLine);
  }

  /** The latest record of each (step, round): re-running a check replaces it. */
  latest(step: string, round: number): GateLine | undefined {
    return this.gates().findLast((g) => g.step === step && g.round === round);
  }

  /** Rounds a producer has written so far, from the files on disk. */
  rounds(base: string): number[] {
    const pattern = new RegExp(`^${base}-(\\d+)\\.json$`);
    return readdirSync(this.path("turlar"))
      .map((f) => pattern.exec(f)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number)
      .sort((a, b) => a - b);
  }

  check(step: Step, round = 1): CheckResult {
    const result = this.evaluate(step, round);
    const base = step === "fikir" ? undefined : step === "dunya" ? "dunya" : "tretman";
    return this.record(step, round, result, base && `turlar/${base}-${round}.geri.md`);
  }

  /**
   * Logs a check to `kapilar.jsonl`. On a rejection (not a stop, not a format
   * error) the reasons go to `feedbackFile` for the producer's next round.
   */
  record(step: string, round: number, result: CheckResult, feedbackFile?: string): CheckResult {
    const line: GateLine = { at: new Date().toISOString(), step, round, ...pick(result) };
    appendFileSync(this.path("kapilar.jsonl"), `${JSON.stringify(line)}\n`);
    if (!result.passed && !result.stop && !result.formatError && feedbackFile) {
      this.feedback(feedbackFile, result.notes);
      result.feedbackFile = feedbackFile;
    }
    return result;
  }

  feedback(file: string, notes: string[]): void {
    mkdirSync(dirname(this.path(file)), { recursive: true });
    writeFileSync(this.path(file), `${notes.map((n) => `- ${n}`).join("\n")}\n`);
  }

  private evaluate(step: Step, round: number): CheckResult {
    switch (step) {
      case "fikir": {
        const brief = this.parse("fikir.json", Brief);
        if (!brief.ok) return brief.fail;
        if (brief.value.verdict === "reject") {
          const reason = brief.value.rejectReason || "Girdi bekçisi fikri reddetti.";
          return { passed: false, score: 0, notes: [reason], stop: reason };
        }
        const card = checkBriefCard(brief.value, this.request().kart);
        if (card.length) return { passed: false, score: 0, notes: card, formatError: true };
        return {
          passed: true,
          score: 1,
          notes: [...brief.value.additions.map((a) => `eklendi: ${a}`), ...(brief.value.kart ?? []).map((k) => `kart ${k.alan}: ${k.oneri}`)],
        };
      }
      case "dunya": {
        const world = this.parse(`turlar/dunya-${round}.json`, World);
        if (!world.ok) return world.fail;
        const problems = checkWorld(world.value, this.request());
        return { passed: problems.length === 0, score: -problems.length, notes: [...problems, ...worldWarnings(world.value, this.request())] };
      }
      case "tretman": {
        const treatment = this.parse(`turlar/tretman-${round}.json`, Treatment);
        if (!treatment.ok) return treatment.fail;
        const problems = checkTreatment(treatment.value, World.parse(this.read("dunya.json")), this.request().kart);
        return { passed: problems.length === 0, score: 0, notes: problems };
      }
      case "kk1": {
        const rubric = this.parse(`turlar/tretman-${round}.kk1.json`, KK1Rubric);
        if (!rubric.ok) return rubric.fail;
        const treatment = Treatment.safeParse(this.read(`turlar/tretman-${round}.json`));
        const quotes = treatment.success ? checkKK1Quotes(rubric.value, treatment.data) : [];
        if (quotes.length) return { passed: false, score: 0, notes: quotes, formatError: true };
        const { passed, mean } = kk1Passed(rubric.value);
        const scores = Object.entries(rubric.value.scores).map(([k, v]) => `${k} ${v}/5`).join(", ");
        const rule = `KK 1 ortalaması ${mean.toFixed(1)} (${scores}); ortalama en az 4, hiçbir ölçüt 3'ün altında değil, tutarlilik ve dallanma ayrı ayrı en az 4 olmalı.`;
        const notes = passed ? [`puanlar: ${scores}`, ...rubric.value.notes.map((n) => `zayıf yer: ${n}`)] : [rule, ...rubric.value.notes];
        return { passed, score: mean, notes };
      }
      case "onay1": {
        const approval = this.parse(`turlar/tretman-${round}.onay1.json`, Approval);
        if (!approval.ok) return approval.fail;
        const passed = approval.value.decision === "pass";
        const notes = passed ? approval.value.reasons : approval.value.fixes.length > 0 ? approval.value.fixes : approval.value.reasons;
        return { passed, score: approval.value.score, notes };
      }
    }
  }

  private parse<T>(file: string, schema: z.ZodType<T>): { ok: true; value: T } | { ok: false; fail: CheckResult } {
    if (!this.has(file)) return { ok: false, fail: { passed: false, score: 0, formatError: true, notes: [`${file} yok; ajan dosyayı yazmamış.`] } };
    let raw: unknown;
    try {
      raw = this.read(file);
    } catch (error) {
      return { ok: false, fail: { passed: false, score: 0, formatError: true, notes: [`${file} geçerli JSON değil: ${(error as Error).message}`] } };
    }
    const parsed = schema.safeParse(raw);
    if (parsed.success) return { ok: true, value: parsed.data };
    const notes = parsed.error.issues.map((i) => `biçim hatası, ${i.path.join(".") || "(kök)"}: ${i.message}`);
    return { ok: false, fail: { passed: false, score: 0, formatError: true, notes } };
  }

  /**
   * Copies the round to keep into `dunya.json` / `tretman.json`: the first that
   * passed, otherwise the best-scoring one. A treatment round scores its KK 1
   * mean plus the judge's score; a world round scores minus its problem count.
   */
  choose(base: "dunya" | "tretman"): { round: number; passed: boolean } {
    const rounds = this.rounds(base);
    if (rounds.length === 0) throw new Error(`Hiç ${base} turu yazılmamış.`);
    const scored = rounds.map((round) => {
      if (base === "dunya") {
        const g = this.latest("dunya", round);
        return { round, passed: g?.passed ?? false, score: g?.score ?? -Infinity };
      }
      const code = this.latest("tretman", round);
      const kk1 = this.latest("kk1", round);
      const onay = this.latest("onay1", round);
      const score = code?.passed ? (kk1?.score ?? 0) + (onay?.score ?? 0) : 0;
      return { round, passed: onay?.passed ?? false, score };
    });
    const chosen = scored.findLast((s) => s.passed) ?? scored.reduce((a, b) => (b.score > a.score ? b : a));
    copyFileSync(this.path(`turlar/${base}-${chosen.round}.json`), this.path(`${base}.json`));
    if (base === "dunya") this.writePersonal();
    this.note(
      chosen.passed
        ? `${base}: ${chosen.round}. tur onaylandı.`
        : `${base}: ${rounds.length} turda onaylanmadı; en iyi sürüm olan ${chosen.round}. tur ile devam.`,
    );
    return { round: chosen.round, passed: chosen.passed };
  }

  /**
   * K1 → K2: the card's name and companion become start-screen slots, with the
   * card's values as defaults. Written by code, so no agent can drop them.
   * Without a card (or without those two fields) no file is written.
   */
  writePersonal(): Personal | undefined {
    const card = this.request().kart;
    if (!card?.ad && !card?.yoldas) return undefined;
    const world = World.parse(this.read("dunya.json"));
    const companion = world.characters.find((c) => c.kart === "yoldas");
    const slot = (id: string, label: string, prompt: string, value: string) => ({ id, label, prompt, default: value, maxLength: Math.min(80, Math.max(24, value.length)) });
    const slots = [
      ...(card.ad ? [slot("ad", "Adın", "Hikâyede adın ne olsun?", card.ad)] : []),
      // The text names the companion by the character's name, so that is the default.
      ...(card.yoldas ? [slot("yoldas", "Yoldaşın", "Yanında olmasını istediğin kişinin adı ne?", companion?.name ?? card.yoldas)] : []),
    ];
    const personal: Personal = { slots };
    this.write("kisisel.json", personal);
    return personal;
  }

  /** Where a resumed build picks up. */
  next(): string {
    const repair = this.repair();
    if (repair) return this.repairNext(repair);
    const fikir = this.gates().findLast((g) => g.step === "fikir");
    if (!this.has("fikir.json") || !fikir) return "girdi-bekcisi çalışacak, sonra: kitap kontrol fikir";
    if (fikir.formatError) return "girdi-bekcisi fikir.json'u yeniden yazacak (biçim hatası)";
    if (!fikir.passed) return "DURDU: fikir reddedildi ya da fikir.json bozuk";
    if (!this.has("dunya.json")) return producerNext(this, "dunya", "dunya-kurucu");
    if (!this.has("tretman.json")) {
      const rounds = this.rounds("tretman");
      const last = rounds.at(-1);
      if (last === undefined) return "bas-senarist 1. turu yazacak";
      const code = this.latest("tretman", last);
      if (!code) return `kitap kontrol tretman ${last}`;
      if (code.formatError) return `bas-senarist ${last}. turu yeniden yazacak (biçim hatası)`;
      if (code.passed) {
        const kk1 = this.latest("kk1", last);
        if (!this.has(`turlar/tretman-${last}.kk1.json`) || kk1?.formatError) return `kk1-tretman ${last}. turu puanlayacak`;
        if (!kk1) return `kitap kontrol kk1 ${last}`;
        if (kk1.passed) {
          const onay = this.latest("onay1", last);
          if (!this.has(`turlar/tretman-${last}.onay1.json`) || onay?.formatError) return `onay1-hakem ${last}. turu okuyacak`;
          if (!onay) return `kitap kontrol onay1 ${last}`;
          if (onay.passed) return "kitap sec tretman";
        }
      }
      return last < MAX_ROUNDS ? `bas-senarist ${last + 1}. turu yazacak (geri bildirim: turlar/tretman-${last}.geri.md)` : "kitap sec tretman";
    }
    return this.laterNext();
  }

  private passed(step: string): boolean {
    return this.gates().some((g) => g.step === step && g.passed);
  }

  /** Next round number for a step: the last one again after a format error, else one more. */
  private nextRound(step: string): number {
    const last = this.gates().findLast((g) => g.step === step);
    if (!last) return 1;
    return last.formatError ? last.round : last.round + 1;
  }

  /**
   * The interface round in progress: a format error repeats the round; a
   * rejection by the code or by the judge opens the next one.
   */
  private uiRound(): number {
    const last = this.gates().findLast((g) => g.step === "arayuz" || g.step === "onayarayuz");
    if (!last) return 1;
    if (last.formatError || (last.step === "arayuz" && last.passed)) return last.round;
    return last.round + 1;
  }

  /**
   * Stage 3's story round: KK 4 and the first reader read the same playthroughs. The round in
   * progress is the latest either has recorded; a format error repeats it for that reader only.
   */
  private storyRound(): { round: number; kk4?: GateLine; okur?: GateLine } {
    const last = this.gates().findLast((g) => g.step === "kk4" || g.step === "okur");
    const round = last?.round ?? 1;
    return { round, kk4: this.latest("kk4", round), okur: this.latest("okur", round) };
  }

  /** Both readers passed the same round, or the last round was read: the loop never ends on a fix. */
  private storyDone(): boolean {
    const { round, kk4, okur } = this.storyRound();
    const read = (g?: GateLine) => Boolean(g && !g.formatError);
    return read(kk4) && read(okur) && ((kk4!.passed && okur!.passed) || round >= MAX_ROUNDS);
  }

  private storyNext(): string {
    const { round, kk4, okur } = this.storyRound();
    const read = (g?: GateLine) => Boolean(g && !g.formatError);
    if (read(kk4) && read(okur)) {
      const n = round + 1;
      return `sahne-yazari (kontrol kk4 ${round} ve kontrol okur ${round} çıktılarındaki yeniden yazılacak düğümler; geri bildirim sahneler/<düğüm>.geri.md) → kitap kontrol sahneler → kitap yollar → kk4-sureklilik ve ilk-okur (tur ${n}, paralel) → kitap kontrol kk4 ${n} → kitap kontrol okur ${n}`;
    }
    const todo = [
      ...(read(kk4) ? [] : [`kk4-sureklilik (tur ${round}) → kitap kontrol kk4 ${round}`]),
      ...(read(okur) ? [] : [`ilk-okur (tur ${round}) → kitap kontrol okur ${round}`]),
    ];
    const fresh = !kk4 && !okur;
    return `${fresh ? "kitap yollar → " : ""}${todo.join(" ve ")}${todo.length > 1 ? " (paralel)" : ""}`;
  }

  /** The editor is done after one pass with no calques left, or after its second pass. */
  private editsDone(): boolean {
    const last = this.gates().findLast((g) => g.step === "duzelti");
    return Boolean(last && (last.round >= 2 || !last.notes.some((n) => n.startsWith("kalıp "))));
  }

  /** Gate lines since the last `kitap onar`; undefined when this run is not being repaired. */
  repair(): GateLine[] | undefined {
    const gates = this.gates();
    const at = gates.findLastIndex((g) => g.step === "onarim");
    return at < 0 ? undefined : gates.slice(at + 1);
  }

  /** A repair was started and still has a step to do. */
  repairPending(): boolean {
    return this.repair() !== undefined && this.next().startsWith("ONARIM");
  }

  /** What the repair's audit sent back (`onarim/kapsam.json`), and the scenes rewritten since, whoever asked for it. */
  repairScope(): { scenes: string[]; shots: string[]; rewritten: string[] } {
    if (!this.has(REPAIR_SCOPE)) return { scenes: [], shots: [], rewritten: [] };
    const { scenes, shots, metin } = this.read(REPAIR_SCOPE) as RepairScope;
    return { scenes, shots, rewritten: Object.keys(metin).filter((id) => this.has(`sahneler/${id}.json`) && this.digest(`sahneler/${id}.json`) !== metin[id]) };
  }

  /** The game has clips, and a workflow for speaking ones is not switched off. */
  private wantsSpeakingClips(): boolean {
    if (process.env.COMFYUI_LIPSYNC_WORKFLOW?.trim().toLowerCase() === "yok") return false;
    const { assets } = this.read("oyun/game.json") as { assets?: Record<string, { kind: string }> };
    return Object.values(assets ?? {}).some((a) => a.kind === "video");
  }

  digest(file: string): string {
    return createHash("sha1").update(readFileSync(this.path(file))).digest("hex");
  }

  /** The repair of a finished game (CLAUDE.md, "Onarım"): the same stages, counted from `kitap onar`. */
  private repairNext(gates: GateLine[]): string {
    const last = (step: string) => gates.findLast((g) => g.step === step && !g.formatError);
    const passed = (step: string) => gates.some((g) => g.step === step && g.passed);
    const tries = (step: string) => gates.filter((g) => g.step === step && !g.formatError).length;
    const read = (step: string) => passed(step) || tries(step) >= 2;
    const after = (step: string, than: string) => gates.findLastIndex((g) => g.step === step) > gates.findLastIndex((g) => g.step === than);
    const cast = (this.read("yapi.json") as { nodes: { cast?: unknown }[] }).nodes.every((n) => n.cast);
    // Only what the audit found is made again: every untouched scene keeps its words, voices, pictures and clips.
    const { scenes, shots, rewritten } = this.repairScope();
    const ask = (agent: string, ids: string[]) => (ids.length ? `${agent} (yalnızca ${ids.length} düğüm: ${ids.join(", ")}) → ` : "");
    const plans = [...new Set([...shots, ...rewritten])];
    const returned = (agent: string, step: string) => (tries(step) > 0 ? `${agent} (yalnızca son kontrolde geri dönen düğümler) → ` : undefined);
    const steps: [boolean, string][] = [
      [passed("kadro") || cast, 'yapi-mimari (görev: kadro) → kitap kontrol kadro'],
      [!!last("denetim"), "kitap denetle"],
      [!!last("sahneler")?.passed, `${returned("sahne-yazari", "sahneler") ?? ask("sahne-yazari", scenes)}kitap kontrol sahneler ${this.nextRound("sahneler")}`],
      [read("kk4") && read("okur"), `kitap yollar → kk4-sureklilik ve ilk-okur (tur ${this.nextRound("okur")}) → kitap kontrol kk4, kitap kontrol okur; RET ise sahne-yazari ve yeniden okuma`],
      [!!last("duzelti") && after("duzelti", "sahneler"), `${ask("turkce-editor", rewritten)}kitap kontrol duzelti`],
      [!!last("gorsel")?.passed, `${returned("gorsel-yonetmen", "gorsel") ?? `gorsel-yonetmen (genel: yalnızca setPrompt) → ${ask("gorsel-yonetmen", plans)}`}kitap kontrol gorsel ${this.nextRound("gorsel")}`],
      [!!last("ses")?.passed, `${returned("ses-yonetmeni", "ses") ?? ask("ses-yonetmeni", rewritten)}kitap kontrol ses ${this.nextRound("ses")}`],
      [passed("onay3") || tries("onay3") >= 2, `kitap pilot → onay3-hakem (tur ${this.nextRound("onay3")}) → kitap kontrol onay3 ${this.nextRound("onay3")}`],
      [!!last("derleme")?.passed && after("derleme", "gorsel"), "kitap derle"],
      // Once packed, a failed production is a speaking clip's: it does not send the repair back here.
      [(!!last("kk6")?.passed && after("kk6", "derleme")) || (passed("paket") && after("paket", "derleme")), "kitap uret (istemdeki bayraklar ve --dudaksiz: önce bozuk sahneler, konuşan klipler en sonda)"],
      [!this.has("kk5/kareler.json") || after("kk5", "derleme") || tries("kk5") > 0, `kk5-gorsel (tur ${this.nextRound("kk5")}) → kitap kontrol kk5 ${this.nextRound("kk5")}`],
      [!!last("bot")?.passed, "kitap kontrol bot"],
      [!!last("onay4"), `kitap rapor → onay4-hakem (tur ${this.nextRound("onay4")}) → kitap kontrol onay4 ${this.nextRound("onay4")}`],
      [passed("paket") && after("paket", "onay4"), "kitap paket"],
      // Publishable from here on. A speaking clip per line takes longer than all the rest, so it comes last.
      // A few lines whose clip fails three times keep their ordinary shot.
      [!this.wantsSpeakingClips() || passed("konusma") || (tries("konusma") >= 3 && last("konusma")!.score >= -5), "kitap uret (istemdeki bayraklarla, --dudaksiz olmadan: konuşan klipler) → kitap paket"],
      [!last("konusma") || after("paket", "konusma"), "kitap paket"],
    ];
    const pending = steps.find(([done]) => !done);
    return pending ? `ONARIM: ${pending[1]}` : "onarım bitti: yayin/ klasörü barındırıcıya yüklenir";
  }

  private laterNext(): string {
    if (!this.has("yapi.json")) {
      const last = this.rounds("yapi").at(-1);
      if (last === undefined) return "yapi-mimari 1. turu yazacak";
      const code = this.latest("yapi", last);
      if (!code) return `kitap kontrol yapi ${last}`;
      if (code.formatError) return `yapi-mimari ${last}. turu yeniden yazacak (biçim hatası)`;
      if (code.passed) {
        const dir = this.latest("yonetim", last);
        if (!this.has(`turlar/yonetim-${last}.json`) || dir?.formatError) return `yonetmen ${last}. tur için yönetimi yazacak`;
        if (!dir) return `kitap kontrol yonetim ${last}`;
        const judge = this.latest("onay2", last);
        if (!this.has(`turlar/onay2-${last}.json`) || judge?.formatError) return `onay2-hakem ${last}. turu okuyacak`;
        if (!judge) return `kitap kontrol onay2 ${last}`;
        if (judge.passed) return "kitap sec yapi";
      }
      return last < MAX_ROUNDS ? `yapi-mimari ${last + 1}. turu yazacak (geri bildirim: turlar/yapi-${last}.geri.md)` : "kitap sec yapi";
    }
    const steps: [boolean, string][] = [
      [this.has("gruplar.json"), "kitap gruplar"],
      [this.passed("sahneler"), this.nextRound("sahneler") > MAX_ROUNDS ? "DURDU: sahneler 3 turda kapılardan geçmedi" : `sahne-yazari (tur ${this.nextRound("sahneler")}; 1. turda bütün gruplar, sonra yalnızca yeniden yazılacaklar) → kitap kontrol sahneler ${this.nextRound("sahneler")}`],
      [this.storyDone(), this.storyNext()],
      [this.editsDone(), this.gates().some((g) => g.step === "duzelti") ? "turkce-editor (yalnızca kalıp bulunan düğümler) → kitap kontrol duzelti 2" : "turkce-editor (bütün gruplar) → kitap kontrol duzelti"],
      [this.passed("ekler"), "epilog-kodeks → kitap kontrol ekler"],
      [this.passed("yorum") || this.nextRound("yorum") > MAX_ROUNDS, `yorumcu (serbest metin düğümleri; tur ${this.nextRound("yorum")}) → kitap kontrol yorum ${this.nextRound("yorum")}`],
      [this.passed("ozet") || this.nextRound("ozet") > MAX_ROUNDS, `ozet (tur ${this.nextRound("ozet")}) → kitap kontrol ozet ${this.nextRound("ozet")}`],
      [this.passed("gorsel"), `gorsel-yonetmen (genel, sonra gruplar) → kitap kontrol gorsel ${this.nextRound("gorsel")}`],
      [this.passed("ses"), `ses-yonetmeni (genel, sonra gruplar) → kitap kontrol ses ${this.nextRound("ses")}`],
      [this.passed("onayarayuz") || this.uiRound() > MAX_ROUNDS, `arayuz-tasarimci (tur ${this.uiRound()}) → kitap kontrol arayuz ${this.uiRound()} → onay-arayuz (tur ${this.uiRound()}) → kitap kontrol onayarayuz ${this.uiRound()}`],
      [this.passed("onay3") || this.nextRound("onay3") > 2, `kitap pilot → onay3-hakem (tur ${this.nextRound("onay3")}) → kitap kontrol onay3 ${this.nextRound("onay3")}`],
      [this.passed("derleme"), "kitap derle"],
      [this.gates().some((g) => g.step === "kk6"), "kitap uret"],
      [this.passed("bot"), "kitap kontrol bot"],
      [this.gates().some((g) => g.step === "onay4" && !g.formatError), `kitap rapor → onay4-hakem (tur ${this.nextRound("onay4")}) → kitap kontrol onay4 ${this.nextRound("onay4")}`],
    ];
    const pending = steps.find(([done]) => !done);
    return pending ? pending[1] : "bitti: kitap oyna <koşu>";
  }
}

function producerNext(run: Run, base: "dunya", agent: string): string {
  const last = run.rounds(base).at(-1);
  if (last === undefined) return `${agent} 1. turu yazacak`;
  const g = run.latest(base, last);
  if (!g) return `kitap kontrol ${base} ${last}`;
  if (g.formatError) return `${agent} ${last}. turu yeniden yazacak (biçim hatası)`;
  if (g.passed || last >= MAX_ROUNDS) return `kitap sec ${base}`;
  return `${agent} ${last + 1}. turu yazacak (geri bildirim: turlar/${base}-${last}.geri.md)`;
}

function pick(r: CheckResult): Pick<GateLine, "passed" | "score" | "notes" | "formatError"> {
  return { passed: r.passed, score: r.score, notes: r.notes, ...(r.formatError ? { formatError: true } : {}) };
}
