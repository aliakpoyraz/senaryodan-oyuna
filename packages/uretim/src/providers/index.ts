import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { defaultConfigDir, loadVoices } from "../config";
import type { ImageMode, ImageProvider, VideoMode, VideoProvider, VideoSettings, VoiceMode, VoiceProvider } from "../types";
import type { CommandRunner } from "../util";
import { ComfyUILoraProvider, ComfyUIProvider, ComfyUIVideoProvider, loadLoraRegistry, loadVideoDefaults, loadWorkflow, workflowUses } from "./comfyui";
import { ElevenLabsVoiceProvider } from "./elevenlabs";
import { HttpImageProvider } from "./http-image";
import { MINIMAX_RESOLUTIONS, MINIMAX_VIDEO_SETTINGS, MiniMaxImageProvider, type MiniMaxResolution, MiniMaxVideoProvider } from "./minimax";
import { PiperVoiceProvider } from "./piper";
import { SayVoiceProvider } from "./say";

export { ComfyUILoraProvider, ComfyUIProvider, ComfyUIVideoProvider, fillWorkflow, loadLoraRegistry, loadVideoDefaults, loadWorkflow, workflowUses } from "./comfyui";
export type { CharacterLora, ComfyUILoraOptions, ComfyUIOptions, ComfyUIVideoOptions, LoraRegistry, PlaceholderValues, Workflow } from "./comfyui";
export { checkWorkflow } from "./object-info";
export type { ObjectInfo, WorkflowIssue } from "./object-info";
export { DESIGNED_VOICES, ElevenLabsVoiceProvider } from "./elevenlabs";
export type { ElevenLabsOptions } from "./elevenlabs";
export { HttpImageProvider } from "./http-image";
export type { HttpImageOptions } from "./http-image";
export {
  MINIMAX_API_URL,
  MINIMAX_IMAGE_MODEL,
  MINIMAX_PRICE_PER_SECOND,
  MINIMAX_RESOLUTIONS,
  MINIMAX_VIDEO_MODEL,
  MINIMAX_VIDEO_SETTINGS,
  MiniMaxImageProvider,
  MiniMaxVideoProvider,
} from "./minimax";
export type { MiniMaxImageOptions, MiniMaxResolution, MiniMaxVideoOptions } from "./minimax";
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
 * - zimage-lora: Z-Image Turbo with the run's character LoRAs (LORA_KAYIT, written by `kitap lora`):
 *   the LoRAs of up to two characters in the image, their trigger words first; no pictures.
 * - sdxl-lora: the same with RealVisXL V5.0, the photorealistic SDXL (LoRAs trained on it by
 *   `kitap lora`, LORA_MODEL=sdxl).
 * - sdxl: SDXL with an IPAdapter reference for one character.
 */
export const IMAGE_PRESETS: Record<string, { txt2img: string; ref?: string; ref2?: string }> = {
  klein9b: { txt2img: "flux2-klein9b-txt2img.json", ref: "flux2-klein9b-ref.json", ref2: "flux2-klein9b-ref2.json" },
  klein: { txt2img: "flux2-klein-txt2img.json", ref: "flux2-klein-ref.json", ref2: "flux2-klein-ref2.json" },
  zimage: { txt2img: "zimage-txt2img.json" },
  // "ref"/"ref2" here are the one- and two-LoRA graphs (checked like the reference ones).
  "zimage-lora": { txt2img: "zimage-txt2img.json", ref: "zimage-lora1.json", ref2: "zimage-lora2.json" },
  "sdxl-lora": { txt2img: "realvisxl-txt2img.json", ref: "realvisxl-lora1.json", ref2: "realvisxl-lora2.json" },
  sdxl: { txt2img: "sdxl-txt2img.json", ref: "sdxl-ipadapter.json" },
};

/** Presets that draw with the run's character LoRAs (`kitap lora`). */
export const LORA_PRESETS: readonly string[] = ["zimage-lora", "sdxl-lora"];

/** The base model the character LoRAs are trained on: LORA_MODEL, else from COMFYUI_GORSEL. */
export function loraModel(env: NodeJS.ProcessEnv = process.env): "zimage" | "sdxl" {
  const explicit = (env.LORA_MODEL ?? "").trim().toLowerCase();
  if (explicit === "sdxl" || explicit === "zimage") return explicit;
  return (env.COMFYUI_GORSEL ?? "").trim().toLowerCase() === "sdxl-lora" ? "sdxl" : "zimage";
}

/** The ComfyUI address production uses (COMFYUI_URL), without a trailing slash. */
export function comfyUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/+$/, "");
}

/**
 * The image workflow files `createImageProvider("comfyui")` would load: the preset's
 * (COMFYUI_GORSEL), each overridable by COMFYUI_WORKFLOW, _REF and _REF2. Absolute paths.
 */
export function imageWorkflowFiles({ env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): { txt2img: string; ref?: string; ref2?: string } {
  const dir = join(configDir, "comfyui");
  const preset = IMAGE_PRESETS[(env.COMFYUI_GORSEL ?? "sdxl").trim().toLowerCase()];
  if (!preset) throw new Error(`COMFYUI_GORSEL şunlardan biri olmalı: ${Object.keys(IMAGE_PRESETS).join(", ")}`);
  const pick = (value: string | undefined, fallback: string | undefined): string => {
    // "" or "yok" turns a reference workflow off ("yok" because cmd.exe cannot set an empty variable).
    if (value !== undefined) return value.trim().toLowerCase() === "yok" ? "" : resolve(value);
    return fallback && existsSync(join(dir, fallback)) ? join(dir, fallback) : "";
  };
  const ref = pick(env.COMFYUI_WORKFLOW_REF, preset.ref);
  const ref2 = ref ? pick(env.COMFYUI_WORKFLOW_REF2, preset.ref2) : "";
  return { txt2img: resolve(env.COMFYUI_WORKFLOW ?? join(dir, preset.txt2img)), ...(ref ? { ref } : {}), ...(ref2 ? { ref2 } : {}) };
}

/** Builds the image provider for a mode from env vars; `undefined` for "threejs". */
export function createImageProvider(mode: ImageMode, { env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): ImageProvider | undefined {
  switch (mode) {
    case "threejs":
      return undefined;
    case "comfyui": {
      const files = imageWorkflowFiles({ env, configDir });
      const gorsel = (env.COMFYUI_GORSEL ?? "").trim().toLowerCase();
      if (LORA_PRESETS.includes(gorsel)) {
        if (!files.ref) throw new Error(`${gorsel} için ${IMAGE_PRESETS[gorsel]!.ref} iş akışı bulunamadı`);
        return new ComfyUILoraProvider({
          url: comfyUrl(env),
          workflow: loadWorkflow(files.txt2img),
          loraWorkflow: loadWorkflow(files.ref),
          loraWorkflow2: files.ref2 ? loadWorkflow(files.ref2) : undefined,
          registry: loadLoraRegistry(env.LORA_KAYIT),
          strength: num(env.LORA_GUC),
          strength2: num(env.LORA_GUC2),
          timeoutMs: num(env.COMFYUI_TIMEOUT_MS),
        });
      }
      return new ComfyUIProvider({
        url: comfyUrl(env),
        workflow: loadWorkflow(files.txt2img),
        referenceWorkflow: files.ref ? loadWorkflow(files.ref) : undefined,
        referenceWorkflow2: files.ref2 ? loadWorkflow(files.ref2) : undefined,
        timeoutMs: num(env.COMFYUI_TIMEOUT_MS),
      });
    }
    case "minimax":
      return new MiniMaxImageProvider({
        apiKey: env.MINIMAX_API_KEY ?? "",
        baseUrl: env.MINIMAX_API_URL,
        model: env.MINIMAX_GORSEL_MODEL,
        maxReferences: num(env.MINIMAX_REFERANS),
        timeoutMs: num(env.MINIMAX_TIMEOUT_MS),
      });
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

/** The image-to-video workflow file (COMFYUI_VIDEO_WORKFLOW, else the LTX 2.5 one). */
export function videoWorkflowFile({ env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): string {
  return resolve(env.COMFYUI_VIDEO_WORKFLOW || join(configDir, "comfyui", DEFAULT_VIDEO_WORKFLOW));
}

/** The lip-sync workflow file; `undefined` when lip-sync is off ("yok") or the default file is missing. */
export function lipsyncWorkflowFile({ env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): string | undefined {
  const variable = env.COMFYUI_LIPSYNC_WORKFLOW?.trim();
  if (variable?.toLowerCase() === "yok") return undefined;
  const file = resolve(variable || join(configDir, "comfyui", DEFAULT_LIPSYNC_WORKFLOW));
  return variable || existsSync(file) ? file : undefined;
}

/** MINIMAX_COZUNURLUK (480P, 768P, 1080P, 2K); default 2K. */
export function minimaxResolution(env: NodeJS.ProcessEnv = process.env): MiniMaxResolution {
  const value = (env.MINIMAX_COZUNURLUK?.trim().toUpperCase() || "2K") as MiniMaxResolution;
  if (!MINIMAX_RESOLUTIONS.includes(value)) throw new Error(`MINIMAX_COZUNURLUK şunlardan biri olmalı: ${MINIMAX_RESOLUTIONS.join(", ")}`);
  return value;
}

function minimaxVideo(env: NodeJS.ProcessEnv, lipsync: boolean): MiniMaxVideoProvider {
  return new MiniMaxVideoProvider({
    apiKey: env.MINIMAX_API_KEY ?? "",
    baseUrl: env.MINIMAX_API_URL,
    model: env.MINIMAX_VIDEO_MODEL,
    resolution: minimaxResolution(env),
    lipsync,
    timeoutMs: num(env.MINIMAX_VIDEO_TIMEOUT_MS),
    ffmpeg: env.FFMPEG_BIN,
  });
}

/** Builds the image-to-video provider; `undefined` for "none". */
export function createVideoProvider(mode: VideoMode, { env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): VideoProvider | undefined {
  if (mode === "none") return undefined;
  if (mode === "minimax") return minimaxVideo(env, false);
  const file = videoWorkflowFile({ env, configDir });
  return new ComfyUIVideoProvider({
    url: comfyUrl(env),
    workflow: loadWorkflow(file),
    settings: loadVideoDefaults(file, DEFAULT_VIDEO),
    timeoutMs: num(env.COMFYUI_VIDEO_TIMEOUT_MS),
  });
}

/** The settings of the video workflow `createVideoProvider` would use, without building it. */
export function videoSettings({ env = process.env, configDir = defaultConfigDir(env), mode = "comfyui" }: ProviderEnv & { mode?: VideoMode } = {}): VideoSettings {
  if (mode === "minimax") return MINIMAX_VIDEO_SETTINGS;
  const file = videoWorkflowFile({ env, configDir });
  return existsSync(file) ? loadVideoDefaults(file, DEFAULT_VIDEO) : DEFAULT_VIDEO;
}

/**
 * Lip-sync (audio-to-video) provider for "comfyui": COMFYUI_LIPSYNC_WORKFLOW, else the LTX 2.5
 * workflow when its file is there. A workflow reads either the voice file (`{{audio}}`: LTX) or the
 * words (`{{line}}`: MiniMax H3, `minimax-h3-konusma.json`). "yok" turns it off. `undefined` for "none".
 */
export function createLipsyncProvider(mode: VideoMode, { env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): VideoProvider | undefined {
  if (mode === "none") return undefined;
  // H3 has no audio-driven mode: lip-sync is an experiment until it is tried on a real game.
  if (mode === "minimax") return env.MINIMAX_DUDAK?.trim().toLowerCase() === "ac" ? minimaxVideo(env, true) : undefined;
  const file = lipsyncWorkflowFile({ env, configDir });
  if (!file) return undefined;
  const provider = new ComfyUIVideoProvider({
    url: comfyUrl(env),
    workflow: loadWorkflow(file),
    settings: loadVideoDefaults(file, DEFAULT_VIDEO),
    timeoutMs: num(env.COMFYUI_VIDEO_TIMEOUT_MS),
  });
  if (!provider.takesAudio && !provider.speaks) throw new Error(`Dudak senkronu iş akışı {{audio}} ya da {{line}} yer tutucusunu kullanmıyor: ${file}`);
  return provider;
}

/** What `createLipsyncProvider` would make, without building it; `undefined` when lip-sync is off. */
export function lipsyncSettings({ env = process.env, configDir = defaultConfigDir(env), mode = "comfyui" }: ProviderEnv & { mode?: VideoMode } = {}): { settings: VideoSettings; speaks: boolean } | undefined {
  if (mode === "none") return undefined;
  if (mode === "minimax") return env.MINIMAX_DUDAK?.trim().toLowerCase() === "ac" ? { settings: MINIMAX_VIDEO_SETTINGS, speaks: true } : undefined;
  const file = lipsyncWorkflowFile({ env, configDir });
  if (!file || !existsSync(file)) return undefined;
  return { settings: loadVideoDefaults(file, DEFAULT_VIDEO), speaks: workflowUses(loadWorkflow(file), "line") };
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
