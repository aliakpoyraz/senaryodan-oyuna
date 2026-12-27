import { readFileSync, renameSync, rmSync } from "node:fs";
import { extname } from "node:path";
import { runCommand, type CommandRunner } from "./util";

/** Where somebody speaks in a recording, in seconds. */
export interface Span {
  start: number;
  end: number;
}

const RATE = 16_000;
const WINDOW = 0.02;
/** A pause longer than this ends the line: what comes after it is another sound. */
const PAUSE = 0.9;
/** Faster or slower than this and the face no longer looks like a person talking. */
const SPEED = { min: 0.7, max: 1.45 };

/**
 * The spoken part of a recording (mono samples, -1..1): the loud stretch that stands out from the
 * room around it. `undefined` when nothing does.
 */
export function speechSpan(samples: Float32Array, rate = RATE): Span | undefined {
  const size = Math.round(rate * WINDOW);
  const levels: number[] = [];
  for (let i = 0; i + size <= samples.length; i += size) {
    let sum = 0;
    for (let j = i; j < i + size; j++) sum += samples[j]! ** 2;
    levels.push(Math.max(-70, 10 * Math.log10(sum / size + 1e-12)));
  }
  if (levels.length < 5) return undefined;
  const sorted = [...levels].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  const floor = at(0.05);
  const peak = at(0.97);
  if (peak < -50 || peak - floor < 8) return undefined;
  const threshold = floor + 0.4 * (peak - floor);

  const spans: Span[] = [];
  let loud = 0;
  levels.forEach((level, i) => {
    if (level < threshold) return;
    const last = spans.at(-1);
    if (last && i * WINDOW - last.end <= PAUSE) last.end = (i + 1) * WINDOW;
    else spans.push({ start: i * WINDOW, end: (i + 1) * WINDOW });
    loud++;
  });
  if (loud * WINDOW < 0.12) return undefined;
  return spans.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
}

/** How a clip is cut and paced so that its mouth moves while the voice speaks. */
export interface Fit {
  /** Seconds cut from the clip's start. */
  cut: number;
  /** Seconds the first frame waits. */
  wait: number;
  /** Above 1 the clip plays faster. */
  speed: number;
}

export function fitSpeech(clip: Span | undefined, voice: Span | undefined): Fit {
  // Nothing heard in the clip (or no sound in it): it runs from its start, as it is.
  if (!clip || !voice) return { cut: 0, wait: 0, speed: 1 };
  const speed = Math.min(SPEED.max, Math.max(SPEED.min, (clip.end - clip.start) / Math.max(0.1, voice.end - voice.start)));
  const cut = clip.start - voice.start * speed;
  return cut >= 0 ? { cut, wait: 0, speed } : { cut: 0, wait: -cut / speed, speed };
}

export interface AlignOptions {
  /** Length of the voice file, the length the clip gets. */
  seconds: number;
  fps: number;
  /** Where the fitted clip is written. */
  out: string;
  ffmpeg?: string;
  runner?: CommandRunner;
}

/**
 * Lays a clip in which the model spoke the line itself over the voice the game plays: the model
 * says the same words at its own moment and pace, so the clip is cut, paced and trimmed until its
 * speech falls on the voice's. The clip loses its own sound: the game plays the voice file.
 */
export async function alignSpeech(clip: string, voice: string, o: AlignOptions): Promise<Fit & { heard: boolean }> {
  const ffmpeg = o.ffmpeg || "ffmpeg";
  const run = o.runner ?? runCommand;
  const listen = async (file: string, tag: string): Promise<Span | undefined> => {
    const pcm = `${o.out}.${tag}.pcm`;
    try {
      await run(ffmpeg, ["-y", "-loglevel", "error", "-i", file, "-map", "0:a:0", "-ac", "1", "-ar", String(RATE), "-f", "s16le", pcm], { timeoutMs: 60_000 });
      const raw = readFileSync(pcm);
      const samples = new Float32Array(Math.floor(raw.length / 2));
      for (let i = 0; i < samples.length; i++) samples[i] = raw.readInt16LE(i * 2) / 32768;
      return speechSpan(samples);
    } catch (error) {
      if (tag === "ses" || /ENOENT/.test(String(error))) throw error;
      // A clip without a sound track.
      return undefined;
    } finally {
      rmSync(pcm, { force: true });
    }
  };
  const spoken = await listen(voice, "ses");
  const mouthed = await listen(clip, "klip");
  const fit = fitSpeech(mouthed, spoken);
  const tmp = `${o.out}.hizali${extname(o.out)}`;
  const filter = [
    `trim=start=${fit.cut.toFixed(3)}`,
    `setpts=(PTS-STARTPTS)/${fit.speed.toFixed(4)}`,
    `fps=${o.fps}`,
    // The last frame waits for the end of the voice when the clip runs out before it.
    `tpad=start_mode=clone:start_duration=${fit.wait.toFixed(3)}:stop_mode=clone:stop_duration=${o.seconds.toFixed(3)}`,
  ].join(",");
  try {
    await run(
      ffmpeg,
      ["-y", "-loglevel", "error", "-i", clip, "-an", "-vf", filter, "-t", o.seconds.toFixed(3), "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", tmp],
      { timeoutMs: 5 * 60_000 },
    );
    renameSync(tmp, o.out);
  } finally {
    rmSync(tmp, { force: true });
  }
  return { ...fit, heard: !!mouthed };
}

/**
 * The line as a speaking model should read it: no quotation marks or brackets (they come out as
 * captions), one mark at the end.
 */
export function spokenLine(text: string): string {
  const words = text
    .replace(/[“”„"«»()[\]{}<>*_]/g, "")
    .replace(/…|\.{2,}/g, "...")
    .replace(/\s+/g, " ")
    .trim();
  const end = /[.!?,;:\s-]+$/.exec(words)?.[0] ?? "";
  const mark = end.includes("?") ? "?" : end.includes("!") ? "!" : ".";
  return `${words.slice(0, words.length - end.length)}${mark}`;
}
