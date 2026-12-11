import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkBriefCard, checkTreatment, checkWorld, kk1Passed, Run, worldWarnings } from "../src";
import { findCalques } from "../src/turkce";
import type { Approval, Brief, KK1Rubric, Request, Treatment, World } from "../src";

const request: Request = { idea: "Gece vapurunda bir muhabire bir zarf verilir.", length: "tam" };

const brief: Brief = {
  verdict: "accept", rejectReason: "", idea: "Genç bir muhabir son vapurda bir zarf alır.",
  genre: "Gerilim", tone: "Gergin", additions: ["Muhasebeci eklendi."],
};

const character = (id: string, isPlayer: boolean) => ({
  id, name: id, role: "r", description: "d", goal: "g", secret: "s", appearance: "a", speechStyle: "k",
  voice: { profile: "ses", description: "v" }, isPlayer,
});

const location = (id: string) => ({ id, name: id, description: "d", visual: "v", ambience: "a" });
const flag = (id: string) => ({ id, label: id, description: "d" });

const world: World = {
  characters: [character("defne", true), character("kenan", false), { ...character("sibel", false), secret: undefined }],
  locations: [location("vapur"), location("iskele"), location("kamara")],
  variables: [
    { id: "guven", label: "Güven", description: "d", min: 0, max: 10, initial: 5, hidden: true },
    { id: "cesaret", label: "Cesaret", description: "d", min: 0, max: 10, initial: 3, hidden: true },
  ],
  flags: [flag("zarf_okundu"), flag("kayit_bulundu"), flag("sibele_soyledi")],
  endings: [
    { id: "yayin", title: "Yayın", choice: "Haberi yayımla", condition: "Haberi yayımlar ve Kenan ona güvenir.", requires: [{ type: "var", var: "guven", op: "gte", value: 6 }] },
    { id: "susku", title: "Susku", choice: "Zarfı Kenan'a geri ver", condition: "Zarfı geri verir.", requires: [{ type: "var", var: "cesaret", op: "lte", value: 2 }] },
    { id: "kacis", title: "Kaçış", choice: "İskelede vapurdan atla", condition: "Zarfı okumuşsa kaçar.", requires: [{ type: "flag", flag: "zarf_okundu" }] },
  ],
};

const treatment = (title: string): Treatment => ({
  title, tagline: "Bir zarf.", theme: "Gerçeği söylemek kime borçludur?", conflict: "Defne zarfı açarsa Kenan'ı yakar.",
  acts: [1, 2, 3].map((act) => ({ act, summary: "s", dilemma: "d", ...(act < 3 ? { ifA: "a", ifB: "b" } : {}) })),
  arcs: [{ character: "defne", arc: "a" }],
  endings: world.endings.map((e) => ({ id: e.id, summary: "s" })),
});

const rubric = (score: number, over: Partial<KK1Rubric["scores"]> = {}): KK1Rubric => ({
  scores: { theme: score, conflict: score, dilemmas: score, endings: score, fidelity: score, tutarlilik: score, dallanma: score, ...over },
  quotes: { theme: "Gerçeği söylemek kime borçludur", conflict: "zarfı açarsa Kenan'ı yakar", dilemmas: "zarfı açarsa Kenan'ı yakar", endings: "Gerçeği söylemek kime", fidelity: "Defne zarfı açarsa", tutarlilik: "Defne zarfı açarsa", dallanma: "Defne zarfı açarsa" },
  notes: ["Birinci zayıf yer.", "İkinci zayıf yer.", "Üçüncü zayıf yer."],
});
const approval = (decision: "pass" | "reject", score: number): Approval => ({
  decision, score, reasons: ["gerekçe"], fixes: decision === "reject" ? ["Sonları ayır."] : [],
});

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function newRun(req: Request = request): Run {
  const runs = mkdtempSync(join(tmpdir(), "kitap-"));
  dirs.push(runs);
  return Run.create(runs, "k", req);
}

describe("Run", () => {
  it("walks the story stage and tells what comes next at every step", () => {
    const run = newRun();
    expect(run.next()).toContain("girdi-bekcisi");
    run.write("fikir.json", brief);
    expect(run.check("fikir").passed).toBe(true);
    expect(run.next()).toContain("dunya-kurucu 1");

    run.write("turlar/dunya-1.json", world);
    expect(run.check("dunya", 1).passed).toBe(true);
    expect(run.next()).toBe("kitap sec dunya");
    expect(run.choose("dunya")).toEqual({ round: 1, passed: true });

    run.write("turlar/tretman-1.json", treatment("Bir"));
    expect(run.check("tretman", 1).passed).toBe(true);
    expect(run.next()).toContain("kk1-tretman 1");
    run.write("turlar/tretman-1.kk1.json", rubric(4));
    expect(run.check("kk1", 1).passed).toBe(true);
    run.write("turlar/tretman-1.onay1.json", approval("pass", 4));
    expect(run.check("onay1", 1).passed).toBe(true);
    expect(run.next()).toBe("kitap sec tretman");
    run.choose("tretman");
    expect(run.next()).toContain("yapi-mimari 1");
  });

  it("stops on a refused idea", () => {
    const run = newRun();
    run.write("fikir.json", { ...brief, verdict: "reject", rejectReason: "Uygun değil." });
    expect(run.check("fikir")).toMatchObject({ passed: false, stop: "Uygun değil." });
    expect(run.next()).toContain("DURDU");
  });

  it("writes the rejection reasons for the producer's next round", () => {
    const run = newRun();
    run.write("fikir.json", brief);
    run.check("fikir");
    run.write("turlar/dunya-1.json", { ...world, variables: [{ ...world.variables[0]!, initial: 12 }] });
    const result = run.check("dunya", 1);
    expect(result.feedbackFile).toBe("turlar/dunya-1.geri.md");
    expect(readFileSync(run.path(result.feedbackFile!), "utf8")).toContain("aralığının dışında");
    expect(run.next()).toContain("dunya-kurucu 2. turu");
  });

  it("asks the same agent to rewrite a malformed file without spending a round", () => {
    const run = newRun();
    run.write("fikir.json", brief);
    run.check("fikir");
    run.write("turlar/dunya-1.json", { characters: [] });
    const result = run.check("dunya", 1);
    expect(result.formatError).toBe(true);
    expect(result.feedbackFile).toBeUndefined();
    expect(run.next()).toContain("1. turu yeniden yazacak");
  });

  it("keeps the best treatment when no round is approved", () => {
    const run = newRun();
    run.write("fikir.json", brief);
    run.check("fikir");
    run.write("turlar/dunya-1.json", world);
    run.check("dunya", 1);
    run.choose("dunya");
    const rounds: [number, number, "pass" | "reject" | null][] = [[4, 2, "reject"], [3, 0, null], [5, 3, "reject"]];
    rounds.forEach(([kk1, onay, decision], i) => {
      const n = i + 1;
      run.write(`turlar/tretman-${n}.json`, treatment(`Tur ${n}`));
      run.check("tretman", n);
      run.write(`turlar/tretman-${n}.kk1.json`, rubric(kk1));
      run.check("kk1", n);
      if (decision) {
        run.write(`turlar/tretman-${n}.onay1.json`, approval(decision, onay));
        run.check("onay1", n);
      }
    });
    expect(run.next()).toBe("kitap sec tretman");
    expect(run.choose("tretman")).toEqual({ round: 3, passed: false });
    expect((run.read("tretman.json") as Treatment).title).toBe("Tur 3");
    expect(readFileSync(run.path("gunluk.md"), "utf8")).toContain("en iyi sürüm olan 3. tur");
  });
});

describe("checkWorld", () => {
  it("catches duplicate ids, missing players, unused variables and bad ending counts", () => {
    const bad: World = {
      ...world,
      characters: world.characters.map((c) => ({ ...c, isPlayer: false })),
      locations: [{ ...world.locations[0]!, id: "kenan" }],
      variables: [...world.variables, { ...world.variables[0]!, id: "korku" }],
      endings: world.endings.slice(0, 2),
    };
    const problems = checkWorld(bad, request).join("\n");
    expect(problems).toContain('"kenan" kimliği iki kez');
    expect(problems).toContain("oyuncu karakteri");
    expect(problems).toContain('"korku" değişkeni hiçbir sonun');
    expect(problems).toContain("3-4 ana son");
  });

  it("accepts the fixture world as it is", () => {
    expect(checkWorld(world, request)).toEqual([]);
  });

  it("rejects long condition chains, far thresholds and a catch-all ending", () => {
    const bad: World = {
      ...world,
      endings: [
        { ...world.endings[0]!, requires: [{ type: "var", var: "guven", op: "gte", value: 8 }, { type: "flag", flag: "zarf_okundu" }, { type: "flag", flag: "kayit_bulundu" }] },
        { ...world.endings[1]!, condition: "Öteki iki sonun koşulları sağlanmamışsa bu son açılır." },
        { ...world.endings[2]!, choice: "Haberi  yayımla!" },
      ],
    };
    const problems = checkWorld(bad, request).join("\n");
    expect(problems).toContain('"yayin" sonu 3 koşula bağlı');
    expect(problems).toContain("aradaki fark 3");
    expect(problems).toContain('"susku" sonu "öteki sonlar olmazsa"');
    expect(problems).toContain("aynı son seçime bağlı");
  });

  it("keeps a short game small: characters, variables, flags and secrets", () => {
    const quick: Request = { ...request, length: "hizli" };
    const problems = checkWorld({ ...world, characters: [...world.characters, character("nuri", false)], flags: [...world.flags, flag("dort")], endings: world.endings.slice(0, 2) }, quick).join("\n");
    expect(problems).toContain("2-3 karakter olur; şu an 4");
    expect(problems).toContain("2-3 bayrak olur; şu an 4");
    expect(problems).toContain("3 karakterin sırrı var");
  });

  it("ties the player card to the player, a companion and a place", () => {
    const carded: Request = { ...request, kart: { ad: "Eren", yoldas: "kardeşim Ece", yer: "Malatya'daki bahçe" } };
    const problems = checkWorld(world, carded).join("\n");
    expect(problems).toContain('oyuncu karakterine kart: "ad"');
    expect(problems).toContain("tam olarak bir karaktere");
    expect(problems).toContain("tam olarak bir mekâna");
    const fixed: World = {
      ...world,
      characters: world.characters.map((c) => (c.isPlayer ? { ...c, kart: "ad" as const } : c.id === "sibel" ? { ...c, name: "Ece", kart: "yoldas" as const } : c)),
      locations: world.locations.map((l, i) => (i === 0 ? { ...l, kart: "yer" as const } : l)),
    };
    expect(checkWorld(fixed, carded)).toEqual([]);
    expect(checkWorld(fixed, request).join("\n")).toContain('kart: "yoldas" alanını kaldır');
  });

  it("warns about names the last runs already used, unless the user asked for them", () => {
    const named: World = { ...world, characters: world.characters.map((c) => (c.id === "kenan" ? { ...c, name: "Deniz Ural" } : c)) };
    const avoid: Request = { ...request, kacinilacak: { adlar: ["Deniz", "Ural"], temalar: [] } };
    expect(worldWarnings(named, avoid)).toEqual(['uyarı: "kenan" karakterinin adı (Deniz, Ural) son koşularda da kullanıldı; başka bir ad seç.']);
    expect(worldWarnings(named, { ...avoid, idea: "Deniz adında bir muhabir vapurda zarf alır." })[0]).toContain("(Ural)");
  });
});

describe("checkTreatment and KK 1", () => {
  it("wants both sides of the first two dilemmas", () => {
    const t = treatment("Bir");
    t.acts[1] = { act: 2, summary: "s", dilemma: "d", ifA: "a" };
    expect(checkTreatment(t, world).join("\n")).toContain("2. perdede ifA ve ifB");
  });

  it("fails when a filled card field is tied to no scene", () => {
    const card = { esya: "dedemin cep saati", korku: "karanlık" };
    const t: Treatment = { ...treatment("Bir"), kisisel: [{ alan: "esya", nasil: "Anahtar nesne.", sahneler: [{ perde: 2, an: "Saat durur." }] }, { alan: "yer", nasil: "x", sahneler: [{ perde: 1, an: "y" }] }] };
    const problems = checkTreatment(t, world, card).join("\n");
    expect(problems).toContain('"korku" (karanlık) tretmanda hiçbir sahneye bağlanmamış');
    expect(problems).toContain('"yer" var ama oyuncu kartında bu alan boş');
    expect(checkTreatment(treatment("Bir"), world)).toEqual([]);
  });

  it("sends KK 1 back when a quote is not in the treatment", () => {
    const run = newRun();
    run.write("fikir.json", brief);
    run.check("fikir");
    run.write("turlar/dunya-1.json", world);
    run.check("dunya", 1);
    run.choose("dunya");
    run.write("turlar/tretman-1.json", treatment("Bir"));
    run.check("tretman", 1);
    run.write("turlar/tretman-1.kk1.json", { ...rubric(5), quotes: { ...rubric(5).quotes, dallanma: "Kenan zarfı denize atar ve kaçar." } });
    const result = run.check("kk1", 1);
    expect(result.formatError).toBe(true);
    expect(result.notes.join()).toContain("quotes.dallanma");
  });

  it("fails on weak plausibility or branching even with a high mean", () => {
    expect(kk1Passed(rubric(5)).passed).toBe(true);
    expect(kk1Passed(rubric(5, { tutarlilik: 3 })).passed).toBe(false);
    expect(kk1Passed(rubric(5, { dallanma: 3 })).passed).toBe(false);
  });
});

describe("player card", () => {
  const card = { ad: "Eren", yoldas: "kardeşim Ece", korku: "karanlık" };

  it("makes the guard keep the card word for word", () => {
    const ok: Brief = { ...brief, kart: [{ alan: "ad", deger: "Eren", oneri: "o" }, { alan: "yoldas", deger: "kardeşim Ece", oneri: "o" }, { alan: "korku", deger: "karanlık", oneri: "o" }] };
    expect(checkBriefCard(ok, card)).toEqual([]);
    expect(checkBriefCard({ ...ok, kart: ok.kart!.slice(1) }, card).join()).toContain('"ad" alanı (Eren)');
    expect(checkBriefCard({ ...ok, kart: [{ ...ok.kart![0]!, deger: "Veli" }, ...ok.kart!.slice(1)] }, card).join()).toContain("değiştirilmiş");
    expect(checkBriefCard(brief, undefined)).toEqual([]);
    const run = newRun({ ...request, kart: card });
    run.write("fikir.json", brief);
    expect(run.check("fikir").formatError).toBe(true);
  });

  it("turns the name and the companion into start-screen slots when the world is chosen", () => {
    const run = newRun({ ...request, kart: card });
    run.write("fikir.json", { ...brief, kart: [{ alan: "ad", deger: "Eren", oneri: "o" }, { alan: "yoldas", deger: "kardeşim Ece", oneri: "o" }, { alan: "korku", deger: "karanlık", oneri: "o" }] });
    expect(run.check("fikir").passed).toBe(true);
    const carded: World = {
      ...world,
      characters: world.characters.map((c) => (c.isPlayer ? { ...c, name: "Eren", kart: "ad" as const } : c.id === "sibel" ? { ...c, name: "Ece", kart: "yoldas" as const } : c)),
    };
    run.write("turlar/dunya-1.json", carded);
    expect(run.check("dunya", 1).passed).toBe(true);
    run.choose("dunya");
    expect(run.read("kisisel.json")).toEqual({
      slots: [
        { id: "ad", label: "Adın", prompt: "Hikâyede adın ne olsun?", default: "Eren", maxLength: 24 },
        { id: "yoldas", label: "Yoldaşın", prompt: "Yanında olmasını istediğin kişinin adı ne?", default: "Ece", maxLength: 24 },
      ],
    });
  });

  it("writes no slots without a card", () => {
    const run = newRun();
    run.write("fikir.json", brief);
    run.check("fikir");
    run.write("turlar/dunya-1.json", world);
    run.check("dunya", 1);
    run.choose("dunya");
    expect(existsSync(run.path("kisisel.json"))).toBe(false);
  });
});

describe("Turkish calques", () => {
  it("catches the phrases that slipped past the editor in earlier runs", () => {
    const seen = [
      "Sefer gülümsüyor; gülümsemesi gözlerine ulaşmıyor.",
      "Ne olduğunu söyleyemiyorsun ama ensendeki tüyler biliyor.",
      "Bir şey yanlış.",
      "Parmakların titremiyor; titremek için artık çok geç.",
      "Alaycılık, o her zaman işe yarayan kalkan, hiçbir yere gitmiyor.",
      "Aşağıda deniz kurşuni bir et gibi kabarıp çöküyor.",
    ];
    for (const text of seen) expect(findCalques(text), text).not.toEqual([]);
    for (const text of ["Kapıyı itiyorsun.", "Bir şey yanlışlıkla düştü.", "{ad}, buraya gel."]) expect(findCalques(text), text).toEqual([]);
  });
});
