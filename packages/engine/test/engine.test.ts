import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Game } from "@oyun/schema";
import { buildIndex, codexFor, epiloguesFor, legalChoices, Session } from "../src";

const sample = Game.parse(JSON.parse(readFileSync(new URL("../../../games/son-sefer/game.json", import.meta.url), "utf8")));

function play(choices: string[]): Session {
  const session = new Session(buildIndex(sample));
  for (const choice of choices) session.choose(choice);
  return session;
}

describe("engine on the sample game", () => {
  it("starts in the first scene with initial values", () => {
    const session = play([]);
    expect(session.state.node).toBe("n01_iskele");
    expect(session.state.vars).toEqual({ guven: 2, cesaret: 1 });
    expect(session.view().choices.map((c) => c.id)).toEqual(["al", "sor"]);
  });

  it("applies effects and reports the pick's outcome", () => {
    const session = new Session(buildIndex(sample));
    const step = session.choose("sor");
    expect(step.to).toBe("n02_guverte");
    expect(step.state.vars.cesaret).toBe(2);
    expect(step.state.flags.soru_sordu).toBe(true);
    expect(step.outcome).toHaveLength(2);
  });

  it("shows conditional beats according to earlier choices", () => {
    const asked = play(["sor"]).view().beats.map((b) => b.text).join(" ");
    const silent = play(["al"]).view().beats.map((b) => b.text).join(" ");
    expect(asked).toContain("Gerisini zarf anlatır");
    expect(silent).toContain("Adımı bile sormadınız");
  });

  it("lets each spot be examined once and keeps the exit open", () => {
    const session = play(["al", "zarf"]);
    expect(session.state.node).toBe("n02_guverte");
    expect(session.state.flags.zarfi_acti).toBe(true);
    expect(session.view().choices.map((c) => c.id)).toEqual(["canta", "adam", "exit"]);
    expect(() => session.choose("zarf")).toThrow();
  });

  it("hides the timeout option but still allows it", () => {
    const session = play(["al", "exit"]);
    const current = session.view();
    expect(current.timer).toEqual({ seconds: 10, onTimeout: "sus" });
    expect(current.choices.find((c) => c.id === "sus")?.hidden).toBe(true);
    expect(legalChoices(current)).toContain("sus");
  });

  it("locks an option until its condition holds", () => {
    const low = play(["sor", "exit", "dogru", "kacamak"]);
    expect(low.view().choices.find((c) => c.id === "emanet")?.locked).toBe(true);
    expect(() => low.choose("emanet")).toThrow();

    const high = play(["al", "exit", "sus", "durust"]);
    expect(high.view().choices.find((c) => c.id === "emanet")?.locked).toBe(false);
  });

  it("clamps variables to their range", () => {
    const session = play(["al", "exit", "sus", "durust", "sakla"]);
    expect(session.state.vars.guven).toBe(5);
  });

  it("routes a delayed consequence through a conditional exit", () => {
    expect(play(["al", "exit", "dogru", "durust", "sakla"]).state.node).toBe("n06_baskin");
    expect(play(["al", "exit", "yalan", "durust", "sakla"]).state.node).toBe("n06_yanasma");
  });

  it("picks the ending from hidden variables", () => {
    expect(play(["al", "exit", "sus", "durust", "sakla", "continue", "bekle"]).state.node).toBe("e_ortak");
    expect(play(["sor", "exit", "dogru", "kacamak", "yuzles", "continue", "bekle"]).state.node).toBe("e_kayip");
    expect(play(["sor", "zarf", "exit", "yalan", "hirsli", "yuzles", "continue", "yayimla"]).state.node).toBe("e_manset");
    expect(play(["al", "zarf", "exit", "dogru", "durust", "sakla", "continue", "yayimla"]).state.node).toBe("e_taslak");
  });

  it("returns from a mid ending to its checkpoint with the earlier state", () => {
    const session = play(["al", "zarf", "exit", "yalan", "durust"]);
    const before = session.state;
    session.choose("at");
    expect(session.view().ending).toEqual({ kind: "mid", returnTo: "n05_takip" });
    expect(session.returnToCheckpoint()).toBe(true);
    expect(session.state).toEqual(before);
  });

  it("rewinds one step at a time", () => {
    const session = play(["al", "zarf"]);
    session.rewind();
    expect(session.state.flags.zarfi_acti).toBe(false);
    expect(session.nodePath()).toEqual(["n01_iskele", "n02_guverte"]);
  });

  it("selects epilogue cards and codex entries from the final state", () => {
    const session = play(["al", "zarf", "exit", "dogru", "durust", "sakla", "continue", "bekle"]);
    expect(epiloguesFor(session.index, session.state).map((e) => e.id)).toEqual([
      "ep_sibel_terfi",
      "ep_kenan_kapi",
      "ep_tarik_plaka",
    ]);
    expect(codexFor(session.index, session.state).map((e) => e.id)).toEqual(["cx_kenan", "cx_zarf", "cx_tarik"]);
  });
});
