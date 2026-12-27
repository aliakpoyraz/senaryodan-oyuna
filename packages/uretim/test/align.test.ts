import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alignSpeech, createLipsyncProvider, defaultConfigDir, fillWorkflow, fitSpeech, lipsyncSettings, loadWorkflow, speakingFrames, speechSpan, spokenLine } from "../src";

const RATE = 16_000;
/** Room noise with a hum (a voice) between two moments. */
function room(seconds: number, from: number, to: number, loud = 0.3, noise = 0.004): Float32Array {
  return Float32Array.from({ length: seconds * RATE }, (_, i) => {
    const t = i / RATE;
    const voice = t >= from && t < to ? loud * Math.sin(2 * Math.PI * 180 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) : 0;
    return voice + noise * Math.sin(i * 12.9898);
  });
}

describe("speechSpan", () => {
  it("finds the voice in the room, and nothing in an empty one", () => {
    const span = speechSpan(room(5, 1.2, 3.4))!;
    expect(span.start).toBeCloseTo(1.2, 1);
    expect(span.end).toBeCloseTo(3.4, 1);
    expect(speechSpan(room(5, 0, 0))).toBeUndefined();
    expect(speechSpan(new Float32Array(RATE))).toBeUndefined();
  });

  it("keeps a line with a pause whole and leaves a far-off knock out", () => {
    const a = room(6, 0.5, 1.5);
    const b = room(6, 2.1, 3.2);
    const knock = room(6, 5.2, 5.3, 0.5);
    const span = speechSpan(a.map((x, i) => x + b[i]! + knock[i]!))!;
    expect(span.start).toBeCloseTo(0.5, 1);
    expect(span.end).toBeCloseTo(3.2, 1);
  });
});

describe("fitSpeech", () => {
  it("cuts and paces the clip so that both voices start and end together", () => {
    const fit = fitSpeech({ start: 1, end: 3.4 }, { start: 0.2, end: 2.2 });
    expect(fit.speed).toBeCloseTo(1.2);
    // The clip's moment 1.0 falls on 0.2 of the voice.
    expect((1 - fit.cut) / fit.speed).toBeCloseTo(0.2);
    expect(fit.wait).toBe(0);
  });

  it("waits when the clip speaks at once, never paces a face out of shape, and leaves a silent clip alone", () => {
    const early = fitSpeech({ start: 0, end: 2 }, { start: 0.5, end: 2.5 });
    expect(early).toEqual({ cut: 0, wait: 0.5, speed: 1 });
    expect(fitSpeech({ start: 0, end: 9 }, { start: 0, end: 1 }).speed).toBe(1.45);
    expect(fitSpeech(undefined, { start: 0.1, end: 1 })).toEqual({ cut: 0, wait: 0, speed: 1 });
  });
});

describe("spokenLine", () => {
  it("drops quotation marks and brackets and ends with one mark", () => {
    expect(spokenLine("“Kapıyı açma…”")).toBe("Kapıyı açma.");
    expect(spokenLine("Sen mi?! (güler)")).toBe("Sen mi?! güler.");
    expect(spokenLine("Bunu sen mi yaptın?!")).toBe("Bunu sen mi yaptın?");
    expect(spokenLine("Dur… gitme")).toBe("Dur... gitme.");
  });
});

const ffmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

describe.skipIf(!ffmpeg)("alignSpeech with ffmpeg", () => {
  let dir: string;
  const sh = (...args: string[]) => {
    const run = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { encoding: "utf8" });
    if (run.status !== 0) throw new Error(run.stderr);
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "hizala-"));
    // The picture turns white exactly while the clip "speaks" (1.0-3.4 s of 5).
    sh(
      "-f", "lavfi", "-i", "color=black:s=64x64:r=24:d=5,drawbox=t=fill:color=white:enable='between(t,1.0,3.4)'",
      "-f", "lavfi", "-i", "aevalsrc='0.002*sin(9000*t)+0.4*sin(1200*t)*between(t,1.0,3.4)':d=5:s=16000",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", join(dir, "klip.mp4"),
    );
    sh("-f", "lavfi", "-i", "aevalsrc='0.4*sin(1200*t)*between(t,0.3,2.3)':d=2.6:s=16000", join(dir, "ses.wav"));
    sh("-i", join(dir, "klip.mp4"), "-an", "-c:v", "copy", join(dir, "sessiz.mp4"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Mean brightness of each frame. */
  const frames = (file: string) => {
    const run = spawnSync("ffmpeg", ["-loglevel", "error", "-i", file, "-vf", "scale=1:1,format=gray", "-f", "rawvideo", "-"], { maxBuffer: 1 << 24 });
    return [...run.stdout];
  };

  it("lays the clip's speech over the voice's, at the voice's length and without its own sound", async () => {
    const out = join(dir, "hizali.mp4");
    const fit = await alignSpeech(join(dir, "klip.mp4"), join(dir, "ses.wav"), { seconds: 2.6, fps: 24, out });
    expect(fit.heard).toBe(true);
    expect(fit.speed).toBeCloseTo(1.2, 1);
    const light = frames(out);
    expect(light.length / 24).toBeCloseTo(2.6, 1);
    expect(light.findIndex((x) => x > 128) / 24).toBeCloseTo(0.3, 1);
    expect(light.findLastIndex((x) => x > 128) / 24).toBeCloseTo(2.3, 1);
    expect(String(spawnSync("ffmpeg", ["-i", out]).stderr)).not.toContain("Audio:");
  });

  it("only trims a clip in which nothing is heard, and holds a clip that ends too soon", async () => {
    const out = join(dir, "kisa.mp4");
    expect(await alignSpeech(join(dir, "sessiz.mp4"), join(dir, "ses.wav"), { seconds: 2.6, fps: 24, out })).toEqual({ cut: 0, wait: 0, speed: 1, heard: false });
    expect(frames(out).length / 24).toBeCloseTo(2.6, 1);
    await alignSpeech(join(dir, "sessiz.mp4"), join(dir, "ses.wav"), { seconds: 7, fps: 24, out });
    expect(frames(out).length / 24).toBeCloseTo(7, 1);
    expect(statSync(out).size).toBeGreaterThan(0);
  });
});

describe("the shipped speaking workflow (local MiniMax H3)", () => {
  const env = { COMFYUI_LIPSYNC_WORKFLOW: join(defaultConfigDir(), "comfyui", "minimax-h3-konusma.json") };

  it("speaks the words itself, on H3's frame grid, with the words in H3's dialogue tag", () => {
    const provider = createLipsyncProvider("comfyui", { env })!;
    expect(provider.speaks).toBe(true);
    expect(provider.takesAudio).toBe(false);
    expect(lipsyncSettings({ env })).toEqual({ settings: provider.settings, speaks: true });
    expect(speakingFrames(1.2, provider.settings)).toBe(124);
    expect((speakingFrames(6, provider.settings) - 5) % 17).toBe(0);
    expect(speakingFrames(30, provider.settings)).toBe(243);
    const filled = fillWorkflow(loadWorkflow(env.COMFYUI_LIPSYNC_WORKFLOW), {
      prompt: "A close-up. The old man (S1) says,", negative: "", seed: 1, width: 1344, height: 768, image: "a.png", frames: 124, fps: 24, line: "Kapıyı açma.",
    }) as Record<string, { inputs: Record<string, unknown> }>;
    expect(filled["6"]!.inputs.prompt).toContain("The old man (S1) says, <d>[Turkish] Kapıyı açma.</d>");
    expect(filled["6"]!.inputs).toMatchObject({ length: 124, width: 1344, height: 768 });
    expect(JSON.stringify(filled)).not.toContain("{{");
  });
});
