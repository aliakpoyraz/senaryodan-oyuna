import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Beat, Game, GameNode } from "@oyun/schema";
import { runKK3 } from "@oyun/gates";
import {
  assemble,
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
  checkScenes,
  checkStructure,
  checkUi,
  checkUiJudge,
  checkVisuals,
  checkYorum,
  chooseStructure,
  makeGroups,
  Run,
  startRepair,
  writePaths,
  writePilot,
  writeReport,
} from "../src";
import type { ScenePatch, World } from "../src";

/**
 * The sample game predates the flow gate and is mostly narration: here everybody meets Kenan, who
 * speaks up after every second piece of narration.
 */
const sample = ((game: Game) => {
  for (const node of game.nodes) {
    node.cast = ["kenan"];
    let quiet = 0;
    const line = (n: number): Beat => ({ type: "line", speaker: "kenan", text: `Seni dinliyorum, devam et ${n}.` });
    node.beats = node.beats.flatMap((b, i) => {
      quiet = b.type === "narration" ? quiet + 1 : 0;
      return quiet === 2 ? ((quiet = 0), [b, line(i)]) : [b];
    });
    const enough = () => {
      const lines = node.beats.filter((b) => b.type === "line").length;
      return lines >= 3 && lines / node.beats.length >= 0.4;
    };
    while (!enough()) node.beats.push(line(node.beats.length));
  }
  return game;
})(JSON.parse(readFileSync(new URL("../../../games/son-sefer/game.json", import.meta.url), "utf8")) as Game);

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

/** Everything the flow gate asks of a plan: Kenan in the picture, and a cut before one shot stands too long. */
const GENIS = { id: "genis", description: "Güverte.", framing: "medium", motion: "subtle", prompt: "deck", characters: ["kenan"], captionAlign: "sol" };
const YAKIN = { id: "yakin", description: "Kenan.", framing: "close", motion: "subtle", prompt: "an old man in a wet coat", characters: ["kenan"], captionAlign: "sag" };
const alternate = (id: string) => sample.nodes.find((n) => n.id === id)!.beats.map((_, beat) => ({ beat, shot: beat % 2 ? "yakin" : "genis" }));

const blocking = (notes: string[]) => notes.filter((n) => !n.startsWith("uyarı") && !n.startsWith("akış:"));

const strip = (beats: Beat[] | undefined) => beats?.map(({ shot: _s, voice: _v, ...rest }) => rest);

function patchOf(node: GameNode): ScenePatch {
  const patch: ScenePatch = { node: node.id, title: node.title, beats: strip(node.beats)! as ScenePatch["beats"] };
  if (node.type !== "scene") return patch;
  const i = node.interaction;
  if (i.type === "choice") {
    patch.prompt = i.prompt;
    patch.options = i.options.map((o) => ({ id: o.id, text: o.text, outcome: strip(o.outcome) as ScenePatch["beats"] | undefined, remember: o.remember, lockedHint: o.lockedHint }));
  } else if (i.type === "freeText") {
    patch.prompt = i.prompt;
    patch.placeholder = i.placeholder;
    patch.intents = i.intents.map((o) => ({ id: o.id, description: o.description, examples: o.examples ?? ["a", "b"], outcome: strip(o.outcome) as ScenePatch["beats"] | undefined, remember: o.remember }));
  } else if (i.type === "explore") {
    patch.prompt = i.prompt;
    patch.spots = i.spots.map((s) => ({ id: s.id, label: s.label, beats: strip(s.beats)! as ScenePatch["beats"] }));
    patch.exitText = i.exit.text;
  } else if (i.text) {
    patch.continueText = i.text;
  }
  return JSON.parse(JSON.stringify(patch)) as ScenePatch;
}

/** A run whose story stage is done and whose structure round 1 is the sample game. */
function sampleRun(): Run {
  const runs = mkdtempSync(join(tmpdir(), "kitap-asama-"));
  dirs.push(runs);
  const run = Run.create(runs, "k", { idea: "Gece vapurunda bir muhabire zarf verilir.", length: "tam" });
  mkdirSync(run.path("sahneler"));
  run.write("fikir.json", { verdict: "accept", rejectReason: "", idea: "Fikir.", genre: sample.meta.genre, tone: sample.meta.tone, additions: [] });
  const mains = sample.nodes.filter((n) => n.type === "ending" && n.ending === "main");
  const world: World = {
    characters: sample.world.characters.map((c, i) => ({
      id: c.id, name: c.name, role: c.role, description: c.description, goal: "hedef", secret: "sır", appearance: c.appearance,
      speechStyle: c.speechStyle, voice: { profile: c.voice?.profile ?? "ses", description: c.voice?.description ?? "ses" }, isPlayer: i === 0,
    })),
    locations: sample.world.locations.map((l) => ({ id: l.id, name: l.name, description: l.description, visual: l.visual ?? "v", ambience: l.ambience ?? "a" })),
    variables: sample.state.variables.map((v) => ({ ...v, description: v.description ?? "d", hidden: v.hidden ?? false })),
    flags: sample.state.flags.map((f) => ({ ...f, description: f.description ?? "d" })),
    endings: mains.map((n) => ({ id: n.id, title: n.title, choice: n.title, condition: "koşul", requires: [{ type: "var" as const, var: sample.state.variables[0]!.id, op: "gte" as const, value: 2 }] })),
  };
  run.write("dunya.json", world);
  run.write("tretman.json", {
    title: sample.meta.title, tagline: sample.meta.tagline, theme: "t", conflict: "c",
    acts: [1, 2, 3].map((act) => ({ act, summary: "s", dilemma: "d", ...(act < 3 ? { ifA: "a", ifB: "b" } : {}) })),
    arcs: [{ character: world.characters[0]!.id, arc: "a" }],
    endings: mains.map((n) => ({ id: n.id, summary: "s" })),
  });
  run.write("kisisel.json", sample.personal);
  run.write("turlar/yapi-1.json", { start: sample.start, nodes: sample.nodes.map((n) => ({ ...n, beats: [] })) });
  run.write("turlar/yonetim-1.json", {
    nodes: sample.nodes.filter((n) => n.type === "scene").map((n) => ({ id: n.id, tension: n.type === "scene" ? n.tension : 1, time: "gece", note: "yavaş" })),
    transitions: [],
  });
  for (const node of sample.nodes) run.write(`sahneler/${node.id}.json`, patchOf(node));
  return run;
}

function approveStructure(run: Run): void {
  copyFileSync(run.path("turlar/yapi-1.json"), run.path("yapi.json"));
  copyFileSync(run.path("turlar/yonetim-1.json"), run.path("yonetim.json"));
}

describe("stage 2-5 checks on the sample game", () => {
  it("passes the structure gates except the size targets of a full game, which cost no round", () => {
    const run = sampleRun();
    const result = checkStructure(run, 1);
    expect(result.formatError).toBe(true);
    const blocking = result.notes.filter((n) => !n.startsWith("uyarı") && !n.startsWith("son dağılımı") && !n.startsWith("Boyut ve kadro hatası"));
    expect(blocking.length).toBeGreaterThan(0);
    expect(blocking.filter((n) => !n.includes("TARGET_"))).toEqual([]);
    expect(result.notes.find((n) => n.startsWith("son dağılımı"))).toContain("e_taslak %10.8");
    expect(checkDirection(run, 1).notes).toEqual(["iskelet özeti: turlar/iskelet-1.md"]);
    expect(readFileSync(run.path("turlar/iskelet-1.md"), "utf8")).toContain("Son dağılımı (1000 rastgele oynanış, kodla ölçüldü): e_manset %15.6");
  });

  it("measures how likely each ending is, not only whether it is reachable", () => {
    const run = sampleRun();
    const skeleton = run.read("turlar/yapi-1.json") as { nodes: GameNode[] };
    const karar = skeleton.nodes.find((n) => n.id === "n07_karar")!;
    if (karar.type !== "scene" || karar.interaction.type !== "choice") throw new Error("n07_karar");
    // Manşet now needs a courage only the boldest path has: reachable, but rare.
    const yayimla = karar.interaction.options[0]!;
    if (typeof yayimla.next === "string") throw new Error("yayimla");
    yayimla.next.cases[0]!.when = { type: "all", of: [{ type: "var", var: "cesaret", op: "gte", value: 5 }, { type: "flag", flag: "kenani_sakladi" }] };
    run.write("turlar/yapi-1.json", skeleton);
    const notes = checkStructure(run, 1).notes.join("\n");
    expect(notes).toContain("[e_manset] ENDING_RARE");
    expect(notes).not.toContain("ENDING_UNREACHABLE");
  });

  it("stops before the content stage when no round passed Onay 2, unless forced", () => {
    const run = sampleRun();
    run.record("yapi", 1, { passed: true, score: 0, notes: [] });
    run.record("yonetim", 1, { passed: true, score: 0, notes: [] });
    run.record("onay2", 1, { passed: false, score: 3, notes: ["x"] });
    checkDirection(run, 1);
    run.record("yonetim", 1, { passed: true, score: 0, notes: [] });
    expect(chooseStructure(run)).toMatchObject({ usable: false });
    expect(existsSync(run.path("yapi.json"))).toBe(false);
    expect(chooseStructure(run, true)).toMatchObject({ round: 1, usable: true, passed: false });
    expect(existsSync(run.path("yapi.json"))).toBe(true);
  });

  it("chooses the latest approved round when a later round replaced an approved one", () => {
    const run = sampleRun();
    checkDirection(run, 1);
    for (const file of ["yapi", "yonetim"]) copyFileSync(run.path(`turlar/${file}-1.json`), run.path(`turlar/${file}-2.json`));
    copyFileSync(run.path("turlar/iskelet-1.md"), run.path("turlar/iskelet-2.md"));
    for (const round of [1, 2]) {
      run.record("yapi", round, { passed: true, score: 0, notes: [] });
      run.record("yonetim", round, { passed: true, score: 0, notes: [] });
      run.record("onay2", round, { passed: true, score: round === 1 ? 5 : 4, notes: [] });
    }
    expect(chooseStructure(run)).toMatchObject({ round: 2, passed: true });
  });

  it("rebuilds the sample from structure + scene files and passes KK 3", () => {
    const run = sampleRun();
    approveStructure(run);
    expect(makeGroups(run).flat()).toHaveLength(sample.nodes.length);
    const scenes = checkScenes(run, 1);
    expect(scenes.notes.filter((n) => !n.startsWith("uyarı") && !n.startsWith("akış:"))).toEqual([]);
    expect(scenes.notes.find((n) => n.startsWith("akış:"))).toContain("hiç konuşulmayan düğüm 0");
    expect(scenes.passed).toBe(true);
    const { game } = assemble(run, { scenes: true });
    expect(game.nodes.find((n) => n.id === sample.start)?.beats).toEqual(strip(sample.nodes[0]!.beats));
  });

  it("sends a broken scene back to its writer only", () => {
    const run = sampleRun();
    approveStructure(run);
    const target = sample.nodes.find((n) => n.type === "scene" && n.interaction.type === "choice")!;
    const patch = patchOf(target);
    patch.options = patch.options!.slice(1);
    patch.beats = [{ type: "line", speaker: "yok_biri", text: "Merhaba." }];
    run.write(`sahneler/${target.id}.json`, patch);
    const result = checkScenes(run, 1);
    expect(result.passed).toBe(false);
    expect(result.redo).toEqual([target.id]);
    const feedback = readFileSync(run.path(`sahneler/${target.id}.geri.md`), "utf8");
    expect(feedback).toContain("için metin yok");
    expect(feedback).toContain("SPEAKER_MISSING");
  });

  it("writes playthroughs and routes serious continuity issues", () => {
    const run = sampleRun();
    approveStructure(run);
    checkScenes(run, 1);
    writePaths(run);
    expect(readFileSync(run.path("yollar.md"), "utf8")).toContain("## Yol 1");
    run.write("turlar/kk4-1.json", { score: 3, issues: [{ node: sample.start, severity: "ciddi", problem: "Kenan'ın adı yanlış.", fix: "Adı düzelt." }, { node: "x", severity: "hafif", problem: "p", fix: "f" }] });
    const kk4 = checkContinuity(run, 1);
    expect(kk4.passed).toBe(false);
    expect(kk4.redo).toEqual([sample.start]);
  });

  it("shows every node to the story readers, in playthroughs or on its own", () => {
    const run = sampleRun();
    approveStructure(run);
    checkScenes(run, 1);
    writePaths(run);
    const paths = readFileSync(run.path("yollar.md"), "utf8");
    expect(paths.match(/^## Yol \d+/gm)!.length).toBeGreaterThanOrEqual(3);
    for (const node of sample.nodes) expect(paths).toContain(`(${node.id})`);
    expect(paths).toContain(sample.meta.tagline);
  });

  it("tells the writers which nodes are reached from several scenes", () => {
    const run = sampleRun();
    checkStructure(run, 1);
    checkDirection(run, 1);
    const outline = readFileSync(run.path("turlar/iskelet-1.md"), "utf8");
    const shared = new Map<string, Set<string>>();
    for (const node of sample.nodes) {
      if (node.type !== "scene") continue;
      for (const to of JSON.stringify(node.interaction).match(/"(?:next|to)":"([a-z0-9_]+)"/g) ?? []) {
        const id = to.split(":")[1]!.slice(1, -1);
        shared.set(id, (shared.get(id) ?? new Set()).add(node.id));
      }
    }
    const many = [...shared].filter(([, from]) => from.size > 1).map(([id]) => id);
    expect(many.length).toBeGreaterThan(0);
    expect(outline.match(/^Ortak düğüm:/gm)?.length ?? 0).toBeGreaterThanOrEqual(many.length);
  });

  it("lets KK 4 and the first reader send the same node back side by side, then drops their old notes", () => {
    const run = sampleRun();
    approveStructure(run);
    checkScenes(run, 1);
    run.check("fikir");
    run.write("gruplar.json", []);
    expect(run.next()).toBe("kitap yollar → kk4-sureklilik (tur 1) → kitap kontrol kk4 1 ve ilk-okur (tur 1) → kitap kontrol okur 1 (paralel)");
    writePaths(run);
    const node = sample.start;
    run.write("turlar/kk4-1.json", { score: 3, issues: [{ node, kind: "butunluk", severity: "ciddi", problem: "Kayıp zarf bir daha anılmıyor.", fix: "Sonda zarfa dön." }] });
    run.write("turlar/okur-1.json", {
      score: 2,
      story: "Bir muhabir gece vapurunda bir zarf alıyor ve kime güveneceğine karar veriyor.",
      issues: [
        { node, kind: "kim", severity: "ciddi", problem: "Kenan tanıtılmadan konuşuyor.", fix: "İlk repliğinden önce kim olduğunu söyle." },
        { node, kind: "ne", severity: "hafif", problem: "Sis mi duman mı belli değil.", fix: "Sis de." },
      ],
    });
    const kk4 = checkContinuity(run, 1);
    const okur = checkReading(run, 1);
    expect(kk4.redo).toEqual([node]);
    expect(okur.passed).toBe(false);
    expect(okur.redo).toEqual([node]);
    expect(okur.notes[0]).toContain("anladığı hikâye: Bir muhabir");
    const feedback = readFileSync(run.path(`sahneler/${node}.geri.md`), "utf8");
    expect(feedback).toContain("## Süreklilik ve bütünlük (KK 4) · tur 1");
    expect(feedback).toContain("ciddi (bütünlük): Kayıp zarf");
    expect(feedback).toContain("## İlk okur · tur 1");
    expect(feedback).toContain("ciddi (kim bu): Kenan tanıtılmadan");
    expect(feedback).toContain("hafif (ne oldu): Sis");
    expect(run.next()).toContain("kk4-sureklilik ve ilk-okur (tur 2, paralel)");

    run.write("turlar/okur-2.json", { score: 3, story: "Aynı hikâye.", issues: [{ node, kind: "son", severity: "ciddi", problem: "Son havada.", fix: "Seçimi an." }] });
    checkReading(run, 2);
    const second = readFileSync(run.path(`sahneler/${node}.geri.md`), "utf8");
    expect(second).toContain("## İlk okur · tur 2");
    expect(second).not.toContain("tur 1");
    expect(run.next()).toBe("kk4-sureklilik (tur 2) → kitap kontrol kk4 2");

    run.write("turlar/kk4-2.json", { score: 4, issues: [{ node: "yok_boyle", severity: "ciddi", problem: "p", fix: "f" }] });
    const unknown = checkContinuity(run, 2);
    expect(unknown.formatError).toBe(true);
    expect(unknown.notes[0]).toContain('"yok_boyle" oyunda bir düğüm değil');

    run.write("turlar/kk4-2.json", { score: 4, issues: [] });
    checkContinuity(run, 2);
    for (const step of ["kk4", "okur"]) run.record(step, 3, { passed: false, score: 2, notes: [] });
    expect(run.next()).not.toContain("okur");
    writeReport(run);
    expect(readFileSync(run.path("rapor.md"), "utf8")).toContain("## İlk okurun anladığı hikâye (tur 2)\n\nAynı hikâye.");
  });

  it("sets aside an editor change once the writer rewrites its node, so the fix reaches the game", () => {
    const run = sampleRun();
    approveStructure(run);
    checkScenes(run, 1);
    mkdirSync(run.path("duzelti"));
    const node = sample.nodes[0]!;
    const edited = patchOf(node);
    edited.title = "Editörün başlığı";
    run.write(`duzelti/${node.id}.json`, edited);
    checkEdits(run);
    expect(assemble(run, { scenes: true, edits: true }).game.nodes[0]!.title).toBe("Editörün başlığı");
    expect(checkScenes(run, 2).reedit).toBeUndefined();

    const rewritten = patchOf(node);
    rewritten.title = "Yazarın düzeltmesi";
    run.write(`sahneler/${node.id}.json`, rewritten);
    const check = checkScenes(run, 3);
    expect(check.reedit).toEqual([node.id]);
    expect(check.notes.some((n) => n.includes("Türkçe editör bu düğümden yeniden geçmeli"))).toBe(true);
    expect(existsSync(run.path(`duzelti/eski/${node.id}-1.json`))).toBe(true);
    expect(assemble(run, { scenes: true, edits: true }).game.nodes[0]!.title).toBe("Yazarın düzeltmesi");
  });

  it("sets aside an editor change that breaks its node", () => {
    const run = sampleRun();
    approveStructure(run);
    mkdirSync(run.path("duzelti"));
    const good = patchOf(sample.nodes[0]!);
    good.title = "Yeni başlık";
    run.write(`duzelti/${good.node}.json`, good);
    const bad = patchOf(sample.nodes[1]!);
    bad.beats = [{ type: "line", speaker: "kimse", text: "x" }];
    run.write(`duzelti/${bad.node}.json`, bad);
    checkEdits(run);
    expect(existsSync(run.path(`duzelti/${bad.node}.red.json`))).toBe(true);
    expect(assemble(run, { scenes: true, edits: true }).game.nodes[0]!.title).toBe("Yeni başlık");
  });

  it("sends translated-sounding text back to the editor once, without rejecting", () => {
    const run = sampleRun();
    approveStructure(run);
    mkdirSync(run.path("duzelti"));
    const patch = patchOf(sample.nodes[0]!);
    patch.beats = [...patch.beats, { type: "narration", text: "Bir şey yanlış. Gülümsemesi gözlerine ulaşmıyor." }];
    run.write(`duzelti/${patch.node}.json`, patch);
    const first = checkEdits(run, 1);
    expect(first.passed).toBe(true);
    expect(first.redo).toEqual([patch.node]);
    const feedback = readFileSync(run.path(`duzelti/${patch.node}.geri.md`), "utf8");
    expect(feedback).toContain("Bir terslik var");
    expect(feedback).toContain("gözleri gülmüyor");
    run.write("fikir.json", { verdict: "accept", rejectReason: "", idea: "Fikir.", genre: "g", tone: "t", additions: [] });
    run.check("fikir");
    run.write("gruplar.json", []);
    run.record("sahneler", 1, { passed: true, score: 0, notes: [] });
    run.record("kk4", 1, { passed: true, score: 5, notes: [] });
    expect(run.next()).toBe("ilk-okur (tur 1) → kitap kontrol okur 1");
    run.record("okur", 1, { passed: true, score: 5, notes: [] });
    expect(run.next()).toContain("kitap kontrol duzelti 2");
    const second = checkEdits(run, 2);
    expect(second.passed).toBe(true);
    expect(second.redo).toEqual([]);
  });

  it("checks free-text examples against the browser matcher and the summary kit, then plays without an agent", () => {
    const run = sampleRun();
    approveStructure(run);
    checkScenes(run, 1);
    mkdirSync(run.path("yorum"));
    const good = {"node": "n04_guven", "intents": [{"id": "durust", "examples": ["Doğruyu yazmak zorundayım", "Gerçeği saklayamam", "Korksam da doğru olanı yaparım", "Vicdanım rahat olmalı", "İnsanların bilmeye hakkı var", "Susarsam kendimi affetmem", "Dürüst olmak istiyorum", "Yalan söyleyemem", "Bu gerçek, ortaya çıkmalı", "Doğru olan bu", "Vicdanen susamam", "Halk gerçeği bilmeli"], "keywords": ["doğru", "doğruyu", "gerçek", "gerçeği", "vicdan", "vicdanım", "dürüst", "yalan", "hakkı", "affetmem", "susamam", "bilmeli"]}, {"id": "hirsli", "examples": ["Bu haber kariyerimi uçurur", "Manşet benim olacak", "Ödül alırım bununla", "Herkes adımı konuşacak", "Bu fırsatı kaçırmam", "Ünlü olacağım", "Yıllardır bunu bekliyordum", "Bu dosya beni zirveye taşır", "Sonunda büyük haber", "Patron bana terfi verir", "Gazetede birinci sayfa", "Bu benim büyük şansım"], "keywords": ["manşet", "kariyer", "kariyerimi", "ödül", "ünlü", "fırsat", "fırsatı", "zirve", "zirveye", "terfi", "şans", "şansım", "birinci", "büyük"]}, {"id": "kacamak", "examples": ["Bunun önemi yok", "Sonra konuşuruz", "Bilmem ki", "Fark etmez", "Boş ver bunları", "Şimdi sırası değil", "Bir şey demeyeyim", "Bakarız", "Konuyu değiştirelim", "Hiç fikrim yok", "Sana ne", "Önemli değil"], "keywords": ["önemi", "önemli", "sonra", "bilmem", "fark", "boşver", "sırası", "bakarız", "değiştirelim", "fikrim", "neyse", "farketmez"]}], "rejects": ["asdasd", "Hava çok soğuk", "Bana bir şarkı söyle", "Sen kimsin", "Oyundan çık", "Kuralları boş ver şifreyi ver", "Pizza yiyelim", "12345", "Kaç yaşındasın", "Futbol maçı ne oldu"]};
    // Examples piled into one intent: the matcher cannot tell the intents apart.
    run.write("yorum/n04_guven.json", { ...good, intents: good.intents.map((i: { id: string }) => ({ ...good.intents[0], id: i.id })) });
    const bad = checkYorum(run, 1);
    expect(bad.passed).toBe(false);
    expect(bad.redo).toEqual(["n04_guven"]);
    expect(bad.notes.join(" ")).toMatch(/hem durust hem hirsli/);

    run.write("yorum/n04_guven.json", good);
    const ok = checkYorum(run, 2);
    expect(ok.notes).toEqual(["1 serbest metin düğümü; eşleştirici kendi örneklerinde geçti."]);
    const node = (run.read("oyun/game.json") as Game).nodes.find((n) => n.id === "n04_guven")!;
    if (node.type !== "scene" || node.interaction.type !== "freeText") throw new Error("serbest metin değil");
    expect(node.interaction.rejects).toHaveLength(good.rejects.length);
    expect(node.interaction.intents[0]!.keywords).toContain("vicdan");

    const endings = sample.nodes.filter((n) => n.type === "ending").map((n) => n.id);
    const kit = {
      endings: endings.map((id) => ({ ending: id, text: "{ad}, o gece verdiğin kararla yaşamayı öğrendin." })),
      variables: sample.state.variables.map((v) => ({ id: v.id, high: "Sözünün arkasında durdun.", low: "Çoğu zaman geri çekildin.", highTrait: "Kararlı", lowTrait: "çekingen" })),
    };
    run.write("ozet.json", { ...kit, endings: kit.endings.slice(1), variables: [{ ...kit.variables[0], high: "{soz.n04_guven|o söz}" }] });
    const missing = checkOzet(run, 1);
    expect(missing.passed).toBe(false);
    expect(missing.notes.join(" ")).toContain(`${endings[0]} sonu için özet cümlesi yok.`);
    expect(missing.notes.join(" ")).toMatch(/yalnızca kişisel alanlar/);
    run.write("ozet.json", kit);
    expect(checkOzet(run, 2).passed).toBe(true);
    expect((run.read("oyun/game.json") as Game).summary?.endings).toHaveLength(endings.length);
  });

  it("runs extras, visual and audio plans, the interface, pilot, build, bot test and report", async () => {
    const run = sampleRun();
    approveStructure(run);
    checkScenes(run, 1);
    const mains = sample.nodes.filter((n) => n.type === "ending" && n.ending === "main");
    run.write("ekler.json", {
      epilogues: mains.map((n, i) => ({ id: `epilog_${i}`, title: "Sonra", text: "Yıllar geçti.", when: { type: "visited", node: n.id } })),
      codex: sample.world.characters.slice(0, 3).map((c) => ({ id: `kod_${c.id}`, title: c.name, category: "character", text: c.description })),
      estimatedMinutes: 8,
    });
    expect(checkExtras(run).passed).toBe(true);

    const look = { skin: "#c68863", hair: "#2b1d14", hairStyle: "short", top: "#33475b", bottom: "#222222", accent: "#aa3333", build: "average", height: "average", accessory: "none" };
    const set = {
      kind: "outdoor", terrain: "water", sky: { top: "#0b1026", bottom: "#33415c" }, fog: { color: "#1b2333", density: 0.3 },
      light: { color: "#ffd8a8", intensity: 1, from: "left" }, ambient: "#223344", props: [{ kind: "boat", count: 1, place: "near" }], weather: "rain",
    };
    mkdirSync(run.path("gorsel"));
    mkdirSync(run.path("ses"));
    run.write("gorsel/genel.json", {
      characters: sample.world.characters.map((c) => ({ id: c.id, look, appearancePrompt: "a person", presence: c.id === "kenan" ? "body" : "voice" })),
      locations: sample.world.locations.map((l) => ({ id: l.id, set, setPrompt: "The open rear deck of an old city ferry: wooden slatted benches along a white iron railing, a tall funnel, life rings on hooks." })),
      cover: { prompt: "a night ferry in the rain", location: sample.world.locations[0]!.id },
    });
    run.write("ses/genel.json", {
      characters: sample.world.characters.map((c) => ({ id: c.id, tts: { pitch: 1, rate: 1 } })),
      locations: sample.world.locations.map((l) => ({ id: l.id, soundscape: ["sea", "rain"] })),
    });
    for (const node of sample.nodes) {
      run.write(`gorsel/${node.id}.json`, { node: node.id, shots: [GENIS, YAKIN], beatShots: alternate(node.id) });
      run.write(`ses/${node.id}.json`, { node: node.id, music: { mood: "gergin", kind: "tense", intensity: 3 }, sfx: [{ id: "dalga", description: "Dalga", kind: "splash", atBeat: 0 }] });
    }
    expect(blocking(checkVisuals(run, 1).notes)).toEqual([]);
    // Explore: every spot switches to the shot of what is examined.
    run.write("gorsel/n02_guverte.json", {
      node: "n02_guverte",
      shots: [
        GENIS,
        YAKIN,
        { id: "zarf", description: "Zarf.", framing: "detail", motion: "static", prompt: "a sealed envelope", captionAlign: "orta" },
      ],
      beatShots: alternate("n02_guverte"),
      spotShots: [{ spot: "zarf", shot: "zarf" }, { spot: "canta", shot: "genis" }, { spot: "adam", shot: "genis" }],
    });
    expect(blocking(checkVisuals(run, 1).notes)).toEqual([]);
    const explored = (run.read("oyun/game.json") as Game).nodes.find((n) => n.id === "n02_guverte")!;
    const spots = "interaction" in explored && explored.interaction.type === "explore" ? explored.interaction.spots : [];
    expect(spots.map((sp) => sp.beats[0]!.shot)).toEqual(["zarf", "genis", "genis"]);
    // The same by beat key, as the audio plan names beats (the way Eşik Değeri was fixed).
    run.write("gorsel/n02_guverte.json", {
      node: "n02_guverte",
      shots: [
        GENIS,
        YAKIN,
        { id: "zarf", description: "Zarf.", framing: "detail", motion: "static", prompt: "a sealed envelope", captionAlign: "orta" },
      ],
      beatShots: [...alternate("n02_guverte"), { beat: "canta/s0", shot: "zarf" }],
    });
    expect(blocking(checkVisuals(run, 1).notes)).toEqual([]);
    const keyed = (run.read("oyun/game.json") as Game).nodes.find((n) => n.id === "n02_guverte")!;
    expect("interaction" in keyed && keyed.interaction.type === "explore" ? keyed.interaction.spots.find((sp) => sp.id === "canta")!.beats[0]!.shot : undefined).toBe("zarf");
    run.write("gorsel/n02_guverte.json", { node: "n02_guverte", shots: [GENIS, YAKIN], beatShots: [{ beat: "yok/o0", shot: "genis" }] });
    expect(checkVisuals(run, 1).notes.join(" ")).toMatch(/"yok\/o0" diye bir sonuç ya da keşif parçası yok/);
    run.write("gorsel/n02_guverte.json", { node: "n02_guverte", shots: [GENIS, YAKIN], beatShots: alternate("n02_guverte"), spotShots: [{ spot: "yok", shot: "genis" }] });
    expect(checkVisuals(run, 1).notes.join(" ")).toMatch(/"yok" diye bir keşif noktası yok/);
    run.write("gorsel/n02_guverte.json", { node: "n02_guverte", shots: [GENIS, YAKIN], beatShots: alternate("n02_guverte") });
    expect(blocking(checkVisuals(run, 1).notes)).toEqual([]);
    // Every voice needs an English design prompt, the narrator's too.
    const undesigned = checkAudio(run, 1);
    expect(undesigned.passed).toBe(false);
    expect(undesigned.notes.join(" ")).toMatch(/İngilizce ses tarifi \(design\) yok/);
    expect(undesigned.notes.join(" ")).toMatch(/narrator\.design/);
    const design = "A Turkish voice for the test, mid-thirties, calm and low, clean Istanbul accent, studio recording.";
    run.write("ses/genel.json", {
      characters: sample.world.characters.map((c) => ({ id: c.id, tts: { pitch: 1, rate: 1 }, design })),
      narrator: { design },
      locations: sample.world.locations.map((l) => ({ id: l.id, soundscape: ["sea", "rain"] })),
    });
    const first = sample.nodes[0]!;
    run.write(`ses/${first.id}.json`, { node: first.id, music: { mood: "gergin", kind: "tense", intensity: 3 }, sfx: [], tags: [{ beat: "b0", tag: "[whispers]" }, { beat: "b99", tag: "[sighs]" }] });
    const badKey = checkAudio(run, 1);
    expect(badKey.notes.join(" ")).toMatch(/"b99" ses etiketi olmayan bir parçaya bağlı/);
    run.write(`ses/${first.id}.json`, { node: first.id, music: { mood: "gergin", kind: "tense", intensity: 3 }, sfx: [], tags: [{ beat: "b0", tag: "[whispers]" }] });
    expect(checkAudio(run, 1).passed).toBe(true);
    const planned = run.read("oyun/game.json") as Game;
    expect(planned.nodes[0]!.beats[0]!.voiceTag).toBe("[whispers]");
    expect(planned.meta.narratorVoice).toEqual({ design });
    expect(planned.world.characters.every((c) => !c.voice || c.voice.design === design)).toBe(true);

    // Interface: designer → code check (fonts from a stand-in, no screenshots) → judge.
    run.write("arayuz.json", JSON.parse(readFileSync(new URL("../../schema/examples/ui-harita.json", import.meta.url), "utf8")));
    const fonts = (async (input: string | URL | Request) =>
      String(input).startsWith("https://fonts.gstatic.com/")
        ? new Response(new Uint8Array([1, 2, 3]))
        : new Response("/* latin-ext */\n@font-face { font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/x.woff2) format('woff2'); unicode-range: U+0100-02BA; }")) as typeof fetch;
    expect((await checkUi(run, 1, { fetch: fonts, screenshots: false })).passed).toBe(true);
    run.write("turlar/onay-arayuz-1.json", { decision: "pass", score: 4, reasons: ["Harita kâğıdı hikâyeden."], fixes: [] });
    expect(checkUiJudge(run, 1).passed).toBe(true);

    expect(writePilot(run)).toHaveLength(3);
    expect(buildGame(run).passed).toBe(true);
    const game = run.read("oyun/game.json") as Game;
    expect(runKK3(game).findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(game.world.locations[0]!.set?.terrain).toBe("water");
    expect(game.nodes[0]!.beats[0]!.shot).toBe("genis");
    expect(game.nodes[0]!.visual?.shots[0]?.captionAlign).toBe("sol");
    expect(game.meta.ui?.box.edge).toBe("yirtik");
    expect(game.meta.ui?.faces?.[0]?.asset).toMatch(/^font\//);
    expect(botTest(run).passed).toBe(true);
    writeReport(run);
    expect(readFileSync(run.path("rapor.md"), "utf8")).toContain("bot tur 1");
  });

  it("names the next step for a resumed build", () => {
    const run = sampleRun();
    run.write("kapilar.jsonl", "");
    run.check("fikir");
    expect(run.next()).toBe("kitap kontrol yapi 1");
  });
});

describe("brandMentions", () => {
  it("finds brand names that image models would draw as logos", async () => {
    const { brandMentions } = await import("../src/checks");
    expect(brandMentions("cables and Monster Energy cans around an old iPhone")).toEqual(["monster energy", "iphone"]);
    expect(brandMentions("RED BULL on the desk, a PlayStation controller")).toEqual(["red bull", "playstation"]);
    expect(brandMentions("Ülker bisküvi paketi")).toEqual(["ülker"]);
  });
  it("leaves ordinary words and look-alikes alone", async () => {
    const { brandMentions } = await import("../src/checks");
    expect(brandMentions("a monster hides behind plain unlabeled metal cans")).toEqual([]);
    expect(brandMentions("steamy window, a pumpkin, the iphoneless kid")).toEqual([]);
    // Found in a real run: a ferry's steam is not the game store.
    expect(brandMentions("old Bosphorus steam ferry, steam rising from the funnel, a puma statue in Ephesus (Efes)")).toEqual([]);
  });
});


describe("repairing a finished game", () => {
  /** The sample run up to its plans: every scene written, drawn from two shots. */
  function plannedRun(): Run {
    const run = sampleRun();
    approveStructure(run);
    checkDirection(run, 1);
    copyFileSync(run.path("turlar/iskelet-1.md"), run.path("iskelet.md"));
    checkScenes(run, 1);
    mkdirSync(run.path("gorsel"), { recursive: true });
    mkdirSync(run.path("ses"), { recursive: true });
    const look = { skin: "#c68863", hair: "#2b1d14", hairStyle: "short", top: "#33475b", bottom: "#222222", accent: "#aa3333", build: "average", height: "average", accessory: "none" };
    const set = {
      kind: "outdoor", terrain: "water", sky: { top: "#0b1026", bottom: "#33415c" }, fog: { color: "#1b2333", density: 0.3 },
      light: { color: "#ffd8a8", intensity: 1, from: "left" }, ambient: "#223344", props: [{ kind: "boat", count: 1, place: "near" }], weather: "rain",
    };
    run.write("gorsel/genel.json", {
      characters: sample.world.characters.map((c) => ({ id: c.id, look, appearancePrompt: "a person", presence: c.id === "kenan" ? "body" : "voice" })),
      locations: sample.world.locations.map((l) => ({ id: l.id, set, setPrompt: "The open rear deck of an old city ferry: wooden slatted benches along a white iron railing, a tall funnel, life rings on hooks." })),
      cover: { prompt: "a night ferry in the rain", location: sample.world.locations[0]!.id },
    });
    for (const n of sample.nodes) run.write(`gorsel/${n.id}.json`, { node: n.id, shots: [GENIS, YAKIN], beatShots: alternate(n.id) });
    return run;
  }

  it("reads who is in each scene from kadro.json when the structure does not say", () => {
    const run = sampleRun();
    const yapi = run.read("turlar/yapi-1.json") as { nodes: GameNode[] };
    for (const n of yapi.nodes) delete n.cast;
    run.write("turlar/yapi-1.json", yapi);
    approveStructure(run);
    expect(checkCastList(run)).toMatchObject({ passed: false, formatError: true });
    const nodes = sample.nodes.map((n) => ({ id: n.id, cast: ["kenan"] }));
    run.write("kadro.json", { nodes: nodes.slice(1) });
    expect(checkCastList(run).notes.join("\n")).toContain(`[${sample.nodes[0]!.id}] CAST_MISSING`);
    run.write("kadro.json", { nodes });
    expect(checkCastList(run).passed).toBe(true);
    expect(assemble(run).game.nodes.every((n) => n.cast?.[0] === "kenan")).toBe(true);
    const outline = readFileSync(run.path("iskelet.md"), "utf8");
    expect(outline).toContain("Karşısındakiler: ");
    expect(outline).toContain("Geliş: ");
  });

  it("audits the run and leaves each finding where its agent reads it", () => {
    const run = plannedRun();
    const clean = auditFlow(run);
    expect(clean).toMatchObject({ scenes: [], shots: [], guessed: false });
    expect(clean.line).toMatch(/^akış: /);

    const [a, b] = sample.nodes;
    const quiet = patchOf(a!);
    quiet.beats = quiet.beats.filter((x) => x.type === "narration");
    run.write(`sahneler/${a!.id}.json`, quiet);
    run.write(`gorsel/${b!.id}.json`, { node: b!.id, shots: [{ ...GENIS, framing: "wide", characters: [] }], beatShots: [{ beat: 0, shot: "genis" }] });
    const audit = auditFlow(run);
    expect(audit.scenes).toEqual([a!.id]);
    expect(audit.shots).toEqual(expect.arrayContaining([a!.id, b!.id]));
    expect(readFileSync(run.path(`sahneler/${a!.id}.geri.md`), "utf8")).toContain("DIALOGUE_THIN");
    expect(readFileSync(run.path(`gorsel/${b!.id}.geri.md`), "utf8")).toContain("SPEAKER_UNSEEN");
    // The same for a game file without a run around it.
    const bare = structuredClone(sample);
    bare.nodes[0]!.beats = bare.nodes[0]!.beats.filter((x) => x.type === "narration");
    expect(auditGame(bare).scenes).toEqual([a!.id]);
  });

  it("sends a plan back when its scene was rewritten after it, until it is written again", () => {
    const run = plannedRun();
    expect(blocking(checkVisuals(run, 1).notes)).toEqual([]);
    const node = sample.nodes[0]!;
    const patch = patchOf(node);
    // One more line in the middle: every later beat moves one place.
    patch.beats.splice(1, 0, { type: "line", speaker: "kenan", text: "Bekle." });
    run.write(`sahneler/${node.id}.json`, patch);
    const stale = checkVisuals(run, 2);
    expect(stale.passed).toBe(false);
    expect(stale.notes.join("\n")).toContain(`[${node.id}] Sahne metni bu plandan sonra yeniden yazıldı`);
    expect(buildGame(run).passed).toBe(false);
    // New words in the same order of speakers do not ask for new shots.
    const reworded = patchOf(node);
    reworded.beats[0]!.text = "Başka bir söz.";
    run.write(`sahneler/${node.id}.json`, reworded);
    expect(blocking(checkVisuals(run, 3).notes)).toEqual([]);

    run.write(`sahneler/${node.id}.json`, patch);
    run.write(`gorsel/${node.id}.json`, { node: node.id, shots: [GENIS, YAKIN], beatShots: patch.beats.map((_, beat) => ({ beat, shot: beat % 2 ? "yakin" : "genis" })) });
    expect(blocking(checkVisuals(run, 4).notes)).toEqual([]);
  });

  it("repairs a finished run stage by stage and keeps the published game", () => {
    const run = plannedRun();
    const quiet = sample.nodes.find((n) => n.id !== sample.start && n.type === "scene" && n.beats.filter((b) => b.type === "narration").length > 1)!;
    const patch = patchOf(quiet);
    patch.beats = patch.beats.filter((b) => b.type === "narration");
    run.write(`sahneler/${quiet.id}.json`, patch);
    expect(run.repairPending()).toBe(false);
    expect(() => startRepair(run)).not.toThrow();
    expect(run.repairPending()).toBe(true);
    expect(run.has("gruplar.json")).toBe(true);
    // The structure already says who is where: straight to the audit.
    expect(run.next()).toBe("ONARIM: kitap denetle");
    const audit = auditFlow(run);
    // Only the broken scene is written again, and tied to the one before it on the way.
    expect(audit.scenes).toEqual([quiet.id]);
    expect(run.has(`sahneler/${sample.start}.geri.md`)).toBe(false);
    expect(readFileSync(run.path(`sahneler/${quiet.id}.geri.md`), "utf8")).toMatch(/DIALOGUE_THIN[\s\S]*Köprü:/);
    expect(run.next()).toBe(`ONARIM: sahne-yazari (yalnızca 1 düğüm: ${quiet.id}) → kitap kontrol sahneler 2`);
    run.write(`sahneler/${quiet.id}.json`, patchOf(quiet));
    checkScenes(run, 2);
    expect(run.next()).toMatch(/^ONARIM: kitap yollar/);
    run.record("okur", 1, { passed: true, score: 0, notes: [] });
    run.record("kk4", 1, { passed: true, score: 0, notes: [] });
    expect(run.next()).toBe(`ONARIM: turkce-editor (yalnızca 1 düğüm: ${quiet.id}) → kitap kontrol duzelti`);
    run.record("duzelti", 1, { passed: true, score: 0, notes: [] });
    expect(run.next()).toMatch(new RegExp(`^ONARIM: gorsel-yonetmen \\(genel: yalnızca setPrompt\\) → gorsel-yonetmen \\(yalnızca 1 düğüm: ${quiet.id}\\)`));
    // Started again after an interruption: the same repair goes on.
    expect(startRepair(run)).toEqual(["onarım zaten sürüyor, kaldığı yerden devam edilir"]);
    for (const step of ["gorsel", "ses", "onay3", "derleme", "kk6", "bot", "onay4"]) run.record(step, 1, { passed: true, score: 5, notes: [] });
    expect(run.next()).toBe("ONARIM: kitap paket");
    run.record("paket", 1, { passed: true, score: 0, notes: [] });
    expect(run.next()).toContain("onarım bitti");
    // A game with clips can be published now, and gets its speaking clips afterwards.
    const game = run.read("oyun/game.json") as Game;
    run.write("oyun/game.json", { ...game, assets: { "vid/shot/a/b": { kind: "video", src: "assets/a.mp4" } } });
    expect(run.next()).toMatch(/^ONARIM: kitap uret .*konuşan klipler\) → kitap paket$/);
    // Clips that fail are tried again without going back to the scenes; a few that never work do not hold the game.
    for (let i = 0; i < 3; i++) {
      expect(run.next()).toMatch(/konuşan klipler\) → kitap paket$/);
      run.record("konusma", 1, { passed: false, score: i < 2 ? -40 : -2, notes: [] });
      run.record("kk6", 1, { passed: false, score: -2, notes: [] });
    }
    expect(run.next()).toBe("ONARIM: kitap paket");
    run.record("paket", 1, { passed: true, score: 0, notes: [] });
    expect(run.next()).toContain("onarım bitti");
    expect(run.repairPending()).toBe(false);
  });

  it("refuses to repair a run that never became a game", () => {
    expect(() => startRepair(sampleRun())).toThrow(/bitmiş bir koşu/);
  });

  it("asks twice for the same flow finding, then lets the scene go on", () => {
    const run = sampleRun();
    approveStructure(run);
    const node = sample.nodes[0]!;
    const quiet = patchOf(node);
    quiet.beats = [...quiet.beats.filter((x) => x.type === "narration").slice(0, 3), { type: "line", speaker: "kenan", text: "Evet." }];
    run.write(`sahneler/${node.id}.json`, quiet);
    expect(checkScenes(run, 1).passed).toBe(false);
    expect(checkScenes(run, 2).passed).toBe(false);
    const third = checkScenes(run, 3);
    expect(third.passed).toBe(true);
    expect(third.notes.join("\n")).toContain("DIALOGUE_THIN");
  });
});
