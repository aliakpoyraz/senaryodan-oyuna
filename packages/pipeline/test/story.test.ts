import { describe, expect, it } from "vitest";
import { build, checkWorld, MemoryCache, MemoryLog, Semaphore } from "../src";
import type { Approval, Brief, Ctx, KK1Rubric, ModelClient, ModelRequest, ModelResponse, Request, Treatment, World } from "../src";

const request: Request = { idea: "Gece vapurunda bir muhabire bir zarf verilir.", length: "tam" };

const brief: Brief = {
  verdict: "accept",
  rejectReason: "",
  idea: "Genç bir muhabir, gecenin son vapurunda eski bir muhasebeciden bir zarf alır.",
  genre: "Gerilim",
  tone: "Gergin",
  additions: ["Muhasebeci karakteri eklendi."],
};

const world: World = {
  characters: [
    {
      id: "defne", name: "Defne", role: "Muhabir", description: "Genç muhabir.", goal: "Haberi yazmak.",
      secret: "Gazeteden kovulmak üzere.", appearance: "28 yaşında, haki mont.", speechStyle: "Kısa.",
      voice: { profile: "kadin_genc", description: "Net." }, isPlayer: true,
    },
    {
      id: "kenan", name: "Kenan", role: "Kaynak", description: "Eski muhasebeci.", goal: "Belgeyi teslim etmek.",
      secret: "Kendisi de yolsuzluğa karıştı.", appearance: "50 yaşında, lacivert yağmurluk.", speechStyle: "Ölçülü.",
      voice: { profile: "erkek_orta_yas", description: "Yorgun." }, isPlayer: false,
    },
  ],
  locations: [{ id: "vapur", name: "Vapur", description: "Son sefer.", visual: "Loş.", ambience: "Motor sesi." }],
  variables: [{ id: "guven", label: "Güven", description: "Kenan'ın güveni.", min: 0, max: 10, initial: 5, hidden: true }],
  flags: [{ id: "zarf_okundu", label: "Zarf okundu", description: "Defne zarfı açtı." }],
  endings: [
    { id: "yayin", title: "Yayın", condition: "Güven yüksek.", uses: ["guven"] },
    { id: "susku", title: "Susku", condition: "Güven düşük.", uses: ["guven"] },
    { id: "kacis", title: "Kaçış", condition: "Zarf okundu.", uses: ["zarf_okundu"] },
  ],
};

const treatment: Treatment = {
  title: "Son Sefer",
  tagline: "Bir zarf, yirmi dakika.",
  theme: "Doğruyu söylemenin bedeli.",
  conflict: "Defne haberi ister, holding susturmak ister.",
  acts: [1, 2, 3].map((act) => ({ act, summary: `Perde ${act}.`, dilemma: "Sadakat ve dürüstlük." })),
  arcs: [{ character: "defne", arc: "Çekingenden kararlıya." }],
  endings: world.endings.map((e) => ({ id: e.id, summary: `${e.title} sonu.` })),
};

const goodRubric: KK1Rubric = { scores: { theme: 4, conflict: 5, dilemmas: 4, endings: 4, fidelity: 5 }, notes: [] };
const weakRubric: KK1Rubric = { scores: { theme: 3, conflict: 3, dilemmas: 2, endings: 4, fidelity: 5 }, notes: ["İkilemleri keskinleştir."] };
const pass: Approval = { decision: "pass", score: 4, reasons: ["Fikre sadık."], fixes: [] };

/** Replies from a queue per role; records every request it saw. */
class ScriptedModel implements ModelClient {
  readonly seen: ModelRequest[] = [];
  constructor(private readonly script: Record<string, unknown[]>) {}
  async call(req: ModelRequest): Promise<ModelResponse> {
    this.seen.push(req);
    const queue = this.script[req.role];
    if (!queue?.length) throw new Error(`beklenmeyen çağrı: ${req.role}`);
    return {
      output: queue.shift(),
      model: req.model,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: 0,
      durationMs: 0,
    };
  }
  roles(): string[] {
    return this.seen.map((r) => r.role);
  }
}

function ctxWith(model: ModelClient, cache = new MemoryCache()): Ctx & { log: MemoryLog } {
  return { model, cache, log: new MemoryLog() };
}

describe("story stage", () => {
  it("runs guard, world, treatment, KK 1 and Onay 1 once when everything passes", async () => {
    const model = new ScriptedModel({ guard: [brief], world: [world], treatment: [treatment], kk1: [goodRubric], approval1: [pass] });
    const book = await build(ctxWith(model), request, { runId: "t" });
    expect(book.stopped).toBeUndefined();
    expect(book.treatment?.title).toBe("Son Sefer");
    expect(model.roles()).toEqual(["guard", "world", "treatment", "kk1", "approval1"]);
    expect(book.gates.map((g) => `${g.gate}:${g.passed}`)).toEqual(["dunya_kod:true", "KK1:true", "Onay1:true"]);
  });

  it("stops when the guard rejects the idea", async () => {
    const model = new ScriptedModel({ guard: [{ ...brief, verdict: "reject", rejectReason: "Uygun değil." }] });
    const book = await build(ctxWith(model), request, { runId: "t" });
    expect(book.stopped).toEqual({ stage: "hikaye", reason: "Uygun değil." });
    expect(model.roles()).toEqual(["guard"]);
  });

  it("sends KK 1 notes back to the writer and skips the judge on a failed round", async () => {
    const model = new ScriptedModel({
      guard: [brief], world: [world], treatment: [treatment, { ...treatment, theme: "Yeni tema." }], kk1: [weakRubric, goodRubric], approval1: [pass],
    });
    const book = await build(ctxWith(model), request, { runId: "t" });
    expect(model.roles()).toEqual(["guard", "world", "treatment", "kk1", "treatment", "kk1", "approval1"]);
    const retry = model.seen.filter((r) => r.role === "treatment")[1]!;
    expect(retry.prompt).toContain("İkilemleri keskinleştir.");
    expect(book.gates.filter((g) => g.gate === "KK1").map((g) => g.passed)).toEqual([false, true]);
  });

  it("goes on with the best treatment after three rejected rounds", async () => {
    const reject: Approval = { decision: "reject", score: 2, reasons: ["Sonlar benzer."], fixes: ["Sonları ayır."] };
    const model = new ScriptedModel({
      guard: [brief], world: [world],
      treatment: [{ ...treatment, title: "Bir" }, { ...treatment, title: "İki" }, { ...treatment, title: "Üç" }],
      kk1: [goodRubric, weakRubric, goodRubric],
      approval1: [reject, { ...reject, score: 3 }],
    });
    const ctx = ctxWith(model);
    const book = await build(ctx, request, { runId: "t" });
    expect(book.stopped).toBeUndefined();
    expect(book.treatment?.title).toBe("Üç");
    expect(ctx.log.events).toContainEqual(expect.objectContaining({ type: "loop.giveup", loop: "tretman", bestRound: 3 }));
  });

  it("returns a broken world to the builder with the code findings", async () => {
    const broken: World = { ...world, variables: [{ ...world.variables[0]!, initial: 12 }] };
    const model = new ScriptedModel({ guard: [brief], world: [broken, world], treatment: [treatment], kk1: [goodRubric], approval1: [pass] });
    await build(ctxWith(model), request, { runId: "t" });
    const retry = model.seen.filter((r) => r.role === "world")[1]!;
    expect(retry.prompt).toContain("aralığının dışında");
  });

  it("resumes from the cache without a single model call", async () => {
    const cache = new MemoryCache();
    const first = new ScriptedModel({ guard: [brief], world: [world], treatment: [treatment], kk1: [goodRubric], approval1: [pass] });
    await build(ctxWith(first, cache), request, { runId: "t" });
    const second = new ScriptedModel({});
    const book = await build(ctxWith(second, cache), request, { runId: "t2" });
    expect(second.seen).toEqual([]);
    expect(book.treatment).toEqual(treatment);
  });

  it("retries a reply that does not fit the schema, with the errors in the prompt", async () => {
    const model = new ScriptedModel({ guard: [{ verdict: "belki" }, brief], world: [world], treatment: [treatment], kk1: [goodRubric], approval1: [pass] });
    await build(ctxWith(model), request, { runId: "t" });
    const guards = model.seen.filter((r) => r.role === "guard");
    expect(guards).toHaveLength(2);
    expect(guards[1]!.prompt).toContain("biçime uymadı");
  });
});

describe("checkWorld", () => {
  it("accepts the sample world", () => {
    expect(checkWorld(world, request)).toEqual([]);
  });

  it("catches duplicate ids, missing players, unused variables and bad ending counts", () => {
    const bad: World = {
      ...world,
      characters: world.characters.map((c) => ({ ...c, isPlayer: false })),
      locations: [{ ...world.locations[0]!, id: "kenan" }],
      variables: [...world.variables, { ...world.variables[0]!, id: "cesaret" }],
      endings: world.endings.slice(0, 2),
    };
    const problems = checkWorld(bad, request).join("\n");
    expect(problems).toContain('"kenan" kimliği iki kez');
    expect(problems).toContain("oyuncu karakteri");
    expect(problems).toContain('"cesaret" değişkeni hiçbir sonun');
    expect(problems).toContain("3-4 ana son");
  });
});

describe("Semaphore", () => {
  it("never runs more than its limit at once", async () => {
    const limit = new Semaphore(2);
    let active = 0;
    let peak = 0;
    const task = () =>
      limit.run(async () => {
        peak = Math.max(peak, ++active);
        await new Promise((r) => setTimeout(r, 2));
        active--;
      });
    await Promise.all(Array.from({ length: 8 }, task));
    expect(peak).toBe(2);
  });
});
