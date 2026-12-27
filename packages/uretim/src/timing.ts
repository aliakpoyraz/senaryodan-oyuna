import { nodeShots, speechSeconds, type GameNode, type ShotBeat } from "@oyun/schema";
import type { VideoSettings } from "./types";

/** A clip shorter than this looks like a glitch; a shot on screen that briefly still gets it. */
export const MIN_CLIP_SECONDS = 3;
/** LTX 2.5 is tuned for clips up to 10 s; longer shots hold the last frame with a slow drift. */
export const MAX_CLIP_SECONDS = 10;

/** The shot on screen for every beat (see `nodeShots`), with the branches as plain lists. */
export function beatShots(node: GameNode): { main: ShotBeat[]; branches: ShotBeat[][] } {
  const { main, branches } = nodeShots(node);
  return { main, branches: branches.map((b) => b.list) };
}

/**
 * Seconds each shot's own clip plays, estimated from the text: the node's own beats, plus the
 * longest outcome or spot for the shots those branches show. `lips` tells which beats have a clip
 * of their own (the line being spoken): from such a beat on, the shot holds that clip, so a shot
 * that only ever opens on spoken lines gets 0 and needs no clip.
 */
export function shotSeconds(node: GameNode, lips: (at: ShotBeat) => boolean = () => false): Map<string, number> {
  const out = new Map<string, number>((node.visual?.shots ?? []).map((s) => [s.id, 0]));
  // A branch opens on the shot the scene was left on, which stays as it is until the shot changes.
  const add = (list: ShotBeat[], into: Map<string, number>, before?: string, spoken = false): boolean => {
    for (const at of list) {
      const { beat, shot } = at;
      if (shot !== before) spoken = false;
      before = shot;
      if (lips(at)) spoken = true;
      if (shot && !spoken) into.set(shot, (into.get(shot) ?? 0) + speechSeconds(beat.text));
    }
    return spoken;
  };
  const { main, branches } = beatShots(node);
  const spoken = add(main, out);
  const longest = new Map<string, number>();
  for (const list of branches) {
    const one = new Map<string, number>();
    add(list, one, main.at(-1)?.shot, spoken);
    for (const [shot, s] of one) longest.set(shot, Math.max(longest.get(shot) ?? 0, s));
  }
  for (const [shot, s] of longest) out.set(shot, (out.get(shot) ?? 0) + s);
  return out;
}

/** Shots on screen only while their person speaks a clip of its own: a clip of the shot would never be seen. */
export function spokenShots(node: GameNode, lips: (at: ShotBeat) => boolean): Set<string> {
  const seconds = shotSeconds(node, lips);
  const { main, branches } = beatShots(node);
  return new Set([...main, ...branches.flat()].flatMap(({ shot }) => (shot && seconds.get(shot) === 0 ? [shot] : [])));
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

/** Frame counts above `frames` a clip of the same shot may have been made with. */
export function longerClips(frames: number, v: Pick<VideoSettings, "frameStep" | "maxFrames">): number[] {
  const out: number[] = [];
  for (let n = frames + v.frameStep; n <= v.maxFrames; n += v.frameStep) out.push(n);
  return out;
}

/**
 * Frames for a lip-sync clip of a line `seconds` long, as the official LTX audio-to-video graph
 * counts them (1 + ⌊s·fps/step⌋·step): never longer than the voice.
 */
export function lipsyncFrames(seconds: number, v: Pick<VideoSettings, "fps" | "frameStep">): number {
  return 1 + Math.max(1, Math.floor((seconds * v.fps) / v.frameStep)) * v.frameStep;
}

/**
 * Frames for a clip in which the model speaks a line of `seconds` itself: room for the line and a
 * breath around it; `alignSpeech` cuts it to the voice afterwards.
 */
export function speakingFrames(seconds: number, v: Parameters<typeof clipFrames>[1]): number {
  return clipFrames(seconds + 0.6, v, (v.maxFrames - 1) / v.fps);
}
