import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildIndex } from "@oyun/engine";
import type { ChoiceOption, Game, SceneNode } from "@oyun/schema";
import { checkEndingShares, ENDING_SHARE, runKK2, runKK3, simulate, TARGETS } from "../src";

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

describe("ending distribution gate", () => {
  it("passes the sample: every main ending between the shared bounds", () => {
    const sim = simulate(buildIndex(sample()), { runs: ENDING_SHARE.runs, seed: 1 });
    expect(checkEndingShares(sim)).toEqual([]);
  });

  it("fails a reachable but rare ending and one that swallows the rest", () => {
    const game = sample((g) => {
      // Waiting now always ends with the partner; the scoop needs a rare mix.
      const bekle = option(g, "n07_karar", "bekle");
      bekle.next = "e_ortak";
      const yayimla = option(g, "n07_karar", "yayimla");
      if (typeof yayimla.next === "string") throw new Error("yayimla");
      yayimla.next.cases[0]!.when = { type: "all", of: [{ type: "var", var: "cesaret", op: "gte", value: 5 }, { type: "flag", flag: "kenani_sakladi" }] };
    });
    const kk2 = runKK2(game);
    expect(codes(kk2)).toContain("NODE_ORPHAN"); // nothing leads to e_kayip any more
    const findings = checkEndingShares(simulate(buildIndex(game), { runs: ENDING_SHARE.runs, seed: 1 }));
    expect(findings.map((f) => [f.code, f.node])).toEqual([
      ["ENDING_RARE", "e_manset"],
      ["ENDING_DOMINANT", "e_ortak"],
      ["ENDING_NEVER", "e_kayip"],
    ]);
  });

  it("fails states where every option falls into a mid ending, even with a healthy distribution", () => {
    const game = sample((g) => {
      // A timid, untrusted reporter now bounces off the decision forever.
      const dalgalar = g.nodes.find((n) => n.id === "e_dalgalar");
      if (dalgalar?.type !== "ending") throw new Error("e_dalgalar");
      g.nodes.push({ ...dalgalar, id: "e_tereddut", returnTo: "n07_karar" });
      for (const id of ["yayimla", "bekle"]) {
        const next = option(g, "n07_karar", id).next;
        if (typeof next === "string") throw new Error(id);
        next.else = "e_tereddut";
      }
    });
    const sim = simulate(buildIndex(game), { runs: ENDING_SHARE.runs, seed: 1 });
    expect(sim.stuck).toBeGreaterThan(0);
    expect(sim.stuckAt).toEqual({ n07_karar: sim.stuck });
    expect(checkEndingShares(sim).map((f) => [f.code, f.node])).toContainEqual(["ENDING_STUCK", "n07_karar"]);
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
    expect(report.findings.filter((f) => f.severity === "error").map((f) => f.code)).toEqual(["OPTION_NO_EFFECT", "FAKE_BRANCH"]);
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

describe("KK 3 personal text", () => {
  it("an undefined placeholder, a suffix and a malformed one", () => {
    const report = runKK3(
      sample((g) => {
        scene(g, "n06_baskin").beats[0]!.text = "{isim} iskeleye bakıyor.";
        scene(g, "n06_baskin").beats[1]!.text = "{ad|in} sesi titriyor.";
        scene(g, "n06_baskin").beats[4]!.text = "{Ad} halatı tutuyor.";
      }),
    );
    expect(codes(report)).toEqual(["PLACEHOLDER_UNKNOWN", "PLACEHOLDER_SUFFIX", "PLACEHOLDER_BAD"]);
    expect(report.findings[0]!.path).toBe("nodes[n06_baskin].beats[0].text");
  });

  it("a default longer than its limit", () => {
    const report = runKK3(
      sample((g) => {
        g.personal!.slots[0]!.maxLength = 3;
      }),
    );
    expect(codes(report)).toEqual(["SLOT_DEFAULT_LONG"]);
  });

  it("a voiced beat that says the player's name", () => {
    const report = runKK3(
      sample((g) => {
        scene(g, "n01_iskele").beats[2]!.voice = "ses/n01_2";
      }),
    );
    expect(codes(report)).toEqual(["PLACEHOLDER_VOICE"]);
  });

  it("an echo of a scene that takes no free text, and one without a fallback", () => {
    const report = runKK3(
      sample((g) => {
        scene(g, "n06_baskin").beats[0]!.text = "Aklında {soz.n03_telefon|bir ses} var.";
        scene(g, "n06_yanasma").beats[0]!.text = "{soz.n04_guven} Karaköy boş.";
      }),
    );
    expect(codes(report)).toEqual(["ECHO_TARGET", "ECHO_FALLBACK"]);
  });

  it("a quote the structure asked for but the writer left out", () => {
    const report = runKK3(
      sample((g) => {
        const beats = scene(g, "n07_karar").beats;
        scene(g, "n07_karar").beats = beats.filter((b) => !b.text.includes("{soz."));
      }),
    );
    expect(codes(report)).toEqual(["QUOTE_MISSING", "ECHO_UNUSED"]);
    expect(report.findings[0]!.node).toBe("n07_karar");
  });

  it("in a skeleton, a free-text answer no node quotes", () => {
    const report = runKK3(
      sample((g) => {
        delete scene(g, "n07_karar").quotes;
      }),
      { skeleton: true },
    );
    expect(codes(report)).toEqual(["QUOTE_NONE"]);
  });

  it("an act without a remember notice, sent to a scene that can carry one", () => {
    const report = runKK3(
      sample((g) => {
        delete option(g, "n07_karar", "bekle").remember;
      }),
    );
    expect(codes(report)).toEqual(["REMEMBER_ACT"]);
    expect(report.findings[0]).toMatchObject({ severity: "error", node: "n07_karar" });
  });

  it("only warns when an act has nowhere to put one", () => {
    const report = runKK3(
      sample((g) => {
        for (const id of ["n06_baskin", "n06_yanasma"]) scene(g, id).act = 3;
        scene(g, "n07_karar").act = 2;
      }),
    );
    expect(report.findings).toMatchObject([{ code: "REMEMBER_ACT", severity: "warn" }]);
    expect(report.passed).toBe(true);
  });
});

describe("KK 3 warns", () => {
  const twoWays = (g: Game) => {
    const bekle = option(g, "n07_karar", "bekle");
    if (typeof bekle.next === "string") throw new Error("bekle");
    bekle.next.else = "e_taslak";
    g.nodes.find((n) => n.id === "e_taslak")!.beats.forEach((b) => delete b.when);
  };
  const undistinguished = (game: Game, skeleton = false) =>
    runKK3(game, { skeleton }).findings.filter((f) => f.code === "ENDING_UNDISTINGUISHED").map((f) => f.node);

  it("about an ending two choices enter with nothing to tell them apart, even in a skeleton", () => {
    const game = sample(twoWays);
    expect(undistinguished(game)).toEqual(["e_taslak"]);
    expect(undistinguished(game, true)).toEqual(["e_taslak"]);
  });

  it("about an ending whose text ignores the flag that tells the choices apart", () => {
    const game = sample((g) => {
      twoWays(g);
      option(g, "n07_karar", "bekle").effects.push({ type: "flag", flag: "sessiz_kaldi" });
    });
    expect(undistinguished(game, true)).toEqual([]);
    expect(undistinguished(game)).toEqual(["e_taslak"]);
    game.nodes.find((n) => n.id === "e_taslak")!.beats[0]!.when = { type: "flag", flag: "sessiz_kaldi" };
    expect(undistinguished(game)).toEqual([]);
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

describe("explore spots with a visual plan", () => {
  it("warns about a spot that switches to no shot (the picture would stay the same)", () => {
    const game = sample((g) => {
      const n = scene(g, "n02_guverte");
      n.visual = { ...n.visual, shots: [{ id: "guverte_genel", description: "Güverte." }, { id: "zarf_yakin", description: "Zarf yakından." }] } as SceneNode["visual"];
      const i = n.interaction;
      if (i.type === "explore") i.spots[0]!.beats[0]!.shot = "zarf_yakin";
    });
    const report = runKK3(game);
    const found = report.findings.filter((f) => f.code === "SPOT_NO_SHOT");
    expect(found.map((f) => f.path)).toEqual([expect.stringMatching(/spots\[canta\]$/), expect.stringMatching(/spots\[adam\]$/)]);
    expect(found.every((f) => f.severity === "warn")).toBe(true);
  });
});

