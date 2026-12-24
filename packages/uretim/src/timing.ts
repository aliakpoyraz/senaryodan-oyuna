import type { Beat, GameNode } from "@oyun/schema";
import type { VideoSettings } from "./types";

/**
 * Turkish narration runs at about 14-15 characters a second; 13 plus a short pause per beat
 * keeps the estimate a little long, so a clip rarely ends before its shot does.
 */
const CHARS_PER_SECOND = 13;
const BEAT_PAUSE_SECONDS = 0.6;

/** A clip shorter than this looks like a glitch; a shot on screen that briefly still gets it. */
export const MIN_CLIP_SECONDS = 3;
/** LTX 2.5 is tuned for clips up to 10 s; longer shots hold the last frame with a slow drift. */
export const MAX_CLIP_SECONDS = 10;

/** How long a beat stays on screen when spoken, estimated from its text alone. */
export function speechSeconds(text: string): number {
  return text.replace(/\s+/g, " ").trim().length / CHARS_PER_SECOND + BEAT_PAUSE_SECONDS;
}

interface ShotBeat {
  beat: Beat;
  /** The shot on screen while the beat plays. */
  shot: string | undefined;
}

/**
 * The shot on screen for every beat of a node, the way the player switches them: the first
 * shot until a beat names another. Outcome and spot beats continue from the shot the node's
 * own beats ended on. Conditions are ignored: every beat counts.
 */
export function beatShots(node: GameNode): { main: ShotBeat[]; branches: ShotBeat[][] } {
  const shots = node.visual?.shots ?? [];
  const ids = new Set(shots.map((s) => s.id));
  const walk = (beats: readonly Beat[], start: string | undefined): { list: ShotBeat[]; end: string | undefined } => {
    let current = start;
    const list = beats.map((beat) => {
      if (beat.shot && ids.has(beat.shot)) current = beat.shot;
      return { beat, shot: current };
    });
    return { list, end: current };
  };
  const main = walk(node.beats, shots[0]?.id);
  const branches: ShotBeat[][] = [];
  if (node.type === "scene") {
    const i = node.interaction;
    const lists =
      i.type === "choice" ? i.options.map((o) => o.outcome ?? [])
      : i.type === "freeText" ? i.intents.map((o) => o.outcome ?? [])
      : i.type === "explore" ? i.spots.map((s) => s.beats)
      : [];
    for (const beats of lists) if (beats.length) branches.push(walk(beats, main.end).list);
  }
  return { main: main.list, branches };
}

/**
 * Seconds each shot of a node stays on screen, estimated from the text: the node's own beats,
 * plus the longest outcome or spot for the shots those branches show.
 */
export function shotSeconds(node: GameNode): Map<string, number> {
  const out = new Map<string, number>((node.visual?.shots ?? []).map((s) => [s.id, 0]));
  const add = (list: ShotBeat[], into: Map<string, number>) => {
    for (const { beat, shot } of list) if (shot) into.set(shot, (into.get(shot) ?? 0) + speechSeconds(beat.text));
  };
  const { main, branches } = beatShots(node);
  add(main, out);
  const longest = new Map<string, number>();
  for (const list of branches) {
    const one = new Map<string, number>();
    add(list, one);
    for (const [shot, s] of one) longest.set(shot, Math.max(longest.get(shot) ?? 0, s));
  }
  for (const [shot, s] of longest) out.set(shot, (out.get(shot) ?? 0) + s);
  return out;
}

/**
 * Frames for a clip of about `seconds`: whole seconds (so a small text edit rarely changes the
 * clip), at least `MIN_CLIP_SECONDS`, at most the workflow's longest and `maxSeconds`, rounded
 * up to the frame count the model takes (`step·n + 1`).
 */
export function clipFrames(seconds: number, v: Pick<VideoSettings, "fps" | "frameStep" | "maxFrames" | "frameOffset" | "minFrames">, maxSeconds = MAX_CLIP_SECONDS): number {
  const whole = Math.min(maxSeconds, Math.max(MIN_CLIP_SECONDS, Math.ceil(seconds)));
  // Frame counts are offset + step·n: 1 for Wan and LTX, 5 for MiniMax H3 (whose clip is offset frames longer than step·n).
  const offset = v.frameOffset ?? 1;
  const grid = (n: number) => offset + Math.ceil(Math.max(0, n - offset) / v.frameStep) * v.frameStep;
  const frames = grid(1 + whole * v.fps);
  const max = offset + Math.floor((v.maxFrames - offset) / v.frameStep) * v.frameStep;
  return Math.min(Math.max(frames, v.minFrames ? grid(v.minFrames) : 0), max);
}

/**
 * Frames for a lip-sync clip of a line `seconds` long, as the official LTX audio-to-video graph
 * counts them (1 + ⌊s·fps/step⌋·step): never longer than the voice.
 */
export function lipsyncFrames(seconds: number, v: Pick<VideoSettings, "fps" | "frameStep">): number {
  return 1 + Math.max(1, Math.floor((seconds * v.fps) / v.frameStep)) * v.frameStep;
}
