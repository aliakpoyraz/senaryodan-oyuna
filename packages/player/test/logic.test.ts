import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Game, Look, StageSet } from "@oyun/schema";
import {
  deriveLook,
  deriveMusicKind,
  deriveSet,
  deriveSfxKind,
  deriveSoundscape,
  deriveVoice,
  isVoiceOnly,
  resolveSet,
} from "../src/logic/defaults";
import { matchIntent, similarity, wordScore } from "../src/logic/intent";
import { fallbackProfile, fallbackSummary, readSummary } from "../src/logic/summary";
import type { SummaryRequest } from "../src/logic/summary";

const game = Game.parse(JSON.parse(readFileSync(new URL("../../../games/son-sefer/game.json", import.meta.url), "utf8")));
const loc = (id: string) => game.world.locations.find((l) => l.id === id)!;
const chr = (id: string) => game.world.characters.find((c) => c.id === id)!;

describe("default stage sets", () => {
  it("are valid StageSets for every sample location and deterministic", () => {
    for (const location of game.world.locations) {
      const set = deriveSet(location, { times: ["23.40"] });
      expect(StageSet.safeParse(set).success).toBe(true);
      expect(deriveSet(location, { times: ["23.40"] })).toEqual(set);
    }
  });

  it("reads the place from its words", () => {
    const deck = deriveSet(loc("guverte"), { times: ["23.52"] });
    expect(deck.kind).toBe("outdoor");
    expect(deck.terrain).toBe("deck");
    const salon = deriveSet(loc("salon"));
    expect(salon.kind).toBe("indoor");
    expect(salon.light.color).toBe("#d6f2e4"); // floresan
    expect(salon.props.map((p) => p.kind)).toContain("chair");
    const pier = deriveSet(loc("iskele"), { times: ["23.40"] });
    expect(pier.weather).toBe("rain");
    expect(pier.props.map((p) => p.kind)).toEqual(expect.arrayContaining(["boat", "lamp"]));
  });

  it("tells night from day by clock time", () => {
    const base = { id: "meydan", name: "Meydan", description: "Şehrin ortasındaki geniş meydan." };
    const night = deriveSet(base, { times: ["02.10"] });
    const day = deriveSet(base, { times: ["13.00"] });
    expect(night.sky.top).not.toEqual(day.sky.top);
    expect(night.weather).toBe("stars");
  });

  it("prefers an authored set", () => {
    const set = deriveSet(loc("salon"));
    const authored = { ...loc("salon"), set: { ...set, weather: "snow" as const } };
    expect(resolveSet(authored).weather).toBe("snow");
  });
});

describe("default looks and voices", () => {
  it("derives valid looks from the appearance text", () => {
    for (const c of game.world.characters) expect(Look.safeParse(deriveLook(c)).success).toBe(true);
    const kenan = deriveLook(chr("kenan"));
    expect(kenan.build).toBe("slim");
    expect(kenan.accessory).toBe("glasses");
    expect(kenan.top).toBe("#1f2a44"); // lacivert yağmurluk
    expect(kenan.hair).toBe("#8f8e8a"); // kır saç
    const defne = deriveLook(chr("defne"));
    expect(defne.accessory).toBe("scarf");
    expect(defne.top).toBe("#6b6a3f"); // haki mont
    expect(defne.accent).toBe("#6d6f73"); // gri atkı
    expect(defne.hairStyle).toBe("long");
    expect(deriveLook(chr("tarik")).accessory).toBe("coat");
  });

  it("gives every character a distinct voice and respects voice.tts", () => {
    const vs = game.world.characters.map((c, i) => deriveVoice(c, i));
    expect(new Set(vs.map((v) => `${v.pitch}/${v.rate}`)).size).toBe(vs.length);
    expect(deriveVoice(chr("tarik"), 3).pitch).toBeLessThan(1);
    expect(deriveVoice(chr("sibel"), 2).pitch).toBeGreaterThan(1);
    const withTts = { ...chr("kenan"), voice: { profile: "x", tts: { pitch: 0.5, rate: 1.5 } } };
    expect(deriveVoice(withTts, 0)).toEqual({ pitch: 0.5, rate: 1.5 });
  });

  it("knows who is only a voice", () => {
    expect(isVoiceOnly(chr("sibel"))).toBe(true);
    expect(isVoiceOnly(chr("kenan"))).toBe(false);
  });
});

describe("default sound", () => {
  it("derives soundscapes, music and effects from words", () => {
    const pier = loc("iskele");
    expect(deriveSoundscape(pier, deriveSet(pier))).toEqual(expect.arrayContaining(["rain", "sea"]));
    const salon = loc("salon");
    expect(deriveSoundscape(salon, deriveSet(salon))).toContain("room");
    expect(deriveMusicKind("gergin bir bekleyiş", 1)).toBe("tense");
    expect(deriveMusicKind(undefined, 5)).toBe("action");
    expect(deriveMusicKind(undefined, 2, "mid")).toBe("dark");
    expect(deriveSfxKind("Telefon titriyor")).toBe("phone");
    expect(deriveSfxKind("Demir kapı çarpıyor")).toBe("door");
    expect(deriveSfxKind("tanımsız bir ses")).toBe("whoosh");
  });
});

describe("free text fallback matching", () => {
  const node = game.nodes.find((n) => n.id === "n04_guven")!;
  if (node.type !== "scene" || node.interaction.type !== "freeText") throw new Error("örnek düğüm değişmiş");
  const intents = node.interaction.intents;

  it("matches paraphrases of the examples", () => {
    expect(matchIntent("Açıkçası korkuyorum ama susamam", intents).intent).toBe("durust");
    expect(matchIntent("bu haber beni manşete taşıyacak", intents).intent).toBe("hirsli");
    expect(matchIntent("sonra konuşuruz bunları", intents).intent).toBe("kacamak");
  });

  it("returns null for unrelated or empty text", () => {
    expect(matchIntent("mavi bisiklet", intents).intent).toBeNull();
    expect(matchIntent("   ", intents).intent).toBeNull();
  });

  it("separates a verb from its negation", () => {
    expect(wordScore("ver", "verme")).toBeLessThan(0);
    expect(wordScore("gidelim", "gidiyorum")).toBeGreaterThan(0.5);
    expect(similarity("zarfı ver", "zarfı verme")).toBeLessThan(similarity("zarfı ver", "zarfı verdim"));
  });
});

describe("summary fallback", () => {
  it("writes a Turkish recap from the path", () => {
    const text = fallbackSummary({
      title: "Son Sefer",
      path: [
        { node: "n01", title: "Son vapur", choice: "Zarfı al, soru sorma." },
        { node: "n02", title: "Güverte", choice: "Kenan'ın yanına otur" },
        { node: "n03", title: "Telefon", choice: "Sustun" },
        { node: "e_manset", title: "Manşet", choice: null },
      ],
      ending: { id: "e_manset", title: "Manşet" },
      variables: [{ id: "guven", label: "Güven", value: 5, min: 0, max: 5 }],
    });
    expect(text).toContain("Son Sefer");
    expect(text).toContain("“Zarfı al, soru sorma”");
    expect(text).toContain("Güven doruktaydı");
    expect(text).toContain("“Manşet” sonuyla");
  });

  it("copes with a path without choices", () => {
    const text = fallbackSummary({ title: "T", path: [{ node: "a", title: "A", choice: null }], ending: { id: "a", title: "A" }, variables: [] });
    expect(text).toContain("“A” sonuyla");
  });
});

describe("player profile", () => {
  const base: SummaryRequest = {
    title: "Son Sefer",
    path: [
      { node: "n01", title: "Son vapur", choice: "Zarfı al, soru sorma." },
      { node: "n04", title: "Neden siz?", choice: "Korkuyorum ama susamam" },
      { node: "e_ortak", title: "İki gün", choice: null },
    ],
    ending: { id: "e_ortak", title: "İki gün" },
    variables: [
      { id: "guven", label: "Güven", value: 5, min: 0, max: 5 },
      { id: "cesaret", label: "Cesaret", value: 1, min: 0, max: 5 },
    ],
  };

  it("names the strongest and the weakest value and gives exactly three lines", () => {
    const profile = fallbackProfile(base);
    expect(profile.baslik).toBe("Güven önde, cesaret geride");
    expect(profile.cizgiler).toEqual(["Güven doruktaydı.", "Cesaret dibe vurdu.", "2 karar verdin, 3 duraktan geçtin."]);
  });

  it("quotes the player's kept words and copes with no variables", () => {
    const quoted = fallbackProfile({ ...base, said: [{ node: "n04", title: "Neden siz?", text: "Korkuyorum ama susamam" }] });
    expect(quoted.cizgiler[2]).toBe("Kendi sözünle konuştun: “Korkuyorum ama susamam”");
    const bare = fallbackProfile({ ...base, variables: [] });
    expect(bare.baslik).toBe("Kendi yolunu çizen");
    expect(bare.cizgiler).toHaveLength(3);
  });

  it("accepts the summarizer's profile only when it is complete", () => {
    expect(readSummary({ text: " Özet. ", profil: { baslik: "Merhametli ama tedbirsiz", cizgiler: ["a", "b", "c"] } })).toEqual({
      text: "Özet.",
      profil: { baslik: "Merhametli ama tedbirsiz", cizgiler: ["a", "b", "c"] },
    });
    expect(readSummary({ text: "Özet.", profil: { baslik: "X", cizgiler: ["a"] } })).toEqual({ text: "Özet.", profil: undefined });
    expect(readSummary(null)).toEqual({});
  });
});
