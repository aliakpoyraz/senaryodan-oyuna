import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkWorld, Run } from "../src";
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

const world: World = {
  characters: [character("defne", true), character("kenan", false)],
  locations: [{ id: "vapur", name: "Vapur", description: "d", visual: "v", ambience: "a" }],
  variables: [{ id: "guven", label: "Güven", description: "d", min: 0, max: 10, initial: 5, hidden: true }],
  flags: [{ id: "zarf_okundu", label: "Zarf", description: "d" }],
  endings: [
    { id: "yayin", title: "Yayın", condition: "c", uses: ["guven"] },
    { id: "susku", title: "Susku", condition: "c", uses: ["guven"] },
    { id: "kacis", title: "Kaçış", condition: "c", uses: ["zarf_okundu"] },
  ],
};

const treatment = (title: string): Treatment => ({
  title, tagline: "Bir zarf.", theme: "t", conflict: "c",
  acts: [1, 2, 3].map((act) => ({ act, summary: "s", dilemma: "d" })),
  arcs: [{ character: "defne", arc: "a" }],
  endings: world.endings.map((e) => ({ id: e.id, summary: "s" })),
});

const rubric = (score: number): KK1Rubric => ({
  scores: { theme: score, conflict: score, dilemmas: score, endings: score, fidelity: score },
  notes: score < 4 ? ["İkilemleri keskinleştir."] : [],
});
const approval = (decision: "pass" | "reject", score: number): Approval => ({
  decision, score, reasons: ["gerekçe"], fixes: decision === "reject" ? ["Sonları ayır."] : [],
});

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function newRun(): Run {
  const runs = mkdtempSync(join(tmpdir(), "kitap-"));
  dirs.push(runs);
  return Run.create(runs, "k", request);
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
