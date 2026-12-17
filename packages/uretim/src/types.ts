import type { Character } from "@oyun/schema";

/** Which provider fills each half. "threejs" and "browser" produce no files. */
export type ImageMode = "threejs" | "comfyui" | "api";
export type VoiceMode = "browser" | "say" | "elevenlabs" | "piper";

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
   * Everything besides the request that changes the output (model, workflow,
   * size snapping). Part of the content hash, so changing it invalidates the cache.
   */
  cacheKey(): string;
  generate(req: ImageRequest): Promise<ImageResult>;
}

/** Image-to-video: "none" makes no clips; the player animates the still itself. */
export type VideoMode = "none" | "comfyui";

/** Clip settings a video workflow is tuned for; read from its `_defaults` key. */
export interface VideoSettings {
  width: number;
  height: number;
  /** Frame count the model accepts (Wan: 4n+1). */
  frames: number;
  fps: number;
  negative: string;
}

export interface VideoRequest {
  id: string;
  /** Absolute path of the first frame (the shot's still). */
  image: string;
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
  outBase?: string;
}

export interface VoiceResult {
  file: string;
  durationMs: number;
}

export interface VoiceProvider {
  readonly name: string;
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
