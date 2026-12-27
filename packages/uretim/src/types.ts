import type { Character } from "@oyun/schema";

/** Which provider fills each half. "threejs" and "browser" produce no files. */
export type ImageMode = "threejs" | "comfyui" | "api" | "minimax";
/** "auto": ElevenLabs when ELEVENLABS_API_KEY is set (spends credits), else the local Piper model. */
export type VoiceMode = "browser" | "say" | "elevenlabs" | "piper" | "auto";

export interface ImageRequest {
  /** Asset id, used for logs and temp file names. */
  id: string;
  prompt: string;
  negative?: string;
  width: number;
  height: number;
  seed?: number;
  /**
   * Absolute paths of reference images: the portraits of the characters in the shot, most
   * important first. A provider uses at most `maxReferences` of them.
   */
  references?: string[];
  /** Ids of the characters in the image, most important first (portrait: its character). Not part of the cache key. */
  characters?: string[];
  /** Absolute path without extension; the provider appends one. Defaults to a temp file. */
  outBase?: string;
}

export interface ImageResult {
  file: string;
  mime: string;
}

export interface ImageProvider {
  readonly name: string;
  /** How many `references` change the output (0: none; IPAdapter: 1; FLUX.2 klein: 2). */
  readonly maxReferences: number;
  /**
   * false: the provider knows the characters by `characters` (character LoRAs), not by pictures:
   * production writes no "the person in Picture 1" lead into the prompt. Default true.
   */
  readonly referenceImages?: boolean;
  /**
   * Everything besides the request that changes the output (model, workflow,
   * size snapping). Part of the content hash, so changing it invalidates the cache.
   */
  cacheKey(): string;
  generate(req: ImageRequest): Promise<ImageResult>;
}

/** Image-to-video: "none" makes no clips; the player animates the still itself. "minimax": MiniMax H3 API. */
export type VideoMode = "none" | "comfyui" | "minimax";

/**
 * Which shots get a clip. "all": every shot. "key": the first shot of every node (the moment a
 * scene opens) and every `motion: "full"` shot; the rest stay stills that the player moves
 * slowly itself. A clip takes minutes on 8 GB, so "key" cuts production to about a quarter.
 */
export type VideoScope = "all" | "key";

/** `node/shot` keys of the shots that get a clip under `scope`. */
export function clipShots(game: { nodes: readonly { id: string; visual?: { shots: readonly { id: string; motion?: string }[] } }[] }, scope: VideoScope): Set<string> {
  const out = new Set<string>();
  for (const node of game.nodes) {
    (node.visual?.shots ?? []).forEach((shot, i) => {
      if (scope === "all" || i === 0 || shot.motion === "full") out.add(`${node.id}/${shot.id}`);
    });
  }
  return out;
}

/** Clip settings a video workflow is tuned for; read from its `_defaults` key. */
export interface VideoSettings {
  /** Final size. Two-stage workflows (LTX) sample at half of it first (`{{base_width}}`). */
  width: number;
  height: number;
  /** Default frame count; clips are sized per shot, this is the fallback and the rate's unit. */
  frames: number;
  fps: number;
  negative: string;
  /** Frame counts the model accepts are `step·n + frameOffset` (Wan: 4n+1, LTX: 8n+1, MiniMax H3: 17n+5). */
  frameStep: number;
  /** Default 1. */
  frameOffset?: number;
  /** Shortest clip the model is trained for, in frames (MiniMax H3: 124, ~5 s). Default: no minimum beyond 3 s. */
  minFrames?: number;
  /** Longest clip the workflow is tuned for, in frames. */
  maxFrames: number;
  /** Seconds one clip of `frames` frames takes on the target GPU, for estimates. */
  clipSeconds?: number;
  /** The workflow puts generated sound (ambience) into the clip. */
  audio: boolean;
}

export interface VideoRequest {
  id: string;
  /** Absolute path of the first frame (the shot's still). */
  image: string;
  /** Lip-sync workflows: absolute path of the line's voice file, and its length in seconds. */
  audio?: string;
  duration?: number;
  /** Lip-sync: the words of the line, for providers that make the speech themselves (MiniMax H3). */
  line?: string;
  prompt: string;
  negative?: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  seed?: number;
  outBase?: string;
}

export interface VideoResult {
  file: string;
  mime: string;
}

export interface VideoProvider {
  readonly name: string;
  /** The settings the workflow file is tuned for. */
  readonly settings: VideoSettings;
  /** Lip-sync providers: `generate` needs the line's voice file (`audio`, `duration`). */
  readonly takesAudio?: boolean;
  /**
   * Lip-sync providers that make the speech themselves from the words (`line`), at their own pace:
   * the clip is then fitted to the voice file (`alignSpeech`).
   */
  readonly speaks?: boolean;
  cacheKey(): string;
  generate(req: VideoRequest): Promise<VideoResult>;
}

/** Same shape as `Character.voice`; the narrator comes from `sesler.json`. */
export type VoiceSpec = NonNullable<Character["voice"]>;

export interface VoiceRequest {
  id: string;
  text: string;
  voice: VoiceSpec;
  /** Character id, or "narrator"; lets the profile map key on ids too. */
  speaker?: string;
  emotion?: string;
  /** Audio tags ("[whispers]") for providers that read them; others ignore it. */
  tag?: string;
  outBase?: string;
}

/** A voice the game needs, with sample text in its own words (for providers that design voices). */
export interface VoiceCast {
  /** Character id, or "narrator". */
  speaker: string;
  voice: VoiceSpec;
  /** Lines this voice speaks in the game, longest first. */
  samples: string[];
}

export interface VoiceResult {
  file: string;
  durationMs: number;
}

export interface VoiceProvider {
  readonly name: string;
  /**
   * Runs once before any `speak`: e.g. designs a voice for every speaker that has none yet and
   * keeps it in `<gameDir>/assets/`, so the whole game keeps the same voices across runs.
   */
  prepare?(cast: VoiceCast[], gameDir: string): Promise<void>;
  /** Concrete settings this request would be spoken with (voice id, rate, model). */
  cacheKey(req: VoiceRequest): Promise<string> | string;
  speak(req: VoiceRequest): Promise<VoiceResult>;
}

export interface Finding {
  code: string;
  severity: "error" | "warn";
  message: string;
  node?: string;
  path?: string;
}

export interface ProductionReport {
  passed: boolean;
  findings: Finding[];
}
