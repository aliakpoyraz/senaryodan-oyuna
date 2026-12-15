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
export { ElevenLabsVoiceProvider } from "./elevenlabs";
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

/** Builds the image provider for a mode from env vars; `undefined` for "threejs". */
export function createImageProvider(mode: ImageMode, { env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): ImageProvider | undefined {
  switch (mode) {
    case "threejs":
      return undefined;
    case "comfyui": {
      const dir = join(configDir, "comfyui");
      const defaultRef = join(dir, "sdxl-ipadapter.json");
      // "" or "yok" turns references off ("yok" because cmd.exe cannot set an empty variable).
      const refEnv = env.COMFYUI_WORKFLOW_REF?.trim().toLowerCase() === "yok" ? "" : env.COMFYUI_WORKFLOW_REF;
      const refFile = refEnv ?? (existsSync(defaultRef) ? defaultRef : "");
      return new ComfyUIProvider({
        url: env.COMFYUI_URL || "http://127.0.0.1:8188",
        workflow: loadWorkflow(resolve(env.COMFYUI_WORKFLOW ?? join(dir, "sdxl-txt2img.json"))),
        // COMFYUI_WORKFLOW_REF="" turns references off.
        referenceWorkflow: refFile ? loadWorkflow(resolve(refFile)) : undefined,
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
};

/** Builds the image-to-video provider; `undefined` for "none". */
export function createVideoProvider(mode: VideoMode, { env = process.env, configDir = defaultConfigDir(env) }: ProviderEnv = {}): VideoProvider | undefined {
  if (mode === "none") return undefined;
  const file = resolve(env.COMFYUI_VIDEO_WORKFLOW || join(configDir, "comfyui", "wan22-ti2v-5b.json"));
  return new ComfyUIVideoProvider({
    url: env.COMFYUI_URL || "http://127.0.0.1:8188",
    workflow: loadWorkflow(file),
    settings: loadVideoDefaults(file, DEFAULT_VIDEO),
    timeoutMs: num(env.COMFYUI_VIDEO_TIMEOUT_MS),
  });
}

/** Builds the voice provider for a mode; `undefined` for "browser". */
export function createVoiceProvider(
  mode: VoiceMode,
  { env = process.env, configDir = defaultConfigDir(env), runner }: ProviderEnv = {},
): VoiceProvider | undefined {
  switch (mode) {
    case "browser":
      return undefined;
    case "say":
      if (process.platform !== "darwin" && !runner) throw new Error("--ses say yalnızca macOS'ta çalışır.");
      return new SayVoiceProvider({ voices: loadVoices(configDir), runner });
    case "elevenlabs":
      if (!env.ELEVENLABS_API_KEY) throw new Error("--ses elevenlabs için ELEVENLABS_API_KEY gerekli.");
      return new ElevenLabsVoiceProvider({
        apiKey: env.ELEVENLABS_API_KEY,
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
