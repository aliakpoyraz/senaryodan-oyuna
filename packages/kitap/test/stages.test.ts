import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Beat, Game, GameNode } from "@oyun/schema";
import { runKK3 } from "@oyun/gates";
import {
  assemble,
  botTest,
  buildGame,
  checkAudio,
  checkContinuity,
  checkDirection,
  checkEdits,
  checkExtras,
  checkScenes,
  checkStructure,
  checkVisuals,
  makeGroups,
  Run,
  writePaths,
  writePilot,
  writeReport,
} from "../src";
import type { ScenePatch, World } from "../src";

const sample = JSON.parse(readFileSync(new URL("../../../games/son-sefer/game.json", import.meta.url), "utf8")) as Game;

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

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
    endings: mains.map((n) => ({ id: n.id, title: n.title, condition: "koşul", uses: [sample.state.variables[0]!.id] })),
  };
  run.write("dunya.json", world);
  run.write("tretman.json", {
    title: sample.meta.title, tagline: sample.meta.tagline, theme: "t", conflict: "c",
    acts: [1, 2, 3].map((act) => ({ act, summary: "s", dilemma: "d" })),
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
  it("passes the structure gates except the size targets of a full game", () => {
    const run = sampleRun();
    const result = checkStructure(run, 1);
    const blocking = result.notes.filter((n) => !n.startsWith("uyarı"));
    expect(blocking.length).toBeGreaterThan(0);
    expect(blocking.filter((n) => !n.includes("TARGET_"))).toEqual([]);
    expect(checkDirection(run, 1).notes).toEqual(["iskelet özeti: turlar/iskelet-1.md"]);
    expect(existsSync(run.path("turlar/iskelet-1.md"))).toBe(true);
  });

  it("rebuilds the sample from structure + scene files and passes KK 3", () => {
    const run = sampleRun();
    approveStructure(run);
    expect(makeGroups(run).flat()).toHaveLength(sample.nodes.length);
    const scenes = checkScenes(run, 1);
    expect(scenes.notes.filter((n) => !n.startsWith("uyarı"))).toEqual([]);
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

  it("runs extras, visual and audio plans, pilot, build, bot test and report", () => {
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
      characters: sample.world.characters.map((c) => ({ id: c.id, look, appearancePrompt: "a person", presence: "body" })),
      locations: sample.world.locations.map((l) => ({ id: l.id, set })),
      cover: { prompt: "a night ferry in the rain", location: sample.world.locations[0]!.id },
    });
    run.write("ses/genel.json", {
      characters: sample.world.characters.map((c) => ({ id: c.id, tts: { pitch: 1, rate: 1 } })),
      locations: sample.world.locations.map((l) => ({ id: l.id, soundscape: ["sea", "rain"] })),
    });
    for (const node of sample.nodes) {
      run.write(`gorsel/${node.id}.json`, { node: node.id, shots: [{ id: "genis", description: "Güverte.", framing: "wide", motion: "subtle", prompt: "deck" }], beatShots: [{ beat: 0, shot: "genis" }] });
      run.write(`ses/${node.id}.json`, { node: node.id, music: { mood: "gergin", kind: "tense", intensity: 3 }, sfx: [{ id: "dalga", description: "Dalga", kind: "splash", atBeat: 0 }] });
    }
    expect(checkVisuals(run, 1).notes).toEqual([]);
    expect(checkAudio(run, 1).passed).toBe(true);
    expect(writePilot(run)).toHaveLength(3);
    expect(buildGame(run).passed).toBe(true);
    const game = run.read("oyun/game.json") as Game;
    expect(runKK3(game).findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(game.world.locations[0]!.set?.terrain).toBe("water");
    expect(game.nodes[0]!.beats[0]!.shot).toBe("genis");
    expect(botTest(run, 200).passed).toBe(true);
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
