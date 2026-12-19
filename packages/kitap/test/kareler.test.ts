import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Game } from "@oyun/schema";
import { extractFrames, FRAMES_INDEX, type ClipFrames } from "../src/kareler";
import { Run } from "../src/run";

const sample = JSON.parse(readFileSync(new URL("../../../games/son-sefer/game.json", import.meta.url), "utf8")) as Game;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A stand-in ffmpeg: logs its arguments and writes a non-empty file to its last one. */
function fakeFfmpeg(dir: string): { bin: string; log: string } {
  const bin = join(dir, "ffmpeg");
  const log = join(dir, "ffmpeg.log");
  writeFileSync(bin, `#!/bin/sh\n[ "$1" = "-version" ] && exit 0\nfor a; do last=$a; done\necho "$@" >> "${log}"\nprintf jpg > "$last"\n`);
  chmodSync(bin, 0o755);
  return { bin, log };
}

function gameWithClips(): Game {
  const game = structuredClone(sample);
  const node = game.nodes.find((n) => n.beats.some((b) => b.type === "line"))!;
  node.visual = { ...node.visual, shots: [{ id: "yakin", description: "Yakın.", framing: "close", prompt: "a face", video: "vid/shot/a/b" }] };
  const line = node.beats.find((b) => b.type === "line")!;
  if (line.type === "line") line.lipsync = { video: "vid/lip/a/b1", shot: "yakin" };
  game.assets = {
    ...game.assets,
    "vid/shot/a/b": { kind: "video", src: "assets/vid/shot/a/b.1.mp4", hash: "1", durationMs: 8000 },
    "vid/lip/a/b1": { kind: "video", src: "assets/vid/lip/a/b1.2.mp4", hash: "2" },
  };
  return game;
}

describe.skipIf(process.platform === "win32")("kk5 frames", () => {
  it("takes three frames from every shot clip and lip-sync clip", () => {
    const dir = mkdtempSync(join(tmpdir(), "kareler-"));
    dirs.push(dir);
    const run = new Run(dir);
    const ffmpeg = fakeFfmpeg(dir);
    const out = extractFrames(run, gameWithClips(), ffmpeg.bin);
    expect(out).toEqual({ clips: 2 });

    const index = run.read(FRAMES_INDEX) as ClipFrames[];
    expect(index.map((c) => c.kind)).toEqual(["klip", "dudak"]);
    expect(index[1]!.speaker).toBeTruthy();
    expect(index[0]!.frames).toEqual([1, 2, 3].map((i) => `kk5/kareler/${index[0]!.node}/shot-a-b-${i}.jpg`));
    // Seek points: 10 %, 50 %, 95 % of the stored duration; 3 s when none was stored.
    const seeks = readFileSync(ffmpeg.log, "utf8").trim().split("\n").map((l) => l.split(" ")[4]);
    expect(seeks).toEqual(["0.80", "4.00", "7.60", "0.30", "1.50", "2.85"]);
  });

  it("says so when there are no clips or no ffmpeg", () => {
    const dir = mkdtempSync(join(tmpdir(), "kareler-"));
    dirs.push(dir);
    const run = new Run(dir);
    expect(extractFrames(run, sample, fakeFfmpeg(dir).bin).note).toMatch(/klip yok/);
    expect(extractFrames(run, gameWithClips(), join(dir, "yok")).note).toMatch(/ffmpeg bulunamadı/);
  });
});
