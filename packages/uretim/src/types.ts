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
  /** Absolute path of a reference image (a character portrait). */
  reference?: string;
  /** Absolute path without extension; the provider appends one. Defaults to a temp file. */
  outBase?: string;
}

export interface ImageResult {
  file: string;
  mime: string;
}

export interface ImageProvider {
  readonly name: string;
  /** Whether `reference` changes the output (IPAdapter workflow present, etc.). */
  readonly supportsReference: boolean;
  /**
   * Everything besides the request that changes the output (model, workflow,
   * size snapping). Part of the content hash, so changing it invalidates the cache.
   */
  cacheKey(): string;
  generate(req: ImageRequest): Promise<ImageResult>;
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
