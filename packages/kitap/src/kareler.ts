import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { collectSites, type Game } from "@oyun/schema";
import type { Run } from "./run";

/** One clip KK 5 looks at, through three frames: start, middle, end. */
export interface ClipFrames {
  node: string;
  shot: string;
  /** "klip": the shot's clip; "dudak": a lip-synced line spoken in that shot. */
  kind: "klip" | "dudak";
  /** For "dudak": the line, so the reviewer knows who should be speaking. */
  speaker?: string;
  text?: string;
  /** Paths relative to the run folder. */
  frames: string[];
}

export const FRAMES_DIR = "kk5/kareler";
export const FRAMES_INDEX = "kk5/kareler.json";

/** Where in the clip the three frames are taken. */
const AT = [0.1, 0.5, 0.95];

/**
 * Pulls three frames (10 %, 50 %, 95 % in) out of every clip with ffmpeg, so KK 5 can see face
 * drift, broken hands and melting objects without playing video. Writes `kk5/kareler.json`.
 * Outside `oyun/`: the frames never ship. Returns a note when there is nothing or no ffmpeg.
 */
export function extractFrames(run: Run, game: Game, ffmpeg = process.env.FFMPEG_BIN || "ffmpeg"): { clips: number; note?: string } {
  const assets = game.assets ?? {};
  const clips: { clip: Omit<ClipFrames, "frames">; asset: string }[] = [];
  for (const node of game.nodes) {
    for (const shot of node.visual?.shots ?? []) {
      if (shot.video && assets[shot.video]?.kind === "video") clips.push({ clip: { node: node.id, shot: shot.id, kind: "klip" }, asset: shot.video });
    }
  }
  const seen = new Set<string>();
  for (const { beat, site } of collectSites(game).beats) {
    if (beat.type !== "line" || !beat.lipsync || !site.node || assets[beat.lipsync.video]?.kind !== "video" || seen.has(beat.lipsync.video)) continue;
    seen.add(beat.lipsync.video);
    clips.push({ clip: { node: site.node, shot: beat.lipsync.shot, kind: "dudak", speaker: beat.speaker, text: beat.text }, asset: beat.lipsync.video });
  }
  if (clips.length === 0) return { clips: 0, note: "klip yok; kare çıkarılmadı" };
  if (spawnSync(ffmpeg, ["-version"], { stdio: "ignore", timeout: 15_000 }).status !== 0) {
    return { clips: 0, note: "ffmpeg bulunamadı; KK 5 klipleri karesiz denetleyemez (FFMPEG_BIN ile yol verilebilir)" };
  }

  rmSync(run.path(FRAMES_DIR), { recursive: true, force: true });
  const index: ClipFrames[] = [];
  for (const { clip, asset: assetId } of clips) {
    const asset = assets[assetId]!;
    // Clips cached before durations were stored: 3 s is the shortest clip, so every frame exists.
    const seconds = (asset.durationMs ?? 3000) / 1000;
    mkdirSync(run.path(FRAMES_DIR, clip.node), { recursive: true });
    const base = assetId.replace(/^vid\//, "").replace(/[^a-z0-9_-]+/gi, "-");
    const frames: string[] = [];
    AT.forEach((at, i) => {
      const rel = `${FRAMES_DIR}/${clip.node}/${base}-${i + 1}.jpg`;
      const out = run.path(rel);
      const done = spawnSync(
        ffmpeg,
        ["-y", "-loglevel", "error", "-ss", (seconds * at).toFixed(2), "-i", run.path("oyun", asset.src), "-frames:v", "1", "-vf", "scale=960:-2", "-q:v", "3", out],
        { stdio: "ignore", timeout: 60_000 },
      );
      if (done.status === 0 && (statSync(out, { throwIfNoEntry: false })?.size ?? 0) > 0) frames.push(rel);
    });
    index.push({ ...clip, frames });
  }
  run.write(FRAMES_INDEX, index);
  const missing = index.filter((c) => c.frames.length < AT.length).length;
  return { clips: index.length, ...(missing ? { note: `${missing} klipten kare çıkarılamadı` } : {}) };
}
