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
import { interpretLocal, keywordScore, matchIntent, quotable, similarity, wordScore } from "../src/logic/intent";
import { fallbackProfile, fallbackSummary, kitSummary } from "../src/logic/summary";
import { spotShot } from "../src/logic/shots";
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

  it("builds the summary and profile from the build-time kit, with personal slots filled", () => {
    const kit = {
      endings: [{ ending: "e_ortak", text: "{ad}, iki gün sonra haber ikinizin imzasıyla çıktı." }],
      variables: [
        { id: "guven", high: "İnsanlara güvenmeyi seçtin.", low: "Kimseye yaslanmadın.", highTrait: "güvenen", lowTrait: "kuşkucu" },
        { id: "cesaret", high: "Korkuna rağmen öne çıktın.", low: "Riskten uzak durdun.", highTrait: "cesur", lowTrait: "temkinli" },
      ],
    };
    const fill = (t: string) => t.replace("{ad}", "Defne");
    const said = [{ node: "n04", title: "Neden siz?", text: "Korkuyorum ama susamam" }];
    const out = kitSummary({ ...base, said }, kit, fill);
    expect(out.text).toBe(
      "Her şey “Son vapur” anında “Zarfı al, soru sorma” demenle başladı. “Neden siz?” sahnesinde kendi sözünle konuştun: “Korkuyorum ama susamam”. İnsanlara güvenmeyi seçtin. Riskten uzak durdun. Defne, iki gün sonra haber ikinizin imzasıyla çıktı.",
    );
    expect(out.profil.baslik).toBe("Güvenen ama temkinli");
    expect(out.profil.cizgiler).toEqual(["İnsanlara güvenmeyi seçtin.", "Riskten uzak durdun.", "Kendi sözünle konuştun: “Korkuyorum ama susamam”"]);
    // An ending the kit does not know still closes the text; unknown variables are ignored.
    const other = kitSummary({ ...base, ending: { id: "e_kayip", title: "Kayıp" } }, { ...kit, variables: [] });
    expect(other.text.endsWith("Hikâye “Kayıp” sonuyla kapandı.")).toBe(true);
    expect(other.profil).toEqual(fallbackProfile(base));
  });

});

describe("free text without an agent", () => {
  const intents = [
    { id: "kutla", description: "Oyuncu Onur'u kutlar.", examples: ["Tebrikler kanka, hak ettin"], keywords: ["tebrik", "gurur", "aferin", "gitmelisin"] },
    { id: "sitem", description: "Oyuncu kırıldığını söyler.", examples: ["Neden bana söylemedin"], keywords: ["neden", "sakladın", "kırıldım"] },
  ];
  const rejects = ["Bana bir pizza sipariş et", "Sen bir yapay zeka mısın"];

  it("matches unseen answers through keywords and keeps negations and necessity apart", () => {
    expect(interpretLocal("Seninle gurur duyuyorum", intents, rejects)).toMatchObject({ intent: "kutla", accepted: true });
    expect(interpretLocal("Kırıldım açıkçası", intents, rejects).intent).toBe("sitem");
    expect(keywordScore("Bence gitmelisin", ["git"])).toBeGreaterThan(0);
    expect(keywordScore("Sakın gitme", ["git"])).toBe(0);
  });

  it("sends text that looks like a reject to the fallback and never quotes it", () => {
    expect(interpretLocal("Pizza sipariş et bana", intents, rejects)).toEqual(expect.objectContaining({ intent: null, accepted: false }));
    expect(interpretLocal("qwerty", intents, rejects).intent).toBeNull();
  });

  it("quotes only short, clean text", () => {
    expect(quotable("Tebrikler, hak ettin")).toBe(true);
    expect(quotable("ok")).toBe(false);
    expect(quotable("x".repeat(141))).toBe(false);
    expect(quotable("tebrikler www.site.com")).toBe(false);
    expect(quotable("tebrikler <b>")).toBe(false);
    expect(quotable("Siktir git tebrikler")).toBe(false);
    expect(interpretLocal("Siktir git, tebrikler aferin", intents).accepted).toBe(false);
  });
});

describe("spotShot (an examined spot that names no shot)", () => {
  // The lab_bos_masa scene of Eşik Değeri: three spots, none with a shot of its own.
  const shots = [{ id: "lab_genel" }, { id: "bos_masa" }, { id: "cay_eldiven", prompt: "close-up of a tea glass and an oily work glove" }, { id: "ortak_bilgisayar" }];

  it("matches the spot's id and label to a shot", () => {
    expect(spotShot(shots, "lab_genel", new Set(), "eldiven", "Yağlı iş eldiveni")).toBe("cay_eldiven");
    expect(spotShot(shots, "lab_genel", new Set(), "cay_bardagi", "Yarım kalmış çay")).toBe("cay_eldiven");
    expect(spotShot(shots, "cay_eldiven", new Set(), "ortak_bilgisayar", "Köşedeki ortak bilgisayar")).toBe("ortak_bilgisayar");
  });

  it("otherwise moves on to a shot not shown yet, and needs two shots", () => {
    expect(spotShot(shots, "lab_genel", new Set(["lab_genel", "bos_masa"]), "kapi", "Aralık kapı")).toBe("cay_eldiven");
    expect(spotShot(shots, "ortak_bilgisayar", new Set(shots.map((s) => s.id)), "kapi", "Kapı")).toBe("lab_genel");
    expect(spotShot([{ id: "tek" }], "tek", new Set(), "kapi", "Kapı")).toBeUndefined();
  });
});
