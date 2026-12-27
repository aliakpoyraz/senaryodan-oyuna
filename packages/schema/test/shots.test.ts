import { describe, expect, it } from "vitest";
import type { Beat, GameNode, Shot } from "../src";
import { nodeShots, shotForBeat, speakerShot, speechSeconds } from "../src";

const shot = (id: string, framing: Shot["framing"], ...characters: string[]): Shot => ({ id, description: id, framing, characters });
const shots = [shot("genis", "wide"), shot("ikili", "medium", "kenan", "defne"), shot("kenan", "close", "kenan"), shot("defne", "close", "defne"), shot("uzak", "wide", "selim")];
const line = (speaker: string, more: Partial<Beat> = {}) => ({ type: "line", speaker, text: "Söz.", ...more }) as Beat;
const tell = (more: Partial<Beat> = {}) => ({ type: "narration", text: "Anlatım.", ...more }) as Beat;

describe("shots of the beats", () => {
  it("moves a line without a shot of its own to the speaker's face", () => {
    expect(speakerShot(shots, "kenan")).toBe("kenan");
    expect(shotForBeat(shots, line("kenan"), "genis")).toBe("kenan");
    expect(shotForBeat(shots, line("defne"), "kenan")).toBe("defne");
    // Already in the picture: no cut for the sake of a cut.
    expect(shotForBeat(shots, line("defne"), "ikili")).toBe("ikili");
  });

  it("keeps what the plan says, and the picture when the speaker has no face in it", () => {
    expect(shotForBeat(shots, line("kenan", { shot: "defne" }), "genis")).toBe("defne");
    expect(shotForBeat(shots, line("kenan", { lipsync: { video: "v", shot: "ikili" } }), "genis")).toBe("ikili");
    expect(shotForBeat(shots, line("kenan", { shot: "yok" }), "genis")).toBe("kenan");
    expect(shotForBeat(shots, line("selim"), "ikili")).toBe("ikili");
    expect(shotForBeat(shots, tell(), "defne")).toBe("defne");
  });

  it("walks a node's beats and starts each branch from the shot the scene ended on", () => {
    const node = {
      type: "scene", id: "n", title: "N", act: 1, location: "l", tension: 1, visual: { shots },
      beats: [tell(), line("kenan"), tell(), line("defne")],
      interaction: { type: "choice", options: [{ id: "a", text: "A", effects: [], next: "x", outcome: [tell(), line("kenan")] }, { id: "b", text: "B", effects: [], next: "x" }] },
    } as unknown as GameNode;
    const { main, branches } = nodeShots(node);
    expect(main.map((b) => b.shot)).toEqual(["genis", "kenan", "kenan", "defne"]);
    expect(branches.map((b) => [b.id, b.list.map((x) => x.shot)])).toEqual([["a", ["defne", "kenan"]]]);
  });

  it("estimates speech from the text", () => {
    expect(speechSeconds("Kapıyı açma.")).toBeGreaterThan(1);
    expect(speechSeconds("a".repeat(130))).toBeCloseTo(10.6);
  });
});
