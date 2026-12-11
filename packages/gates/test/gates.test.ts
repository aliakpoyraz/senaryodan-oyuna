import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildIndex } from "@oyun/engine";
import type { ChoiceOption, Game, SceneNode } from "@oyun/schema";
import { runKK2, runKK3, simulate, TARGETS } from "../src";

const raw = readFileSync(new URL("../../../games/son-sefer/game.json", import.meta.url), "utf8");

/** A fresh copy of the sample, optionally broken on purpose. */
function sample(mutate?: (game: Game) => void): Game {
  const game = JSON.parse(raw) as Game;
  mutate?.(game);
  return game;
}

function scene(game: Game, id: string): SceneNode {
  const node = game.nodes.find((n) => n.id === id);
  if (node?.type !== "scene") throw new Error(`sahne yok: ${id}`);
  return node;
}

function option(game: Game, nodeId: string, optionId: string): ChoiceOption {
  const interaction = scene(game, nodeId).interaction;
  const found = interaction.type === "choice" ? interaction.options.find((o) => o.id === optionId) : undefined;
  if (!found) throw new Error(`seçenek yok: ${nodeId}/${optionId}`);
  return found;
}

const codes = (report: { findings: { code: string }[] }) => report.findings.map((f) => f.code);

describe("the sample game", () => {
  it("passes KK 3 and KK 2 without a single finding", () => {
    const kk3 = runKK3(sample());
    expect(kk3.findings).toEqual([]);
    const kk2 = runKK2(kk3.game!);
    expect(kk2.findings).toEqual([]);
    expect(kk2.stats).toMatchObject({ nodes: 13, scenes: 8, mainEndings: 4, midEndings: 1, truncated: false });
    expect(kk2.stats?.playScenes).toEqual({ min: 7, max: 7 });
  });

  it("is too small for the full-game targets", () => {
    const report = runKK2(sample(), { targets: TARGETS.full });
    expect(codes(report)).toEqual(["TARGET_NODES", "TARGET_LENGTH"]);
  });

  it("reaches every main ending in a seeded bot run, identically each time", () => {
    const index = buildIndex(sample());
    const first = simulate(index, { runs: 400, seed: 7 });
    expect(first).toEqual(simulate(index, { runs: 400, seed: 7 }));
    expect(first.stuck).toBe(0);
    expect(Object.values(first.endings).every((count) => count > 0)).toBe(true);
    expect(Object.values(first.endings).reduce((a, b) => a + b, 0)).toBe(400);
  });
});

describe("KK 3 rejects", () => {
  it("a misspelled field, pointing at the node and option", () => {
    const report = runKK3(
      sample((g) => {
        const broken = option(g, "n01_iskele", "al") as unknown as Record<string, unknown>;
        broken.efects = broken.effects;
        delete broken.effects;
      }),
    );
    expect(report.passed).toBe(false);
    expect(report.findings.every((f) => f.code === "SCHEMA" && f.node === "n01_iskele")).toBe(true);
    expect(report.findings.some((f) => f.path === "nodes[n01_iskele].interaction.options[al].effects")).toBe(true);
  });

  it("references to things that do not exist", () => {
    const report = runKK3(
      sample((g) => {
        option(g, "n01_iskele", "al").next = "n99_yok";
        option(g, "n01_iskele", "sor").effects.push({ type: "flag", flag: "olmayan_bayrak" });
        scene(g, "n03_telefon").beats.push({ type: "line", speaker: "kimse", text: "Alo?" });
      }),
    );
    expect(codes(report)).toEqual(["TARGET_MISSING", "FLAG_MISSING", "SPEAKER_MISSING"]);
  });

  it("an option that changes nothing and a fake branch", () => {
    const report = runKK3(
      sample((g) => {
        option(g, "n01_iskele", "al").effects = [];
        option(g, "n07_karar", "bekle").effects = [...option(g, "n07_karar", "yayimla").effects];
        option(g, "n07_karar", "bekle").next = option(g, "n07_karar", "yayimla").next;
      }),
    );
    expect(codes(report)).toEqual(["OPTION_NO_EFFECT", "FAKE_BRANCH"]);
  });

  it("an empty scene, unless it is a skeleton", () => {
    const empty = sample((g) => {
      scene(g, "n06_baskin").beats = [];
    });
    expect(codes(runKK3(empty))).toContain("EMPTY_BEATS");
    expect(codes(runKK3(empty, { skeleton: true }))).not.toContain("EMPTY_BEATS");
  });

  it("values outside a variable's range", () => {
    const report = runKK3(
      sample((g) => {
        option(g, "n01_iskele", "al").effects = [{ type: "set", var: "guven", to: 9 }];
      }),
    );
    expect(codes(report)).toEqual(["SET_OUT_OF_RANGE"]);
  });
});

describe("KK 2 rejects", () => {
  it("a dead end, with the choices that lead there", () => {
    const report = runKK2(
      sample((g) => {
        // Without having opened the envelope, both final options are now locked.
        option(g, "n07_karar", "bekle").requires = { type: "flag", flag: "zarfi_acti" };
      }),
    );
    const deadEnd = report.findings.find((f) => f.code === "DEAD_END");
    expect(deadEnd?.node).toBe("n07_karar");
    expect(deadEnd?.example?.[0]).toMatch(/^n01_iskele:/);
    expect(deadEnd?.example).not.toContain("n02_guverte:zarf");
  });

  it("an ending no playthrough can reach", () => {
    const report = runKK2(
      sample((g) => {
        const next = option(g, "n07_karar", "yayimla").next;
        if (typeof next === "string") throw new Error("koşullu çıkış bekleniyordu");
        next.cases[0]!.when = { type: "all", of: [{ type: "var", var: "cesaret", op: "gte", value: 5 }, { type: "var", var: "guven", op: "lte", value: 0 }, { type: "flag", flag: "kenani_sakladi" }] };
      }),
    );
    expect(codes(report)).toContain("ENDING_UNREACHABLE");
    expect(report.findings.find((f) => f.code === "ENDING_UNREACHABLE")?.node).toBe("e_manset");
  });

  it("a lock that never opens", () => {
    const report = runKK2(
      sample((g) => {
        option(g, "n05_takip", "emanet").requires = { type: "all", of: [{ type: "flag", flag: "sibele_soyledi" }, { type: "flag", flag: "sessiz_kaldi" }] };
      }),
    );
    expect(codes(report)).toEqual(["LOCK_NEVER_OPENS"]);
  });

  it("a planted flag that is never used, and a flag nobody sets", () => {
    const report = runKK2(
      sample((g) => {
        scene(g, "n05_takip").beats = scene(g, "n05_takip").beats.filter((b) => !b.when);
        g.state.flags.push({ id: "hayalet", label: "Kimsenin kaldırmadığı bayrak" });
        scene(g, "n07_karar").beats[0]!.when = { type: "flag", flag: "hayalet" };
      }),
    );
    expect(codes(report)).toEqual(expect.arrayContaining(["FLAG_NEVER_READ", "FLAG_NEVER_SET", "BEAT_NEVER_SHOWN"]));
  });

  it("a loop in the graph", () => {
    const report = runKK2(
      sample((g) => {
        const interaction = scene(g, "n06_yanasma").interaction;
        if (interaction.type === "continue") interaction.next = "n03_telefon";
      }),
    );
    expect(codes(report)).toContain("CYCLE");
  });

  it("an orphan node, reported once", () => {
    const report = runKK2(
      sample((g) => {
        option(g, "n05_takip", "at").next = "n06_yanasma";
      }),
    );
    expect(report.findings.filter((f) => f.node === "e_dalgalar").map((f) => f.code)).toEqual(["NODE_ORPHAN"]);
  });
});
