import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { defaultConfigDir, loadVoices } from "../config";
import type { ImageMode, ImageProvider, VideoMode, VideoProvider, VideoSettings, VoiceMode, VoiceProvider } from "../types";
import type { CommandRunner } from "../util";
import { ComfyUIProvider, ComfyUIVideoProvider, loadVideoDefaults, loadWorkflow } from "./comfyui";
import { ElevenLabsVoiceProvider } from "./elevenlabs";
import { HttpImageProvider } from "./http-image";
import { PiperVoiceProvider } from "./piper";
import { SayVoiceProvider } from "./say";

export { ComfyUIProvider, ComfyUIVideoProvider, fillWorkflow, loadVideoDefaults, loadWorkflow, workflowUses } from "./comfyui";
export type { ComfyUIOptions, ComfyUIVideoOptions, PlaceholderValues, Workflow } from "./comfyui";
export { DESIGNED_VOICES, ElevenLabsVoiceProvider } from "./elevenlabs";
export type { ElevenLabsOptions } from "./elevenlabs";
export { HttpImageProvider } from "./http-image";
export type { HttpImageOptions } from "./http-image";
export { PiperVoiceProvider } from "./piper";
export type { PiperOptions } from "./piper";
export { SayVoiceProvider } from "./say";
export type { SayOptions } from "./say";

export interface ProviderEnv {
  env?: NodeJS.ProcessEnv;
  configDir?: string;
  runner?: CommandRunner;
}

const num = (v: string | undefined) => (v && Number.isFinite(Number(v)) ? Number(v) : undefined);

/**
 * Workflow sets in `$KITAP_STUDIO/uretim/comfyui/`, chosen with COMFYUI_GORSEL. Each file can
 * still be overridden one by one (COMFYUI_WORKFLOW, COMFYUI_WORKFLOW_REF, COMFYUI_WORKFLOW_REF2).
 * - klein9b: FLUX.2 [klein] 9B, the same graph with the bigger model: more lifelike skin, fabric
 *   and light (24 GB; non-commercial licence).
 * - klein: FLUX.2 [klein] 4B for everything; shots get up to two character portraits as
 *   references, so faces and clothes stay the same from shot to shot (fits 8 GB).
 * - zimage: Z-Image Turbo; no references.
 * - sdxl: SDXL with an IPAdapter reference for one character.
 */
export const IMAGE_PRESETS: Record<string, { txt2img: string; ref?: string; ref2?: string }> = {
  klein9b: { txt2img: "flux2-klein9b-txt2img.json", ref: "flux2-klein9b-ref.json", ref2: "flux2-klein9b-ref2.json" },
  klein: { txt2img: "flux2-klein-txt2img.json", ref: "flux2-klein-ref.json", ref2: "flux2-klein-ref2.json" },
  zimage: { txt2img: "zimage-txt2img.json" },
  sdxl: { txt2img: "sdxl-txt2img.json", ref: "sdxl-ipadapter.json" },
};

/** Builds the image provider for a mode from env vars; `undefined` for "threejs". */
export function createImageProvider(mode: ImageMode, { env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): ImageProvider | undefined {
  switch (mode) {
    case "threejs":
      return undefined;
    case "comfyui": {
      const dir = join(configDir, "comfyui");
      const preset = IMAGE_PRESETS[(env.COMFYUI_GORSEL ?? "sdxl").trim().toLowerCase()];
      if (!preset) throw new Error(`COMFYUI_GORSEL şunlardan biri olmalı: ${Object.keys(IMAGE_PRESETS).join(", ")}`);
      const pick = (value: string | undefined, fallback: string | undefined): string => {
        // "" or "yok" turns a reference workflow off ("yok" because cmd.exe cannot set an empty variable).
        if (value !== undefined) return value.trim().toLowerCase() === "yok" ? "" : value;
        return fallback && existsSync(join(dir, fallback)) ? join(dir, fallback) : "";
      };
      const refFile = pick(env.COMFYUI_WORKFLOW_REF, preset.ref);
      const ref2File = refFile ? pick(env.COMFYUI_WORKFLOW_REF2, preset.ref2) : "";
      return new ComfyUIProvider({
        url: env.COMFYUI_URL || "http://127.0.0.1:8188",
        workflow: loadWorkflow(resolve(env.COMFYUI_WORKFLOW ?? join(dir, preset.txt2img))),
        referenceWorkflow: refFile ? loadWorkflow(resolve(refFile)) : undefined,
        referenceWorkflow2: ref2File ? loadWorkflow(resolve(ref2File)) : undefined,
        timeoutMs: num(env.COMFYUI_TIMEOUT_MS),
      });
    }
    case "api":
      if (!env.IMAGE_API_URL) throw new Error("--gorsel api için IMAGE_API_URL gerekli.");
      if (!env.IMAGE_API_MODEL) throw new Error("--gorsel api için IMAGE_API_MODEL gerekli.");
      return new HttpImageProvider({
        url: env.IMAGE_API_URL,
        apiKey: env.IMAGE_API_KEY ?? "",
        model: env.IMAGE_API_MODEL,
        sizeMode: env.IMAGE_API_SIZE_MODE === "exact" || env.IMAGE_API_SIZE_MODE === "openai" ? env.IMAGE_API_SIZE_MODE : undefined,
        timeoutMs: num(env.IMAGE_API_TIMEOUT_MS),
      });
  }
}

/** Used when a video workflow has no `_defaults`: Wan 2.2 TI2V 5B, 5 s at 24 fps. */
export const DEFAULT_VIDEO: VideoSettings = {
  width: 1280,
  height: 704,
  frames: 121,
  fps: 24,
  negative: "static, frozen, blurry, low quality, worst quality, jpeg artifacts, deformed, distorted, disfigured, extra limbs, flicker, jitter, text, subtitles, watermark, logo",
  frameStep: 4,
  maxFrames: 121,
  audio: false,
};

/** Default image-to-video workflow: LTX 2.5 distilled, two stages, 1920×1088 with ambient sound. */
export const DEFAULT_VIDEO_WORKFLOW = "ltx25-i2v-distilled.json";
/** Default lip-sync workflow: LTX 2.5 distilled audio-to-video. */
export const DEFAULT_LIPSYNC_WORKFLOW = "ltx25-a2v-distilled.json";

/**
 * COMFYUI_VIDEO_FRAMES: one fixed length for every clip, in frames, instead of sizing each clip
 * to its shot. The workflow's frame step applies (Wan 4n+1, LTX 8n+1).
 */
export function videoFrames(env: NodeJS.ProcessEnv = process.env, settings: Pick<VideoSettings, "frameStep" | "maxFrames"> = DEFAULT_VIDEO): number | undefined {
  const raw = env.COMFYUI_VIDEO_FRAMES?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  const { frameStep: step, maxFrames: max } = settings;
  if (!Number.isInteger(n) || n < 4 * step + 1 || n > max || (n - 1) % step !== 0) {
    const examples = [3, 5].map((k) => k * 4 * step + 1).filter((x) => x <= max);
    throw new Error(`COMFYUI_VIDEO_FRAMES ${4 * step + 1} ile ${max} arasında ${step}n+1 olmalı (${examples.join(", ")} gibi); verilen: ${raw}`);
  }
  return n;
}

function videoWorkflow(configDir: string, variable: string | undefined, fallback: string): string {
  return resolve(variable || join(configDir, "comfyui", fallback));
}

/** Builds the image-to-video provider; `undefined` for "none". */
export function createVideoProvider(mode: VideoMode, { env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): VideoProvider | undefined {
  if (mode === "none") return undefined;
  const file = videoWorkflow(configDir, env.COMFYUI_VIDEO_WORKFLOW, DEFAULT_VIDEO_WORKFLOW);
  return new ComfyUIVideoProvider({
    url: env.COMFYUI_URL || "http://127.0.0.1:8188",
    workflow: loadWorkflow(file),
    settings: loadVideoDefaults(file, DEFAULT_VIDEO),
    timeoutMs: num(env.COMFYUI_VIDEO_TIMEOUT_MS),
  });
}

/** The settings of the video workflow `createVideoProvider` would use, without building it. */
export function videoSettings({ env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): VideoSettings {
  const file = videoWorkflow(configDir, env.COMFYUI_VIDEO_WORKFLOW, DEFAULT_VIDEO_WORKFLOW);
  return existsSync(file) ? loadVideoDefaults(file, DEFAULT_VIDEO) : DEFAULT_VIDEO;
}

/**
 * Lip-sync (audio-to-video) provider for "comfyui": COMFYUI_LIPSYNC_WORKFLOW, else the LTX 2.5
 * workflow when its file is there. "yok" turns lip-sync off. `undefined` for "none".
 */
export function createLipsyncProvider(mode: VideoMode, { env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): ComfyUIVideoProvider | undefined {
  if (mode === "none") return undefined;
  const variable = env.COMFYUI_LIPSYNC_WORKFLOW?.trim();
  if (variable?.toLowerCase() === "yok") return undefined;
  const file = videoWorkflow(configDir, variable, DEFAULT_LIPSYNC_WORKFLOW);
  if (!variable && !existsSync(file)) return undefined;
  const provider = new ComfyUIVideoProvider({
    url: env.COMFYUI_URL || "http://127.0.0.1:8188",
    workflow: loadWorkflow(file),
    settings: loadVideoDefaults(file, DEFAULT_VIDEO),
    timeoutMs: num(env.COMFYUI_VIDEO_TIMEOUT_MS),
  });
  if (!provider.takesAudio) throw new Error(`Dudak senkronu iş akışı {{audio}} yer tutucusunu kullanmıyor: ${file}`);
  return provider;
}

/** "auto" → "elevenlabs" when ELEVENLABS_API_KEY is set, else "piper"; other modes unchanged. */
export function resolveVoiceMode(mode: VoiceMode, env: NodeJS.ProcessEnv = process.env): Exclude<VoiceMode, "auto"> {
  if (mode !== "auto") return mode;
  return env.ELEVENLABS_API_KEY?.trim() ? "elevenlabs" : "piper";
}

/** Builds the voice provider for a mode; `undefined` for "browser". */
export function createVoiceProvider(
  mode: VoiceMode,
  { env = process.env, configDir = defaultConfigDir(env), runner }: ProviderEnv = {},
): VoiceProvider | undefined {
  switch (resolveVoiceMode(mode, env)) {
    case "browser":
      return undefined;
    case "say":
      if (process.platform !== "darwin" && !runner) throw new Error("--ses say yalnızca macOS'ta çalışır.");
      return new SayVoiceProvider({ voices: loadVoices(configDir), runner });
    case "elevenlabs":
      if (!env.ELEVENLABS_API_KEY) throw new Error("--ses elevenlabs için ELEVENLABS_API_KEY gerekli.");
      return new ElevenLabsVoiceProvider({
        apiKey: env.ELEVENLABS_API_KEY.trim(),
        voices: loadVoices(configDir),
        baseUrl: env.ELEVENLABS_API_URL || undefined,
      });
    case "piper":
      return new PiperVoiceProvider({
        voices: loadVoices(configDir),
        configDir,
        modelDir: env.PIPER_MODEL_DIR || undefined,
        bin: env.PIPER_BIN || undefined,
        runner,
      });
  }
}
