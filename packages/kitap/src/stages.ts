import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import * as z from "zod";
import { buildIndex, legalChoices, Session } from "@oyun/engine";
import type { Beat, Game, GameNode } from "@oyun/schema";
import { gotoTargets, collectSites, scanPlaceholders } from "@oyun/schema";
import { interpretLocal } from "@oyun/player/intent";
import { checkCast, checkDialogue, checkEndingShares, checkPictures, ENDING_SHARE, flowStats, formatShares, runKK2, runKK3, simulate, TARGETS } from "@oyun/gates";
import type { Finding, FlowStats, SimulationResult } from "@oyun/gates";
import { Approval, cardEntries, Treatment, World } from "./book";
import { brandMentions } from "./checks";
import { ALL_LAYERS, assemble } from "./compose";
import type { Layers, Problem } from "./compose";
import {
  AudioGlobal,
  AudioNode,
  CastList,
  Continuity,
  Direction,
  Extras,
  Ozet,
  Reading,
  ReleaseApproval,
  ScenePatch,
  Structure,
  VisualGlobal,
  VisualNode,
  VisualReview,
  Yorum,
} from "./parts";
import { MAX_ROUNDS, REPAIR_SCOPE } from "./run";
import type { CheckResult, RepairScope, Run } from "./run";
import { findCalques } from "./turkce";

/** A check that also names the nodes whose agent must run again. */
export type NodeCheck = CheckResult & {
  redo: string[];
  /** Nodes the writer rewrote after the Türkçe editör: they go through the editor again. */
  reedit?: string[];
};

const GROUP_SIZE = 4;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function parseFile<T>(run: Run, file: string, schema: z.ZodType<T>): { ok: true; value: T } | { ok: false; notes: string[] } {
  if (!run.has(file)) return { ok: false, notes: [`${file} yok; ajan dosyayı yazmamış.`] };
  let raw: unknown;
  try {
    raw = run.read(file);
  } catch (error) {
    return { ok: false, notes: [`${file} geçerli JSON değil: ${(error as Error).message}`] };
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, notes: parsed.error.issues.slice(0, 15).map((i) => `${file} biçim hatası, ${i.path.join(".") || "(kök)"}: ${i.message}`) };
}

const formatFail = (notes: string[]): CheckResult => ({ passed: false, score: 0, notes, formatError: true });

function describe(f: Finding): string {
  const where = f.node ? `[${f.node}] ` : "";
  const example = f.example?.length ? ` (örnek yol: ${f.example.join(" → ")})` : "";
  return `${where}${f.code}: ${f.message}${example}`;
}

function errorsAndWarnings(findings: Finding[]): { errors: Finding[]; warnings: Finding[] } {
  return { errors: findings.filter((f) => f.severity === "error"), warnings: findings.filter((f) => f.severity === "warn") };
}

function targetsFor(run: Run) {
  return run.request().length === "hizli" ? TARGETS.quick : TARGETS.full;
}

/** KK 3 then KK 2 on an assembled game; KK 2 only when KK 3 leaves a parsable game. */
function gates(game: Game, run: Run, skeleton: boolean): Finding[] {
  const kk3 = runKK3(game, { skeleton });
  if (!kk3.game) return kk3.findings;
  const kk2 = runKK2(kk3.game, { targets: targetsFor(run) });
  return [...kk3.findings, ...kk2.findings];
}

/** The player character of the run's world: they are always there, so no `cast` names them. */
const playerOf = (run: Run): string | undefined => World.parse(run.read("dunya.json")).characters.find((c) => c.isPlayer)?.id;

/**
 * Akış findings that still send a node back. A node already returned twice in a row for the same
 * thing is not returned a third time: the game works without it, so it is noted and the pipeline
 * goes on.
 */
function stillDue(run: Run, step: string, findings: Finding[]): { due: Finding[]; noted: Finding[] } {
  const last = run.gates().filter((g) => g.step === step && !g.formatError).slice(-2);
  const worn = (f: Finding) => last.length === 2 && last.every((g) => !g.passed && g.notes.some((n) => !n.startsWith("uyarı") && n.includes(`[${f.node}] ${f.code}:`)));
  const due = findings.filter((f) => f.severity === "error" && !worn(f));
  return { due, noted: findings.filter((f) => !due.includes(f)) };
}

const percent = (part: number, whole: number) => (whole ? `%${Math.round((part / whole) * 100)}` : "%0");

function flowLine(s: FlowStats, pictures: boolean): string {
  const talk = `akış: ${s.beats} parçanın ${s.lines} tanesi replik (${percent(s.lines, s.beats)}), hiç konuşulmayan düğüm ${s.silent.length}`;
  return pictures ? `${talk}; ${s.shots} planın ${s.emptyShots} tanesinde kimse yok (${percent(s.emptyShots, s.shots)}), ${s.seenLines} repliğin ${s.offscreenLines} tanesinde konuşan ekranda değil (${percent(s.offscreenLines, s.seenLines)})` : talk;
}

function byNode(items: { node?: string; text: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const item of items) {
    const key = item.node ?? "";
    out.set(key, [...(out.get(key) ?? []), item.text]);
  }
  return out;
}

function writeGame(run: Run, game: Game): void {
  mkdirSync(run.path("oyun"), { recursive: true });
  run.write("oyun/game.json", game);
}

/** Where each node can lead, ignoring conditions; a mid ending leads back to its checkpoint. */
function edgesOf(game: Game): Map<string, string[]> {
  const edges = new Map<string, string[]>();
  const add = (from: string, to: string) => {
    const list = edges.get(from) ?? [];
    if (!list.includes(to)) list.push(to);
    edges.set(from, list);
  };
  for (const { goto, from } of collectSites(game).gotos) for (const to of gotoTargets(goto)) add(from, to);
  for (const node of game.nodes) if (node.type === "ending" && node.ending === "mid" && node.returnTo) add(node.id, node.returnTo);
  return edges;
}

/** The nodes each node can be entered from. */
function incomingOf(edges: Map<string, string[]>): Map<string, string[]> {
  const incoming = new Map<string, string[]>();
  for (const [from, tos] of edges) for (const to of tos) incoming.set(to, [...(incoming.get(to) ?? []), from]);
  return incoming;
}

// ---------------------------------------------------------------------------
// Aşama 2 · Yapı
// ---------------------------------------------------------------------------

/** Size errors only the structure architect can fix, and only by redrawing: they cost no round. */
const SIZE_CODES = new Set(["TARGET_NODES", "TARGET_LENGTH", "CAST_MISSING", "CAST_UNKNOWN"]);

/** Random bots on a game that passed KK 3; the distribution is what stage 5 will measure too. */
function distribution(game: Game): SimulationResult {
  return simulate(buildIndex(game), { runs: ENDING_SHARE.runs, seed: 1 });
}

const sharesLine = (sim: SimulationResult) =>
  `son dağılımı (${sim.runs} rastgele oynanış; her ana son %${100 * ENDING_SHARE.min}-%${100 * ENDING_SHARE.max} arasında olmalı): ${formatShares(sim)}`;

export function checkStructure(run: Run, round: number): CheckResult {
  const file = `turlar/yapi-${round}.json`;
  const parsed = parseFile(run, file, Structure);
  if (!parsed.ok) return run.record("yapi", round, formatFail(parsed.notes));

  const { game, problems } = assemble(run, { structure: file, direction: null });
  const notes = problems.map((p) => (p.node ? `[${p.node}] ${p.message}` : p.message));

  const world = World.parse(run.read("dunya.json"));
  const planned = new Set(world.endings.map((e) => e.id));
  const mains = new Set(game.nodes.filter((n) => n.type === "ending" && n.ending === "main").map((n) => n.id));
  for (const id of planned) if (!mains.has(id)) notes.push(`Dünyadaki "${id}" sonu için ana son düğümü yok; son düğümünün kimliği dünyadaki son kimliğiyle aynı olmalı.`);
  for (const id of mains) if (!planned.has(id)) notes.push(`"${id}" ana sonu dünyada planlanmamış; yalnızca dünyadaki son kimliklerini kullan.`);

  // A flag read only by a remembered line of text is fine: the writers add those lines later.
  const kk3 = runKK3(game, { skeleton: true });
  const findings = [...kk3.findings, ...(kk3.game ? runKK2(kk3.game, { targets: targetsFor(run) }).findings : [])].filter((f) => f.code !== "DRAMATIC_ONLY");
  // Reachable is not enough: a 1% ending fails Onay 4 after every later stage ran.
  const sim = kk3.game ? distribution(kk3.game) : undefined;
  if (sim) findings.push(...checkEndingShares(sim));
  // A scene where the player character is alone can hold no dialogue, however it is written.
  findings.push(...checkCast(game, { player: playerOf(run) }));
  const { errors, warnings } = errorsAndWarnings(findings.map((f) => (f.code === "FLAG_NEVER_READ" ? { ...f, severity: "warn" as const } : f)));
  notes.push(...errors.map(describe));
  const info = sim ? [sharesLine(sim)] : [];
  const all = [...notes, ...info, ...warnings.map((w) => `uyarı ${describe(w)}`)];
  if (errors.some((f) => SIZE_CODES.has(f.code))) {
    return run.record("yapi", round, { ...formatFail(all), notes: [...all, "Boyut ve kadro hatası tur sayılmaz: aynı turu düğüm sayısını ve oynanış uzunluğunu hedefe getirerek, her düğüme cast yazarak yeniden yaz."] });
  }
  const passed = notes.length === 0;
  return run.record("yapi", round, { passed, score: -notes.length, notes: all }, `turlar/yapi-${round}.geri.md`);
}

export function checkDirection(run: Run, round: number): CheckResult {
  const file = `turlar/yonetim-${round}.json`;
  const parsed = parseFile(run, file, Direction);
  if (!parsed.ok) return run.record("yonetim", round, formatFail(parsed.notes));

  const { game, problems } = assemble(run, { structure: `turlar/yapi-${round}.json`, direction: file });
  const notes = problems.map((p) => (p.node ? `[${p.node}] ${p.message}` : p.message));
  const kk3 = runKK3(game, { skeleton: true });
  notes.push(...kk3.findings.filter((f) => f.code === "DRAMATIC_ONLY" || f.severity === "error").map(describe));
  if (notes.length > 0) return run.record("yonetim", round, formatFail(notes));

  writeFileSync(run.path(`turlar/iskelet-${round}.md`), outline(run, game, parsed.value, kk3.game ? distribution(kk3.game) : undefined));
  return run.record("yonetim", round, { passed: true, score: 0, notes: [`iskelet özeti: turlar/iskelet-${round}.md`] });
}

/** kadro.json: who is met in each node, added to a structure drawn before `cast` existed. */
export function checkCastList(run: Run): CheckResult {
  const parsed = parseFile(run, "kadro.json", CastList);
  if (!parsed.ok) return run.record("kadro", 1, formatFail(parsed.notes));
  const { game, problems } = assemble(run);
  const findings = checkCast(game, { player: playerOf(run) });
  const notes = [...problems.map((p) => p.message), ...findings.filter((f) => f.code !== "SOLO_SCENES").map(describe)];
  if (notes.length) return run.record("kadro", 1, formatFail(notes));
  // The structure stands: too many lonely scenes can only be noted now.
  writeFileSync(run.path("iskelet.md"), outline(run, game, Direction.parse(run.read("yonetim.json")), distribution(game)));
  return run.record("kadro", 1, { passed: true, score: 0, notes: ["iskelet.md kadroyla yenilendi", ...findings.map((f) => `uyarı ${describe(f)}`)] });
}

/** Onay 2 and Onay 3 share the judge format. */
export function checkJudge(run: Run, step: "onay2" | "onay3", round: number): CheckResult {
  const file = step === "onay2" ? `turlar/onay2-${round}.json` : `turlar/onay3-${round}.json`;
  const parsed = parseFile(run, file, Approval);
  if (!parsed.ok) return run.record(step, round, formatFail(parsed.notes));
  const a = parsed.value;
  const passed = a.decision === "pass";
  const feedback = step === "onay2" ? `turlar/yapi-${round}.geri.md` : "pilot.geri.md";
  return run.record(step, round, { passed, score: a.score, notes: passed ? a.reasons : a.fixes.length ? a.fixes : a.reasons }, feedback);
}

/**
 * Keeps the first round that passed the code gates (distribution included) and
 * Onay 2. With none, the build stops before the content stage, unless `force`
 * takes the best round that at least passed the code gates.
 */
export function chooseStructure(run: Run, force = false): { round: number; passed: boolean; usable: boolean } {
  const rounds = run.roundsOf("yapi");
  if (rounds.length === 0) throw new Error("Hiç yapı turu yazılmamış.");
  const scored = rounds.map((round) => {
    const code = run.latest("yapi", round);
    const direction = run.latest("yonetim", round);
    const judge = run.latest("onay2", round);
    const usable = Boolean(code?.passed && direction?.passed);
    return { round, usable, passed: usable && Boolean(judge?.passed), score: usable ? 10 + (judge?.score ?? 0) : code?.score ?? -99 };
  });
  // The latest approved round: a later round exists only because an earlier approval was overturned.
  const approved = scored.findLast((s) => s.passed);
  const best = scored.filter((s) => s.usable).reduce<(typeof scored)[number] | undefined>((a, b) => (!a || b.score > a.score ? b : a), undefined);
  const chosen = approved ?? (force ? best : undefined);
  if (chosen) {
    copyFileSync(run.path(`turlar/yapi-${chosen.round}.json`), run.path("yapi.json"));
    copyFileSync(run.path(`turlar/yonetim-${chosen.round}.json`), run.path("yonetim.json"));
    copyFileSync(run.path(`turlar/iskelet-${chosen.round}.md`), run.path("iskelet.md"));
  }
  run.note(
    approved ? `yapi: ${approved.round}. tur onaylandı.`
    : chosen ? `yapi: ${rounds.length} turda onaylanmadı; kullanıcının isteğiyle (--zorla) kod kapılarından ve dağılım kapısından geçen en iyi tur (${chosen.round}) ile devam.`
    : best ? `yapi: ${rounds.length} turda Onay 2'den geçen tur yok; hat içerik aşamasından önce durdu.`
    : `yapi: hiçbir tur kod kapılarından (dağılım dahil) geçmedi; hat durdu.`,
  );
  return chosen ? { round: chosen.round, passed: chosen.passed, usable: true } : { round: best?.round ?? rounds.at(-1)!, passed: false, usable: false };
}

function outline(run: Run, game: Game, direction: Direction, sim?: SimulationResult): string {
  const notes = new Map(direction.nodes.map((d) => [d.id, d.note]));
  const name = (id: string) => game.nodes.find((n) => n.id === id)?.title ?? id;
  const lines = [`# ${game.meta.title}`, "", `${game.meta.tagline}`, "", `Başlangıç: ${game.start}`, ""];
  if (sim) lines.push(`Son dağılımı (${sim.runs} rastgele oynanış, kodla ölçüldü): ${formatShares(sim)}`, "");
  lines.push(...personalLines(run));
  const read = new Set(collectSites(game).conditions.flatMap(({ cond }) => JSON.stringify(cond).match(/"flag":"[a-z0-9_]+"/g) ?? []).map((m) => m.slice(8, -1)));
  const textOnly = game.state.flags.filter((f) => !read.has(f.id));
  if (textOnly.length) {
    lines.push("Metinde hatırlanacak bayraklar (hiçbir koşul okumuyor; sonraki sahnelerin yazarları `when` koşullu bir cümleyle kullanmalı):", ...textOnly.map((f) => `- ${f.id}: ${f.label}`), "");
  }
  const slots = game.personal?.slots ?? [];
  if (slots.length) {
    lines.push("Yer tutucular (oyuncu ilk ekranda verir; metinde yalın hâlde `{kimlik}` diye yazılır):", ...slots.map((s) => `- {${s.id}}: ${s.label} (boş bırakılırsa "${s.default}")`), "");
  }
  const quoteLines = (node: GameNode) =>
    (node.quotes ?? []).map((target) => `Oyuncunun sözü: ${target} sahnesinde yazdığı cevap bu düğümün metninde geçmeli → {soz.${target}|yedek metin}`);
  // A node entered from several scenes is read after different pasts: the writers must know it.
  const incoming = incomingOf(edgesOf(game));
  const sharedLines = (node: GameNode) => {
    const from = incoming.get(node.id) ?? [];
    return from.length < 2
      ? []
      : [`Ortak düğüm: buraya ${from.map(name).join(" / ")} sahnelerinden gelinir. Yalnızca bir yolda olan bir şeyi sabit cümleyle yazma; \`when\` koşuluna bağla.`];
  };
  const castLines = (node: GameNode) =>
    node.cast ? [node.cast.length ? `Karşısındakiler: ${node.cast.map((id) => game.world.characters.find((c) => c.id === id)?.name ?? id).join(", ")} (konuşurlar)` : "Karşısındakiler: kimse (oyuncu karakteri yalnız)"] : [];
  // How the player gets here: the opening beat must pick the story up from there.
  const arrivalLines = (node: GameNode) => {
    const place = (id: string | undefined) => game.world.locations.find((l) => l.id === id)?.name ?? "?";
    const when = (n: GameNode) => (n.type === "scene" && n.time ? ` · ${n.time}` : "");
    return (incoming.get(node.id) ?? []).flatMap((id) => {
      const from = game.nodes.find((n) => n.id === id);
      if (!from) return [];
      const moved = from.location !== node.location ? `; mekân değişiyor: ${place(from.location)} → ${place(node.location)}` : "";
      return [`Geliş: ${from.title} (${place(from.location)}${when(from)})${exitTexts(from, node.id)}${moved}`];
    });
  };
  for (const node of game.nodes) {
    if (node.type === "ending") {
      lines.push(`## ${node.id} · SON (${node.ending === "main" ? "ana" : `ara → ${node.returnTo}`}) · ${node.title}`, node.summary ?? "", ...castLines(node), ...arrivalLines(node), ...sharedLines(node), ...quoteLines(node), "");
      continue;
    }
    lines.push(`## ${node.id} · ${node.title}`, `Perde ${node.act} · ${node.location} · ${node.time ?? ""} · gerilim ${node.tension}`, node.summary ?? "");
    if (notes.get(node.id)) lines.push(`Yönetmen notu: ${notes.get(node.id)}`);
    lines.push(...castLines(node), ...arrivalLines(node), ...sharedLines(node), ...quoteLines(node));
    lines.push(...exitLines(node, name), "");
  }
  return `${lines.join("\n")}\n`;
}

/** K1: where the player card's items go, from the treatment, for the writers and the judges. */
function personalLines(run: Run): string[] {
  const card = cardEntries(run.request().kart);
  if (card.length === 0 || !run.has("tretman.json")) return [];
  const treatment = Treatment.parse(run.read("tretman.json"));
  const out = ["Oyuncu kartı (oyun bu kişiye özel; bu öğeler bağlandıkları anlarda metinde açıkça geçmeli):"];
  for (const [field, value] of card) {
    const entry = treatment.kisisel?.find((k) => k.alan === field);
    out.push(`- ${field}: "${value}"${entry ? ` · ${entry.nasil}` : ""}`, ...(entry?.sahneler ?? []).map((s) => `  - ${s.perde}. perde: ${s.an}`));
  }
  return [...out, ""];
}

/** The options of a scene that lead to `to`, quoted. */
function exitTexts(node: GameNode, to: string): string {
  if (node.type !== "scene" || node.interaction.type !== "choice") return "";
  const texts = node.interaction.options.filter((o) => gotoTargets(o.next).includes(to)).map((o) => `"${o.text}"`);
  return texts.length ? `, seçim: ${texts.join(" ya da ")}` : "";
}

function exitLines(node: Extract<GameNode, { type: "scene" }>, name: (id: string) => string): string[] {
  const i = node.interaction;
  const fx = (effects: { type: string; var?: string; by?: number; to?: number; flag?: string; value?: boolean }[]) =>
    effects.map((e) => (e.type === "add" ? `${e.var} ${e.by! >= 0 ? "+" : ""}${e.by}` : e.type === "set" ? `${e.var}=${e.to}` : `${e.flag}${e.value === false ? "=yanlış" : ""}`)).join(", ");
  const to = (next: Parameters<typeof gotoTargets>[0]) => gotoTargets(next).map(name).join(" / ");
  switch (i.type) {
    case "choice":
      return [
        `Seçim${i.timer ? ` (${i.timer.seconds} sn)` : ""}:`,
        ...i.options.map((o) => `- ${o.id}${o.hidden ? " (süre dolunca)" : ""}${o.requires ? " (kilitli)" : ""}: ${o.text} → ${to(o.next)} [${fx(o.effects)}]`),
      ];
    case "freeText":
      return ["Serbest metin:", ...i.intents.map((o) => `- ${o.id}: ${o.description} → ${to(o.next)} [${fx(o.effects)}]`)];
    case "explore":
      return [`Keşif: ${i.spots.map((s) => s.label).join(", ")} → ${to(i.exit.next)}`];
    case "continue":
      return [`Devam → ${to(i.next)}`];
  }
}

// ---------------------------------------------------------------------------
// Aşama 3 · İçerik
// ---------------------------------------------------------------------------

/** Nodes in reading order (breadth-first from the start), in groups for parallel writers. */
export function makeGroups(run: Run): string[][] {
  const { game } = assemble(run);
  const edges = edgesOf(game);
  const order: string[] = [];
  const queue = [game.start];
  while (queue.length) {
    const id = queue.shift()!;
    if (order.includes(id)) continue;
    order.push(id);
    queue.push(...(edges.get(id) ?? []));
  }
  for (const node of game.nodes) if (!order.includes(node.id)) order.push(node.id);
  const groups: string[][] = [];
  for (let i = 0; i < order.length; i += GROUP_SIZE) groups.push(order.slice(i, i + GROUP_SIZE));
  run.write("gruplar.json", groups);
  return groups;
}

/**
 * Merges every scene file, runs KK 3 and KK 2 on the full game, and sends each
 * problem back to the writer of that node.
 */
export function checkScenes(run: Run, round: number): NodeCheck {
  const reedit = retireStaleEdits(run);
  const { game, problems } = assemble(run, { scenes: true, edits: true, extras: true });
  writeGame(run, game);
  // Size targets belong to the structure stage; no writer can fix them.
  const { errors, warnings } = errorsAndWarnings(
    gates(game, run, false)
      .filter((f) => !f.code.startsWith("TARGET_"))
      .map((f) => (f.code === "FLAG_NEVER_READ" ? { ...f, severity: "warn" as const } : f)),
  );
  const flow = stillDue(run, "sahneler", checkDialogue(game, { player: playerOf(run) }));
  const grouped = byNode([
    ...problems.map((p) => ({ node: p.node, text: p.message })),
    ...[...errors, ...flow.due].map((f) => ({ node: f.node, text: describe(f) })),
  ]);
  const redo: string[] = [];
  const notes: string[] = [];
  for (const [node, texts] of grouped) {
    if (!node) {
      notes.push(...texts.map((t) => `genel: ${t}`));
      continue;
    }
    redo.push(node);
    run.feedback(`sahneler/${node}.geri.md`, texts);
    notes.push(...texts.map((t) => `[${node}] ${t}`));
  }
  const passed = grouped.size === 0;
  const stale = reedit.map((node) => `[${node}] yazar düğümü editörden sonra yeniden yazdı; eski düzelti duzelti/eski/ altına alındı, Türkçe editör bu düğümden yeniden geçmeli.`);
  const result = run.record("sahneler", round, { passed, score: -notes.length, notes: [...notes, ...stale, flowLine(flowStats(game), false), ...[...flow.noted, ...warnings].map((w) => `uyarı ${describe(w)}`)] });
  return { ...result, redo, ...(reedit.length ? { reedit } : {}) };
}

/** Which writer text each accepted editor change was made from (a hyphen: no node id clashes). */
const EDIT_SOURCES = "duzelti/kaynak-izi.json";

const digest = (run: Run, file: string) => run.digest(file);

function editSources(run: Run): Record<string, string> {
  return run.has(EDIT_SOURCES) ? (run.read(EDIT_SOURCES) as Record<string, string>) : {};
}

/**
 * An editor change replaces the writer's whole node, so once the writer rewrites a node (a
 * story reader or Onay 4 sent it back) the old change would hide the fix in every later build.
 * Such a change is set aside under duzelti/eski/ and the node goes through the editor again.
 * Changes with no recorded source (runs from before the record) are left alone.
 */
function retireStaleEdits(run: Run): string[] {
  const sources = editSources(run);
  const stale: string[] = [];
  for (const [node, hash] of Object.entries(sources)) {
    if (!run.has(`duzelti/${node}.json`) || !run.has(`sahneler/${node}.json`)) continue;
    if (digest(run, `sahneler/${node}.json`) === hash) continue;
    mkdirSync(run.path("duzelti/eski"), { recursive: true });
    let n = 1;
    while (existsSync(run.path(`duzelti/eski/${node}-${n}.json`))) n++;
    renameSync(run.path(`duzelti/${node}.json`), run.path(`duzelti/eski/${node}-${n}.json`));
    delete sources[node];
    stale.push(node);
  }
  if (stale.length) run.write(EDIT_SOURCES, sources);
  return stale;
}

/** Most playthroughs `kitap yollar` writes: enough to show every scene of a full game once. */
export const MAX_PATHS = 8;

interface Walk {
  ending: string;
  nodes: string[];
  lines: string[];
}

/**
 * Sample playthroughs as plain text, for the story readers (KK 4 and the first reader). The
 * first `count` prefer different endings; then more are added, each steered toward scenes no
 * path has shown yet, until every node is read once (at most MAX_PATHS). A node no playthrough
 * reached is appended on its own, out of context, so no text goes unread.
 */
export function writePaths(run: Run, count = 3): string {
  const { game } = assemble(run, { scenes: true, edits: true, extras: true });
  const index = buildIndex(game);
  const name = new Map(game.world.characters.map((c) => [c.id, c.name]));
  const text = (b: Beat) => `${b.when ? "_(koşullu)_ " : ""}${b.type === "line" ? `${name.get(b.speaker) ?? b.speaker}: ${b.text}` : b.text}`;
  const edges = edgesOf(game);
  const reverse = incomingOf(edges);
  const covered = new Set<string>();
  const paths: Walk[] = [];

  for (let seed = 1; seed <= 80 && paths.length < MAX_PATHS; seed++) {
    if (paths.length >= count && game.nodes.every((n) => covered.has(n.id))) break;
    const walk = playthrough(new Session(index), text, reverse, covered, mulberry32(seed));
    const fresh = walk.nodes.some((id) => !covered.has(id));
    const newEnding = !paths.some((p) => p.ending === walk.ending);
    if (paths.length < count ? !newEnding && seed < 30 : !fresh) continue;
    paths.push(walk);
    for (const id of walk.nodes) covered.add(id);
  }

  const md = [`# Örnek oynanışlar · ${game.meta.title}`, "", game.meta.tagline, ""];
  paths.forEach((p, i) => md.push(`## Yol ${i + 1} · son: ${p.ending}`, "", ...p.lines, ""));
  const unread = game.nodes.filter((n) => !covered.has(n.id));
  if (unread.length) {
    const title = (id: string) => game.nodes.find((n) => n.id === id)?.title ?? id;
    md.push("## Hiçbir oynanışın ulaşmadığı düğümler", "", "_Bu düğümlere örnek oynanışlarda ulaşılamadı; metinleri bağlamsız, bütün seçenekleriyle burada._", "");
    for (const node of unread) md.push(...staticNode(node, text, (reverse.get(node.id) ?? []).map(title)));
  }
  writeFileSync(run.path("yollar.md"), `${md.join("\n")}\n`);
  return "yollar.md";
}

/** One playthrough. Choices lean toward the nearest scene neither this path nor an earlier one has shown. */
function playthrough(session: Session, text: (b: Beat) => string, reverse: Map<string, string[]>, covered: Set<string>, rand: () => number): Walk {
  const lines: string[] = [];
  const seen = new Set<string>();
  let shown: string | undefined;
  for (let steps = 0; steps < 80; steps++) {
    const v = session.view();
    // An exploration scene stays on the same node while spots are opened: show its
    // beats once, or the reader sees one line repeated as if every path said it.
    if (v.node.id !== shown) lines.push(`### ${v.node.title} (${v.node.id})`, ...v.beats.map(text));
    shown = v.node.id;
    seen.add(v.node.id);
    if (v.mode === "ending") {
      if (v.ending?.kind === "mid" && session.returnToCheckpoint()) {
        lines.push("_(ara son; kontrol noktasına dönülüyor)_", "");
        continue;
      }
      const epilogues = session.epilogues();
      if (v.ending?.kind === "main" && epilogues.length) lines.push("", "**Epilog**", ...epilogues.map((e) => `${e.title}: ${e.text}`));
      break;
    }
    const legal = legalChoices(v);
    if (legal.length === 0) break;
    const intent = (pick: string) => (v.node.type === "scene" && v.node.interaction.type === "freeText" ? v.node.interaction.intents.find((i) => i.id === pick) : undefined);
    // The player types here; an intent's description is for the interpreter, never shown.
    // Typing its first example keeps `{soz.…}` echoes real for the readers.
    const said = (pick: string) => (v.mode === "freeText" ? (intent(pick)?.examples?.[0] ?? intent(pick)?.description ?? pick) : undefined);
    // Spots keep the node, so steering would always skip them: exploring stays random.
    const pick = v.mode === "explore" ? legal[Math.floor(rand() * legal.length)]! : steer(session, legal, said, distances(reverse, (id) => !covered.has(id) && !seen.has(id)), rand);
    const choice = v.choices.find((c) => c.id === pick)!;
    const result = session.choose(pick, said(pick));
    if (v.mode === "freeText") lines.push(`> **Oyuncu yazdı:** “${said(pick)}” _(niyet: ${pick}; niyet açıklaması oyuncuya gösterilmez)_`, ...result.outcome.map(text), "");
    else lines.push(`> **Seçim:** ${choice.hidden ? "(süre doldu)" : choice.text}`, ...result.outcome.map(text), "");
  }
  return { ending: session.state.node, nodes: [...seen], lines };
}

/** Steps from each node to the nearest target, over the condition-free graph. */
function distances(reverse: Map<string, string[]>, target: (id: string) => boolean): Map<string, number> {
  const dist = new Map<string, number>();
  const queue = [...new Set([...reverse.keys(), ...[...reverse.values()].flat()])].filter(target);
  for (const id of queue) dist.set(id, 0);
  while (queue.length) {
    const id = queue.shift()!;
    for (const from of reverse.get(id) ?? []) {
      if (dist.has(from)) continue;
      dist.set(from, dist.get(id)! + 1);
      queue.push(from);
    }
  }
  return dist;
}

/** Tries every legal pick, keeps those that land nearest an unseen scene, and draws one of them. */
function steer(session: Session, legal: string[], said: (pick: string) => string | undefined, dist: Map<string, number>, rand: () => number): string {
  const scored = legal.map((id) => {
    session.choose(id, said(id));
    const node = session.state.node;
    session.rewind(1);
    return { id, d: dist.get(node) ?? Infinity };
  });
  const best = Math.min(...scored.map((s) => s.d));
  const ties = scored.filter((s) => s.d === best);
  return ties[Math.floor(rand() * ties.length)]!.id;
}

/** A node read on its own: its beats, then every way out with its reaction. */
function staticNode(node: GameNode, text: (b: Beat) => string, from: string[]): string[] {
  const lines = [`### ${node.title} (${node.id})`, `_(buraya gelinen sahneler: ${from.join(", ") || "-"})_`, ...node.beats.map(text)];
  if (node.type === "scene") {
    const i = node.interaction;
    if (i.type === "choice") for (const o of i.options) lines.push(`> **Seçenek:** ${o.hidden ? "(süre dolarsa)" : o.text}`, ...(o.outcome ?? []).map(text));
    else if (i.type === "freeText") for (const o of i.intents) lines.push(`> **Oyuncu yazarsa:** “${o.examples?.[0] ?? o.description}”`, ...(o.outcome ?? []).map(text));
    else if (i.type === "explore") for (const s of i.spots) lines.push(`> **İncele:** ${s.label}`, ...s.beats.map(text));
  }
  return [...lines, ""];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The two story readers of stage 3. They read the same round, side by side. */
export type StoryStep = "kk4" | "okur";

const STORY_TITLE: Record<StoryStep, string> = { kk4: "Süreklilik ve bütünlük (KK 4)", okur: "İlk okur" };

const KIND_LABEL: Record<string, string> = {
  gecis: "geçiş",
  butunluk: "bütünlük",
  kim: "kim bu",
  ne: "ne oldu",
  neden: "neden",
  secim: "seçim",
  karsilik: "karşılıksız",
  son: "son",
};

interface StoryIssue {
  node: string;
  kind?: string;
  severity: "ciddi" | "hafif";
  problem: string;
  fix: string;
}

/**
 * KK 4 and the first reader may both send a node back in the same round: each keeps its own
 * section of `sahneler/<node>.geri.md`. Anything older (an earlier round, a code check the
 * writer already answered) is dropped, or the writer would fix it a second time.
 */
function storyFeedback(run: Run, step: StoryStep, round: number, node: string, notes: string[]): void {
  const file = `sahneler/${node}.geri.md`;
  const other: StoryStep = step === "kk4" ? "okur" : "kk4";
  const header = (s: StoryStep) => `## ${STORY_TITLE[s]} · tur ${round}`;
  const sections: string[] = [];
  if (run.has(file)) {
    const text = run.text(file);
    const at = text.indexOf(header(other));
    if (at >= 0) {
      const rest = text.slice(at);
      const end = rest.indexOf("\n## ");
      sections.push((end >= 0 ? rest.slice(0, end) : rest).trimEnd());
    }
  }
  const own = [header(step), ...notes.map((n) => `- ${n}`)].join("\n");
  if (step === "kk4") sections.unshift(own);
  else sections.push(own);
  mkdirSync(run.path("sahneler"), { recursive: true });
  writeFileSync(run.path(file), `${sections.join("\n\n")}\n`);
}

/** Serious issues send their node back to its writer; minor ones ride along or are only noted. */
function storyCheck(run: Run, step: StoryStep, round: number, score: number, issues: StoryIssue[], lead: string[] = []): NodeCheck {
  const nodes = new Set(assemble(run).game.nodes.map((n) => n.id));
  const serious = issues.filter((i) => i.severity === "ciddi");
  const unknown = [...new Set(serious.map((i) => i.node).filter((id) => !nodes.has(id)))];
  if (unknown.length) {
    const notes = unknown.map((id) => `"${id}" oyunda bir düğüm değil; düğüm kimliğini yollar.md'deki başlıkta parantez içinde yazdığı gibi yaz.`);
    return { ...run.record(step, round, formatFail(notes)), redo: [] };
  }
  const label = (i: StoryIssue) => (i.kind && KIND_LABEL[i.kind] ? ` (${KIND_LABEL[i.kind]})` : "");
  const redo = [...new Set(serious.map((i) => i.node))];
  for (const node of redo) {
    storyFeedback(run, step, round, node, issues.filter((i) => i.node === node).map((i) => `${i.severity}${label(i)}: ${i.problem} Düzeltme: ${i.fix}`));
  }
  const notes = [...lead, ...issues.map((i) => `[${i.node}] ${i.severity}${label(i)}: ${i.problem}`)];
  return { ...run.record(step, round, { passed: serious.length === 0, score, notes }), redo };
}

/** KK 4 · Süreklilik ve bütünlük: the playthroughs read against the world and the treatment. */
export function checkContinuity(run: Run, round: number): NodeCheck {
  const parsed = parseFile(run, `turlar/kk4-${round}.json`, Continuity);
  if (!parsed.ok) return { ...run.record("kk4", round, formatFail(parsed.notes)), redo: [] };
  return storyCheck(run, "kk4", round, parsed.value.score, parsed.value.issues);
}

/** İlk okur: the playthroughs read as a first-time player, who knows nothing else. */
export function checkReading(run: Run, round: number): NodeCheck {
  const parsed = parseFile(run, `turlar/okur-${round}.json`, Reading);
  if (!parsed.ok) return { ...run.record("okur", round, formatFail(parsed.notes)), redo: [] };
  return storyCheck(run, "okur", round, parsed.value.score, parsed.value.issues, [`anladığı hikâye: ${parsed.value.story}`]);
}

/**
 * Türkçe editör: an edit that breaks its node is set aside and the writer's
 * text stays. Never rejects; nodes that still read as translated go back to
 * the editor once (round 1 only), with the phrases in `duzelti/<node>.geri.md`.
 */
export function checkEdits(run: Run, round = 1): NodeCheck {
  const dir = run.path("duzelti");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json") && !f.endsWith(".red.json") && `duzelti/${f}` !== EDIT_SOURCES) : [];
  const before = nodeErrors(assemble(run, { scenes: true, extras: true }));
  const notes: string[] = [];
  for (const f of files) {
    const node = f.replace(/\.json$/, "");
    const parsed = ScenePatch.safeParse(run.read(`duzelti/${f}`));
    const after = parsed.success ? nodeErrors(assemble(run, { scenes: true, edits: true, extras: true })) : undefined;
    const broke = !after || (after.get(node) ?? 0) > (before.get(node) ?? 0);
    if (broke) {
      renameSync(run.path(`duzelti/${f}`), run.path(`duzelti/${node}.red.json`));
      notes.push(`[${node}] düzelti reddedildi (biçim ya da mantık bozuldu); yazarın metni kaldı.`);
    }
  }
  // Remember which writer text each kept change was made from: a later rewrite makes it stale.
  const sources = editSources(run);
  for (const f of files) {
    const node = f.replace(/\.json$/, "");
    if (run.has(`duzelti/${f}`) && run.has(`sahneler/${node}.json`) && !sources[node]) sources[node] = digest(run, `sahneler/${node}.json`);
  }
  if (files.length) run.write(EDIT_SOURCES, sources);
  const { game } = assemble(run, { scenes: true, edits: true, extras: true });
  writeGame(run, game);
  const rejected = notes.length;

  const calques = scanCalques(game);
  const redo = round < 2 ? [...calques.keys()] : [];
  for (const [node, found] of calques) {
    notes.push(`kalıp [${node}] ${found.map((c) => `"${c.text}"`).join("; ")}`);
    if (round < 2) run.feedback(`duzelti/${node}.geri.md`, found.map((c) => `"${c.text}" → ${c.why}`));
  }
  notes.unshift(`${files.length} düğüm düzeltildi, ${rejected} düzelti geri çevrildi, ${calques.size} düğümde çeviri kalıbı kaldı.`);
  const result = run.record("duzelti", round, { passed: true, score: -calques.size, notes });
  return { ...result, redo };
}

/** Node id to the texts in it that match a known calque. */
function scanCalques(game: Game): Map<string, { text: string; why: string }[]> {
  const out = new Map<string, { text: string; why: string }[]>();
  for (const { text, site } of collectSites(game).texts) {
    if (!site.node) continue;
    const shown = text.length > 140 ? `${text.slice(0, 137)}…` : text;
    for (const c of findCalques(text)) {
      const list = out.get(site.node) ?? [];
      if (!list.some((x) => x.text === shown && x.why === c.why)) list.push({ text: shown, why: c.why });
      out.set(site.node, list);
    }
  }
  return out;
}

/** Share of a free-text node's own examples the browser matcher gets right with each one held out. */
export const YORUM_HIT = 0.8;
/** Share of the node's rejects that still go to the fallback with each one held out. */
export const YORUM_REJECT = 0.6;

export interface YorumScore {
  node: string;
  hit: number;
  reject: number;
  misses: string[];
}

/**
 * Plays every example against the matcher the browser uses, holding that example out, so the
 * score says how the node does on answers it has not seen.
 */
export function scoreYorum(intents: readonly { id: string; description: string; examples: readonly string[]; keywords?: readonly string[] }[], rejects: readonly string[]): Omit<YorumScore, "node"> {
  let hits = 0;
  let total = 0;
  const misses: string[] = [];
  for (const intent of intents) {
    intent.examples.forEach((example, k) => {
      const held = intents.map((i) => (i.id === intent.id ? { ...i, examples: i.examples.filter((_, j) => j !== k) } : i));
      const got = interpretLocal(example, held, rejects).intent;
      total++;
      if (got === intent.id) hits++;
      else misses.push(`"${example}" → ${got ?? "yedek"} (beklenen ${intent.id})`);
    });
  }
  let kept = 0;
  rejects.forEach((reject, k) => {
    const got = interpretLocal(reject, intents, rejects.filter((_, j) => j !== k)).intent;
    if (got === null) kept++;
    else misses.push(`"${reject}" → ${got} (beklenen yedek)`);
  });
  return { hit: total ? hits / total : 0, reject: rejects.length ? kept / rejects.length : 0, misses };
}

/**
 * Stage 3 step 6a: yorum/<node>.json for every free-text node. Code decides: the ids must be the
 * node's intents, examples must not repeat or sit in two intents, and the browser matcher must
 * get the held-out examples and rejects right often enough.
 */
export function checkYorum(run: Run, round: number): NodeCheck {
  const { game: base } = assemble(run, { scenes: true, edits: true, extras: true });
  const free = base.nodes.flatMap((n) => (n.type === "scene" && n.interaction.type === "freeText" ? [{ node: n, inter: n.interaction }] : []));
  const notes: string[] = [];
  const redo: string[] = [];
  if (free.length === 0) {
    const result = run.record("yorum", round, { passed: true, score: 1, notes: ["Serbest metin düğümü yok; yazılacak örnek yok."] });
    return { ...result, redo };
  }
  let sum = 0;
  for (const { node, inter } of free) {
    const parsed = parseFile(run, `yorum/${node.id}.json`, Yorum);
    if (!parsed.ok) {
      notes.push(...parsed.notes.map((n) => `${node.id}: ${n}`));
      redo.push(node.id);
      continue;
    }
    const y = parsed.value;
    const own: string[] = [];
    if (y.node !== node.id) own.push(`"node" alanı ${node.id} olmalı, "${y.node}" yazılmış.`);
    const ids = inter.intents.map((i) => i.id);
    const written = y.intents.map((i) => i.id);
    for (const id of ids) if (!written.includes(id)) own.push(`"${id}" niyetine örnek yazılmamış.`);
    for (const id of written) if (!ids.includes(id)) own.push(`"${id}" bu düğümün niyeti değil (${ids.join(", ")}).`);
    const owner = new Map<string, string>();
    for (const i of y.intents) {
      for (const e of i.examples) {
        const key = e.trim().toLocaleLowerCase("tr");
        const prev = owner.get(key);
        if (prev && prev !== i.id) own.push(`"${e}" hem ${prev} hem ${i.id} niyetinde; bir cevap tek niyete ait olmalı.`);
        owner.set(key, i.id);
      }
    }
    for (const r of y.rejects) if (owner.has(r.trim().toLocaleLowerCase("tr"))) own.push(`"${r}" hem ret hem niyet örneği.`);
    const keyOwner = new Map<string, string>();
    for (const i of y.intents) {
      for (const k of i.keywords) {
        const key = k.toLocaleLowerCase("tr");
        const prev = keyOwner.get(key);
        if (prev && prev !== i.id) own.push(`"${k}" anahtar kelimesi hem ${prev} hem ${i.id} niyetinde; bir kelime tek niyeti göstermeli.`);
        keyOwner.set(key, i.id);
      }
    }
    if (own.length === 0) {
      const intents = inter.intents.map((i) => ({
        id: i.id,
        description: i.description,
        examples: [...(i.examples ?? []), ...(y.intents.find((w) => w.id === i.id)?.examples ?? [])],
        keywords: y.intents.find((w) => w.id === i.id)?.keywords ?? [],
      }));
      const score = scoreYorum(intents, y.rejects);
      sum += (score.hit + score.reject) / 2;
      if (score.hit < YORUM_HIT || score.reject < YORUM_REJECT) {
        own.push(
          `Eşleştirici örneklerin %${Math.round(score.hit * 100)} kadarını doğru niyete (en az %${YORUM_HIT * 100}), retlerin %${Math.round(score.reject * 100)} kadarını yedeğe (en az %${YORUM_REJECT * 100}) gönderiyor. Karışanlar: ${score.misses.slice(0, 8).join("; ")}. Niyetleri ayıran kelimeleri örneklerde daha çok kullan, birbirine benzeyen örnekleri ayır.`,
        );
      }
    }
    if (own.length > 0) {
      redo.push(node.id);
      notes.push(...own.map((n) => `${node.id}: ${n}`));
    }
  }
  if (redo.length > 0) return { ...run.record("yorum", round, { passed: false, score: sum / free.length, notes }, `turlar/yorum-${round}.geri.md`), redo };
  const { game } = assemble(run, { scenes: true, edits: true, extras: true, play: true });
  writeGame(run, game);
  return { ...run.record("yorum", round, { passed: true, score: sum / free.length, notes: [`${free.length} serbest metin düğümü; eşleştirici kendi örneklerinde geçti.`] }), redo };
}

/**
 * Stage 3 step 6b: ozet.json, the lines the browser builds the final summary and profile from.
 * Every ending and every variable needs its lines; only personal slots may be filled in them.
 */
export function checkOzet(run: Run, round: number): CheckResult {
  const parsed = parseFile(run, "ozet.json", Ozet);
  if (!parsed.ok) return run.record("ozet", round, formatFail(parsed.notes));
  const kit = parsed.value;
  const { game } = assemble(run, { scenes: true, edits: true, extras: true, play: true });
  const notes: string[] = [];
  const endings = game.nodes.filter((n) => n.type === "ending").map((n) => n.id);
  const written = kit.endings.map((e) => e.ending);
  for (const id of endings) if (!written.includes(id)) notes.push(`${id} sonu için özet cümlesi yok.`);
  for (const id of written) if (!endings.includes(id)) notes.push(`"${id}" oyunda bir son değil.`);
  if (new Set(written).size !== written.length) notes.push("Aynı sona birden fazla özet yazılmış.");
  const vars = game.state.variables.map((v) => v.id);
  const wvars = kit.variables.map((v) => v.id);
  for (const id of vars) if (!wvars.includes(id)) notes.push(`${id} değişkeni için satır yok.`);
  for (const id of wvars) if (!vars.includes(id)) notes.push(`"${id}" oyunda bir değişken değil.`);
  const slots = new Set((game.personal?.slots ?? []).map((s) => s.id));
  const texts: [string, string, number][] = [
    ...kit.endings.map((e): [string, string, number] => [`${e.ending} sonu`, e.text, 320]),
    ...kit.variables.flatMap((v): [string, string, number][] => [
      [`${v.id}.high`, v.high, 160],
      [`${v.id}.low`, v.low, 160],
      [`${v.id}.highTrait`, v.highTrait, 30],
      [`${v.id}.lowTrait`, v.lowTrait, 30],
    ]),
  ];
  for (const [where, text, max] of texts) {
    if (text.length > max) notes.push(`${where} ${text.length} karakter; en çok ${max}.`);
    for (const p of scanPlaceholders(text)) {
      if (p.kind !== "slot") notes.push(`${where}: ${p.raw} kullanılamaz; özette yalnızca kişisel alanlar ({ad} gibi) doldurulur.`);
      else if (!slots.has(p.id)) notes.push(`${where}: {${p.id}} oyunda kişisel alan değil.`);
    }
  }
  for (const v of kit.variables) if (/[.!?]$/.test(v.highTrait.trim()) || /[.!?]$/.test(v.lowTrait.trim())) notes.push(`${v.id}: özellikler ("Cesur" gibi) cümle değil, kısa bir sıfat olmalı.`);
  if (notes.length > 0) return run.record("ozet", round, { passed: false, score: 0, notes }, `turlar/ozet-${round}.geri.md`);
  game.summary = kit;
  writeGame(run, game);
  return run.record("ozet", round, { passed: true, score: 1, notes: [`${kit.endings.length} son, ${kit.variables.length} değişken satırı`] });
}

function nodeErrors({ game, problems }: { game: Game; problems: Problem[] }): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (node?: string) => node && counts.set(node, (counts.get(node) ?? 0) + 1);
  problems.forEach((p) => add(p.node));
  runKK3(game).findings.filter((f) => f.severity === "error").forEach((f) => add(f.node));
  return counts;
}

export function checkExtras(run: Run): CheckResult {
  const parsed = parseFile(run, "ekler.json", Extras);
  if (!parsed.ok) return run.record("ekler", 1, formatFail(parsed.notes));
  const { game } = assemble(run, { scenes: true, edits: true, extras: true });
  const notes = runKK3(game)
    .findings.filter((f) => f.severity === "error" && /^(epilogues|codex)/.test(f.path ?? ""))
    .map(describe);
  const endings = game.nodes.filter((n) => n.type === "ending" && n.ending === "main").length;
  if (parsed.value.epilogues.length < endings) notes.push(`${endings} ana son var ama ${parsed.value.epilogues.length} epilog yazılmış; her ana son en az bir epilogla bitmeli.`);
  if (notes.length > 0) return run.record("ekler", 1, formatFail(notes));
  writeGame(run, game);
  return run.record("ekler", 1, { passed: true, score: 0, notes: [`${parsed.value.epilogues.length} epilog, ${parsed.value.codex.length} kodeks kaydı`] });
}

// ---------------------------------------------------------------------------
// Aşama 4 · Görsel ve ses planı
// ---------------------------------------------------------------------------

function checkPlan(
  run: Run,
  step: "gorsel" | "ses",
  round: number,
  global: z.ZodType,
  perNode: z.ZodType<{ node: string }>,
  layers: Layers,
): NodeCheck {
  const { game: base } = assemble(run, { scenes: true, edits: true, extras: true });
  const redo = new Set<string>();
  const notes: string[] = [];
  const said = new Map<string, string[]>();
  const say = (node: string, texts: string[]) => {
    redo.add(node);
    notes.push(...texts.map((t) => `[${node}] ${t}`));
    said.set(node, [...(said.get(node) ?? []), ...texts]);
    run.feedback(`${step}/${node}.geri.md`, said.get(node)!);
  };
  const info: string[] = [];

  const g = parseFile(run, `${step}/genel.json`, global);
  if (!g.ok) say("genel", g.notes);
  else {
    const value = g.value as { characters: { id: string }[]; locations: { id: string }[] };
    const missingChars = base.world.characters.filter((c) => !value.characters.some((x) => x.id === c.id)).map((c) => c.id);
    const missingLocs = base.world.locations.filter((l) => !value.locations.some((x) => x.id === l.id)).map((l) => l.id);
    const texts = [
      ...(missingChars.length ? [`Şu karakterler eksik: ${missingChars.join(", ")}`] : []),
      ...(missingLocs.length ? [`Şu mekânlar eksik: ${missingLocs.join(", ")}`] : []),
    ];
    if (step === "ses") {
      // Every voice gets an English design prompt: a voice model can make the game's own voices from it.
      const audio = g.value as AudioGlobal;
      const undesigned = audio.characters.filter((c) => !c.design).map((c) => c.id);
      if (undesigned.length) texts.push(`Şu karakterlerin İngilizce ses tarifi (design) yok: ${undesigned.join(", ")}`);
      if (!audio.narrator) texts.push("Anlatıcının İngilizce ses tarifi (narrator.design) yok.");
    }
    if (texts.length) say("genel", texts);
  }

  for (const node of base.nodes) {
    const parsed = parseFile(run, `${step}/${node.id}.json`, perNode);
    if (!parsed.ok) say(node.id, parsed.notes);
    else if (parsed.value.node !== node.id) say(node.id, [`Dosyadaki node alanı "${parsed.value.node}"; "${node.id}" olmalı.`]);
  }

  if (redo.size === 0) {
    const { game, problems } = assemble(run, { ...ALL_LAYERS, ...layers });
    for (const p of problems) say(p.node ?? "genel", [p.message]);
    if (step === "gorsel") {
      // One fixed description per place keeps its room the same from shot to shot.
      const bare = game.world.locations.filter((l) => !l.visualPrompt).map((l) => l.id);
      if (bare.length) say("genel", [`Şu mekânların sabit İngilizce tarifi (setPrompt) yok: ${bare.join(", ")}`]);
    }
    const stale = stalePlans(run, step, game);
    for (const node of stale) say(node, [STALE_PLAN]);
    if (step === "gorsel") for (const [node, texts] of brandProblems(game)) say(node, texts);
    for (const f of runKK3(game).findings.filter((f) => f.severity === "error")) say(f.node ?? "genel", [describe(f)]);
    if (step === "gorsel") {
      const { due, noted } = stillDue(run, "gorsel", checkPictures(game, { player: playerOf(run) }));
      // A stale plan is redrawn from scratch: what its shots show now does not matter.
      for (const f of due) if (!stale.includes(f.node ?? "")) say(f.node ?? "genel", [describe(f)]);
      info.push(flowLine(flowStats(game), true), ...noted.map((f) => `uyarı ${describe(f)}`));
    }
    if (redo.size === 0) {
      tracePlans(run, step, game);
      writeGame(run, game);
    }
  }
  const result = run.record(step, round, { passed: redo.size === 0, score: -notes.length, notes: [...notes, ...info] });
  return { ...result, redo: [...redo] };
}

/** What each node's plan was made from: the plan file, and the beats its shots and sounds hang on. */
const PLAN_SOURCES = "turlar/plan-izi.json";
type PlanStep = "gorsel" | "ses";
type PlanSources = Record<PlanStep, Record<string, { plan: string; beats: string }>>;

function planSources(run: Run): PlanSources {
  try {
    return { gorsel: {}, ses: {}, ...(run.read(PLAN_SOURCES) as Partial<PlanSources>) };
  } catch {
    return { gorsel: {}, ses: {} };
  }
}

/** Who speaks where: a plan names beats by position, so added, removed or reordered beats break it. */
function beatOrder(node: GameNode): string {
  const list = (beats: readonly Beat[] | undefined) => (beats ?? []).map((b) => (b.type === "line" ? b.speaker : "-")).join(",");
  const parts = [list(node.beats)];
  if (node.type === "scene") {
    const i = node.interaction;
    if (i.type === "choice") parts.push(...i.options.map((o) => `${o.id}:${list(o.outcome)}`));
    else if (i.type === "freeText") parts.push(...i.intents.map((o) => `${o.id}:${list(o.outcome)}`));
    else if (i.type === "explore") parts.push(...i.spots.map((p) => `${p.id}:${list(p.beats)}`));
  }
  return parts.join("|");
}

/** The plan file as it stands; rewriting it counts as looking at it again, even with the same words. */
const planStamp = (run: Run, file: string) => `${digest(run, file)}@${Math.round(statSync(run.path(file)).mtimeMs)}`;

/** Nodes whose plan was made for other beats: its shots and sounds would fall on the wrong words. */
function stalePlans(run: Run, step: PlanStep, game: Game): string[] {
  const known = planSources(run)[step];
  return game.nodes.filter((n) => {
    const file = `${step}/${n.id}.json`;
    const source = known[n.id];
    return source && run.has(file) && source.plan === planStamp(run, file) && source.beats !== beatOrder(n);
  }).map((n) => n.id);
}

/** Remembers the beats each plan stands for; `missing` leaves the known ones alone. */
function tracePlans(run: Run, step: PlanStep, game: Game, missing = false): void {
  const all = planSources(run);
  for (const n of game.nodes) {
    const file = `${step}/${n.id}.json`;
    if (run.has(file) && !(missing && all[step][n.id])) all[step][n.id] = { plan: planStamp(run, file), beats: beatOrder(n) };
  }
  mkdirSync(run.path("turlar"), { recursive: true });
  run.write(PLAN_SOURCES, all);
}

const STALE_PLAN = "Sahne metni bu plandan sonra yeniden yazıldı; parçaların sırası değişti, planlar yanlış cümlelere denk geliyor. Dosyayı düğümün güncel metnine göre yeniden kur; görsel planda hâlâ uyan planları id, prompt ve motionPrompt alanlarıyla aynen bırak (onların görseli ve klibi yeniden üretilmez), yalnızca eksik olanı ekle.";

/** Image models draw a named brand as its real logo, so prompts must describe products without one. */
function brandProblems(game: Game): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (node: string, where: string, text: string | undefined) => {
    const found = text ? brandMentions(text) : [];
    if (found.length) out.set(node, [...(out.get(node) ?? []), `${where} marka adı geçiyor (${found.join(", ")}). Ürünü markasız tarif et; ör. "plain unlabeled metal cans", "old black laptop with no logo".`]);
  };
  add("genel", "Kapak promptunda", game.meta.coverPrompt);
  for (const c of game.world.characters) add("genel", `${c.id} karakterinin görünüş promptunda`, c.appearancePrompt);
  for (const node of game.nodes) for (const shot of node.visual?.shots ?? []) {
    add(node.id, `${shot.id} planının promptunda`, shot.prompt);
    add(node.id, `${shot.id} planının hareket promptunda`, shot.motionPrompt);
  }
  return out;
}

export const checkVisuals = (run: Run, round: number) => checkPlan(run, "gorsel", round, VisualGlobal, VisualNode, { audio: false });
// Each plan is checked on its own: a broken visual file must not fail the audio check.
export const checkAudio = (run: Run, round: number) => checkPlan(run, "ses", round, AudioGlobal, AudioNode, { visuals: false });

/** Three pilot nodes for Onay 3: the start, the most tense scene, and a main ending. */
export function writePilot(run: Run): string[] {
  const { game } = assemble(run, ALL_LAYERS);
  const scenes = game.nodes.filter((n) => n.type === "scene");
  const tense = [...scenes].filter((n) => n.id !== game.start).sort((a, b) => (b.type === "scene" && a.type === "scene" ? b.tension - a.tension : 0))[0];
  const ending = game.nodes.find((n) => n.type === "ending" && n.ending === "main");
  const picks = [game.start, tense?.id, ending?.id].filter((id): id is string => Boolean(id));
  const chars = new Map(game.world.characters.map((c) => [c.id, c]));
  const locs = new Map(game.world.locations.map((l) => [l.id, l]));
  const md = [`# Pilot · ${game.meta.title}`, "", `Kapak: ${game.meta.coverPrompt ?? "-"} (mekân: ${game.meta.coverLocation ?? "-"})`, ""];
  md.push("## Karakterler", ...game.world.characters.map((c) => `- ${c.id}: ${c.appearance} | görünüş: ${JSON.stringify(c.look)} | ses: ${c.voice?.description ?? ""} ${JSON.stringify(c.voice?.tts)}`), "");
  for (const id of picks) {
    const node = game.nodes.find((n) => n.id === id)!;
    const loc = node.location ? locs.get(node.location) : undefined;
    md.push(`## ${node.id} · ${node.title}`, `Mekân: ${loc?.name ?? "-"} | sahne: ${JSON.stringify(loc?.set)} | ortam sesi: ${loc?.soundscape?.join(", ") ?? "-"}`);
    if (node.type === "scene") md.push(`Gerilim: ${node.tension}`);
    if (node.visual?.offscreen?.length) md.push(`Yalnızca sesi duyulanlar (offscreen): ${node.visual.offscreen.map((id) => chars.get(id)?.name ?? id).join(", ")}`);
    md.push("", "Metin:", ...node.beats.map((b, i) => `${i}. ${b.type === "line" ? `${chars.get(b.speaker)?.name ?? b.speaker} (${b.emotion ?? "-"})` : "anlatım"}: ${b.text}${b.shot ? ` [plan ${b.shot}]` : ""}`));
    md.push("", "Planlar:", ...(node.visual?.shots ?? []).map((s) => `- ${s.id} (${s.framing ?? "-"}, ${s.motion ?? "-"}, ${s.characters?.join("+") ?? "-"}): ${s.description} | prompt: ${s.prompt ?? "-"}`));
    md.push("", `Müzik: ${JSON.stringify(node.audio?.music)}`, ...(node.audio?.sfx ?? []).map((s) => `- efekt ${s.kind} @${s.atBeat}: ${s.description}`), "");
  }
  writeFileSync(run.path("pilot.md"), `${md.join("\n")}\n`);
  return picks;
}

// ---------------------------------------------------------------------------
// Aşama 5 · Üretim ve yayın
// ---------------------------------------------------------------------------

export function buildGame(run: Run): CheckResult {
  const { game, problems } = assemble(run, ALL_LAYERS);
  const kk3 = runKK3(game);
  const stale = (["gorsel", "ses"] as const).flatMap((step) => stalePlans(run, step, game).map((node) => `[${node}] ${step} planı eski metne göre yazılmış; önce ${step === "gorsel" ? "gorsel-yonetmen" : "ses-yonetmeni"} bu düğümü yeniden yazsın, sonra kitap kontrol ${step}.`));
  const notes = [...problems.map((p) => (p.node ? `[${p.node}] ${p.message}` : p.message)), ...stale, ...kk3.findings.filter((f) => f.severity === "error").map(describe)];
  writeGame(run, game);
  return run.record("derleme", 1, { passed: notes.length === 0, score: -notes.length, notes: notes.length ? notes : ["oyun/game.json yazıldı"] });
}

export interface Audit {
  /** The one-line measure of the whole game. */
  line: string;
  /** Nodes whose words need the writer again, and nodes whose shots need the visual director. */
  scenes: string[];
  shots: string[];
  notes: string[];
  /** The structure has no `cast`: the audit guessed who is in each scene. */
  guessed: boolean;
}

const OPENING_NOTE = "Açılış: ilk iki parçada oyuncu nerede olduğunu, kim olduğunu ve ne istediğini anlasın; olayları ve seçenekleri değiştirme.";
const BRIDGE_NOTE =
  "Köprü: sahneler birbirinden kopuk başlıyor. iskelet.md'deki \"Geliş\" satırlarına bak; ilk parçayı oyuncunun geldiği söze, seçime ya da nesneye bağla, mekân ya da zaman değiştiyse nerede olduğunu ve ne kadar zaman geçtiğini söyle. Olayları, bilgileri ve seçeneklerin anlamını değiştirme.";

/** `kitap onar`: a finished game starts its repair. The game as published stays in onarim/. */
export function startRepair(run: Run): string[] {
  const missing = ["yapi.json", "yonetim.json", "iskelet.md", "oyun/game.json"].filter((f) => !run.has(f));
  if (missing.length) throw new Error(`Onarım bitmiş bir koşu ister; eksik: ${missing.join(", ")}`);
  const notes: string[] = [];
  if (run.repair() && run.next().startsWith("ONARIM")) notes.push("onarım zaten sürüyor, kaldığı yerden devam edilir");
  else {
    const copy = `onarim/game-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}.json`;
    mkdirSync(run.path("onarim"), { recursive: true });
    copyFileSync(run.path("oyun/game.json"), run.path(copy));
    notes.push(`yayındaki oyun saklandı: ${copy}`);
    run.record("onarim", 1, { passed: true, score: 0, notes });
  }
  if (!run.has("gruplar.json")) makeGroups(run);
  return notes;
}

/**
 * Akış denetimi of a finished run: measures dialogue and pictures, and leaves each node's
 * findings where its agent reads them, so a game already produced can be repaired node by node
 * instead of starting over.
 */
export function auditFlow(run: Run): Audit {
  const { game } = assemble(run, ALL_LAYERS);
  const player = playerOf(run);
  const talk = checkDialogue(game, { player });
  const pictures = checkPictures(game, { player });
  const gather = (findings: Finding[], dir: "sahneler" | "gorsel") => {
    const grouped = byNode(findings.filter((f) => f.severity === "error").map((f) => ({ node: f.node, text: describe(f) })));
    for (const [node, texts] of grouped) if (node) run.feedback(`${dir}/${node}.geri.md`, texts);
    return [...grouped.keys()].filter(Boolean);
  };
  const scenes = gather(talk, "sahneler");
  const drawn = gather(pictures, "gorsel");
  // A repair touches only what is broken. A scene written again anyway gets its bridge too; where
  // another one starts abruptly, the first reader sends it back.
  if (run.repair()?.every((g) => g.step !== "sahneler")) {
    for (const id of scenes) {
      const texts = talk.filter((f) => f.node === id && f.severity === "error").map(describe);
      run.feedback(`sahneler/${id}.geri.md`, [...texts, id === game.start ? OPENING_NOTE : BRIDGE_NOTE]);
    }
    const metin = Object.fromEntries(game.nodes.filter((n) => run.has(`sahneler/${n.id}.json`)).map((n) => [n.id, digest(run, `sahneler/${n.id}.json`)]));
    mkdirSync(run.path("onarim"), { recursive: true });
    run.write(REPAIR_SCOPE, { scenes, shots: drawn, metin } satisfies RepairScope);
  }
  // A scene with new words needs its shots placed again anyway.
  const shots = [...new Set([...scenes, ...drawn])];
  // From here on a rewritten scene shows up as a stale plan.
  for (const step of ["gorsel", "ses"] as const) tracePlans(run, step, game, true);
  const line = flowLine(flowStats(game), true);
  const notes = [...talk, ...pictures].map((f) => `${f.severity === "warn" ? "uyarı " : ""}${describe(f)}`);
  run.record("denetim", 1, { passed: shots.length === 0, score: -shots.length, notes: [line, ...notes] });
  return { line, scenes, shots, notes, guessed: game.nodes.some((n) => !n.cast) };
}

/** The same measure for a bare game.json, without a run around it. */
export function auditGame(game: Game): Audit {
  const talk = checkDialogue(game);
  const pictures = checkPictures(game);
  const nodesOf = (findings: Finding[]) => [...new Set(findings.flatMap((f) => (f.severity === "error" && f.node ? [f.node] : [])))];
  return {
    line: flowLine(flowStats(game), true),
    scenes: nodesOf(talk),
    shots: nodesOf(pictures),
    notes: [...talk, ...pictures].map((f) => `${f.severity === "warn" ? "uyarı " : ""}${describe(f)}`),
    guessed: game.nodes.some((n) => !n.cast),
  };
}

/** KK 7 · Bot testi: thousands of random playthroughs, in code. */
export function botTest(run: Run, runs: number = ENDING_SHARE.runs): CheckResult {
  const game = run.read("oyun/game.json") as Game;
  const kk3 = runKK3(game);
  if (!kk3.game) return run.record("bot", 1, { passed: false, score: 0, notes: ["oyun/game.json KK 3'ten geçmiyor; önce kitap derle."] });
  const sim = simulate(buildIndex(kk3.game), { runs, seed: 1 });
  const mains = kk3.game.nodes.filter((n) => n.type === "ending" && n.ending === "main").map((n) => n.id);
  const notes: string[] = [];
  const problems: string[] = [];
  // Same gate as the structure stage (stuck runs included): writers cannot move the distribution.
  problems.push(...checkEndingShares(sim).map(describe));
  for (const id of mains) notes.push(`${id}: %${((100 * (sim.endings[id] ?? 0)) / sim.runs).toFixed(1)}`);
  notes.unshift(`${sim.runs} oynanış, ortalama ${sim.scenes.avg.toFixed(1)} sahne (${sim.scenes.min}-${sim.scenes.max})`);
  return run.record("bot", 1, { passed: problems.length === 0, score: -problems.length, notes: [...problems, ...notes] }, "bot.geri.md");
}

/** KK 5 · Görsel: issues send the shot's node back to the visual director. */
const KK5_KIND = { gorsel: "", klip: " (klip)", dudak: " (dudak senkronu)" } as const;

export function checkVisualReview(run: Run, round: number): NodeCheck {
  const parsed = parseFile(run, `turlar/kk5-${round}.json`, VisualReview);
  if (!parsed.ok) return { ...run.record("kk5", round, formatFail(parsed.notes)), redo: [] };
  const redo = [...new Set(parsed.value.issues.map((i) => i.node))];
  for (const node of redo) {
    run.feedback(`gorsel/${node}.geri.md`, parsed.value.issues.filter((i) => i.node === node).map((i) => `${i.shot}${KK5_KIND[i.kind ?? "gorsel"]}: ${i.problem} Düzeltme: ${i.fix}`));
  }
  const notes = parsed.value.issues.map((i) => `[${i.node}] ${i.shot}${KK5_KIND[i.kind ?? "gorsel"]}: ${i.problem}`);
  return { ...run.record("kk5", round, { passed: redo.length === 0, score: -redo.length, notes }), redo };
}

export function checkRelease(run: Run, round: number): CheckResult & { target?: string } {
  const parsed = parseFile(run, `turlar/onay4-${round}.json`, ReleaseApproval);
  if (!parsed.ok) return run.record("onay4", round, formatFail(parsed.notes));
  const a = parsed.value;
  const passed = a.decision === "pass";
  const result = run.record("onay4", round, { passed, score: a.score, notes: passed ? a.reasons : [`hedef: ${a.target}`, ...a.fixes] }, "yayin.geri.md");
  return { ...result, target: a.target };
}

/** The build report Onay 4 reads: every gate, every give-up, the bot numbers. */
export function writeReport(run: Run): string {
  const lines = ["# Derleme raporu", ""];
  const game = run.has("oyun/game.json") ? (run.read("oyun/game.json") as Game) : undefined;
  if (game) {
    const scenes = game.nodes.filter((n) => n.type === "scene").length;
    lines.push(`**${game.meta.title}** · ${game.meta.tagline}`, "", `${game.nodes.length} düğüm (${scenes} sahne, ${game.nodes.length - scenes} son), ${game.world.characters.length} karakter, ${game.world.locations.length} mekân, tahmini ${game.meta.estimatedMinutes ?? "?"} dk`, "");
  }
  if (game) lines.push(flowLine(flowStats(game), true).replace(/^akış/, "Akış"), "");
  // What a first-time player took the story to be: Onay 4 holds it against the user's idea.
  const readingOf = (round: number) => {
    const parsed = parseFile(run, `turlar/okur-${round}.json`, Reading);
    return parsed.ok ? { round, story: parsed.value.story } : undefined;
  };
  const reading = run.roundsOf("okur").map(readingOf).findLast(Boolean);
  if (reading) lines.push(`## İlk okurun anladığı hikâye (tur ${reading.round})`, "", reading.story, "");
  lines.push("## Kapılar (her adımın son sonucu)", "");
  const seen = new Map<string, ReturnType<Run["gates"]>[number]>();
  const history = new Map<string, string[]>();
  const verdict = (g: ReturnType<Run["gates"]>[number]) => (g.passed ? "geçti" : g.formatError ? "biçim hatası" : "ret");
  for (const g of run.gates()) {
    const key = `${g.step}#${g.round}`;
    seen.set(key, g);
    history.set(key, [...(history.get(key) ?? []), verdict(g)]);
  }
  for (const [key, g] of seen) {
    // Single-round steps (derleme, bot, ...) rerun after a fix under the same round: say so, or the
    // decision log's earlier "ret" reads as if it were still the current result.
    const runs = history.get(key)!;
    const rerun = runs.length > 1 ? `; ${runs.length}. çalıştırma, öncekiler: ${runs.slice(0, -1).join(", ")}` : "";
    lines.push(`- ${g.step} tur ${g.round}: ${verdict(g)} (puan ${Number.isInteger(g.score) ? g.score : g.score.toFixed(1)}${rerun})`);
    if (!g.passed || g.step === "bot") lines.push(...g.notes.slice(0, 8).map((n) => `  - ${n}`));
  }
  lines.push("", "## Karar günlüğü", "", run.has("gunluk.md") ? run.text("gunluk.md") : "-");
  writeFileSync(run.path("rapor.md"), `${lines.join("\n")}\n`);
  return "rapor.md";
}

export { MAX_ROUNDS };
