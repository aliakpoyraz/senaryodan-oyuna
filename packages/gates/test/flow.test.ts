import { describe, expect, it } from "vitest";
import type { Beat, Game, GameNode, Shot } from "@oyun/schema";
import { checkCast, checkDialogue, checkPictures, flowStats } from "../src";

const tell = (text = "Kapının önünde duruyorsun.", shot?: string): Beat => ({ type: "narration", text, ...(shot ? { shot } : {}) });
const say = (speaker: string, text = "Bunu kimseye söyleme.", shot?: string): Beat => ({ type: "line", speaker, text, ...(shot ? { shot } : {}) });
const WIDE: Shot = { id: "genis", description: "Fırın", framing: "wide", prompt: "an empty old bakery with white tiles" };
const KENAN: Shot = { id: "kenan", description: "Kenan", framing: "close", characters: ["kenan"], prompt: "an old man near the oven" };
const DEFNE: Shot = { id: "defne", description: "Defne", framing: "close", characters: ["defne"], prompt: "a young woman by the door" };

function node(id: string, beats: Beat[], more: Partial<GameNode> & Record<string, unknown> = {}): GameNode {
  return { type: "scene", id, title: id, act: 1, location: "firin", tension: 2, beats, cast: ["kenan"], interaction: { type: "continue", next: "son" }, ...more } as GameNode;
}

function game(...nodes: GameNode[]): Game {
  const person = (id: string, name: string) => ({ id, name, role: "r", description: "d", appearance: "a", speechStyle: "s" });
  return {
    schemaVersion: 1,
    meta: { id: "g", title: "G", tagline: "t", genre: "g", tone: "t", language: "tr" },
    world: { characters: [person("defne", "Defne"), person("kenan", "Kenan")], locations: [{ id: "firin", name: "Fırın", description: "d" }, { id: "sokak", name: "Sokak", description: "d" }] },
    state: { variables: [], flags: [] },
    start: nodes[0]!.id,
    nodes,
  } as Game;
}

const player = "defne";
const codes = (findings: { code: string }[]) => findings.map((f) => f.code);
const talk = [tell(), say("kenan"), say("defne", "Neden?"), tell(), say("kenan", "Çünkü dinliyorlar.")];

describe("checkCast", () => {
  it("asks who is in every scene and limits scenes without anybody", () => {
    const people = [1, 2, 3].map((i) => node(`s${i}`, []));
    expect(checkCast(game(...people, node("tek", [], { cast: [] })), { player })).toEqual([]);
    expect(codes(checkCast(game(...people, node("a", [], { cast: ["defne"] }), node("b", [], { cast: [] })), { player }))).toEqual(["SOLO_SCENES"]);
    expect(codes(checkCast(game(node("a", [], { cast: undefined }), node("b", [], { cast: ["biri"] })), { player }))).toEqual(["CAST_MISSING", "CAST_UNKNOWN"]);
  });
});

describe("checkDialogue", () => {
  it("passes a conversation and a scene alone", () => {
    expect(checkDialogue(game(node("a", talk), node("b", [tell(), tell(), tell()], { cast: [] })), { player })).toEqual([]);
  });

  it("finds scenes that tell what people say, long stretches of narration and one-sided talk", () => {
    expect(codes(checkDialogue(game(node("a", [tell(), tell(), say("kenan"), tell()])), { player }))).toEqual(["DIALOGUE_THIN"]);
    const run = [say("kenan"), say("defne"), say("kenan"), say("defne"), ...Array.from({ length: 5 }, () => tell()), say("kenan")];
    expect(codes(checkDialogue(game(node("a", run)), { player }))).toEqual(["NARRATION_RUN"]);
    const [alone] = checkDialogue(game(node("a", [say("kenan"), say("kenan"), say("kenan")])), { player });
    expect(alone).toMatchObject({ code: "DIALOGUE_ONESIDED", severity: "warn" });
  });

  it("guesses who is there in games without a cast", () => {
    const old = node("a", [tell(), tell()], { cast: undefined, summary: "Kenan zarfı geri ister." });
    expect(codes(checkDialogue(game(old), { player }))).toEqual(["DIALOGUE_THIN"]);
    expect(checkDialogue(game({ ...old, summary: "Kapı kapanır." } as GameNode), { player })).toEqual([]);
  });
});

describe("checkPictures", () => {
  const plan = (shots: Shot[], more = {}) => ({ visual: { shots, ...more } });

  it("passes shot and reverse shot", () => {
    expect(checkPictures(game(node("a", talk, plan([WIDE, KENAN, DEFNE]))), { player })).toEqual([]);
  });

  it("finds voices over somebody else's picture, unless only the voice is there", () => {
    const over = talk.map((b) => (b.type === "line" ? { ...b, shot: "genis" } : b));
    const found = checkPictures(game(node("a", over, plan([{ ...WIDE, characters: ["defne"] }, KENAN, DEFNE]))), { player });
    expect(codes(found)).toContain("SPEAKER_OFFSCREEN");
    expect(codes(checkPictures(game(node("a", talk, plan([DEFNE]))), { player }))).toEqual(["SPEAKER_UNSEEN", "SPEAKER_OFFSCREEN"]);
    expect(checkPictures(game(node("a", talk, plan([DEFNE], { offscreen: ["kenan"] }))), { player })).toEqual([]);
    // The player character may be heard over the person they face.
    expect(checkPictures(game(node("a", talk, plan([KENAN]))), { player })).toEqual([]);
  });

  it("finds empty, frozen and repeated pictures", () => {
    const long = "Uzun bir anlatım parçası ekranda uzun süre kalır ve oyuncu aynı kareye bakar durur.".repeat(2);
    const quiet = [tell(long), tell(long), tell(long)];
    expect(codes(checkPictures(game(node("a", quiet, plan([WIDE]))), { player }))).toEqual(["EMPTY_SHOTS", "SHOT_HELD"]);
    const twin = { ...KENAN, id: "kenan2", prompt: "an old man near the hot oven" };
    expect(codes(checkPictures(game(node("a", [...talk, say("kenan", "Git.", "kenan2")], plan([WIDE, KENAN, DEFNE, twin]))), { player }))).toEqual(["SHOT_REPEAT"]);
    // Two scenes in a row that both open on the empty bakery; another place in between is fine.
    const first = node("a", talk, { ...plan([WIDE, KENAN, DEFNE]), interaction: { type: "continue", next: "b" } });
    const second = node("b", talk, plan([{ ...WIDE, prompt: "the dark counter of a shop" }, KENAN, DEFNE]));
    const [repeat] = checkPictures(game(first, second), { player });
    expect(repeat).toMatchObject({ code: "SHOT_REPEAT", node: "b" });
    expect(checkPictures(game(first, { ...second, location: "sokak" } as GameNode), { player })).toEqual([]);
  });
});

describe("flowStats", () => {
  it("counts what the player hears and sees", () => {
    const stats = flowStats(game(node("a", talk, { visual: { shots: [WIDE, KENAN] } }), node("b", [tell()])));
    // Defne's one line has no picture of her.
    expect(stats).toEqual({ scenes: 2, beats: 6, lines: 3, silent: ["b"], shots: 2, emptyShots: 1, seenLines: 3, offscreenLines: 1 });
  });
});
