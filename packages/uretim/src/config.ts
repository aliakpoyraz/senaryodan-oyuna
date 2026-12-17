import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod";

/** `$KITAP_STUDIO/uretim` when set, else `<repo>/studio/uretim`. Every entry point also takes `configDir`. */
export function defaultConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.KITAP_STUDIO ? join(env.KITAP_STUDIO, "uretim") : fileURLToPath(new URL("../../../studio/uretim/", import.meta.url));
}

const Size = z.strictObject({ width: z.int().min(64).max(4096), height: z.int().min(64).max(4096) });

export const StyleConfig = z.strictObject({
  $comment: z.string().optional(),
  /** Appended to every image prompt so all pictures share one look. */
  suffix: z.string(),
  negative: z.string(),
  /** Added to every seed; change it to reroll the whole game. */
  seed: z.int().min(0).default(0),
  portrait: Size.extend({
    /** `{name}`, `{appearance}`, `{role}` are filled from the character. */
    template: z.string(),
  }),
  shot: Size,
  cover: Size,
  /**
   * Put before a shot's prompt when character portraits go with it as references.
   * `{1}`, `{2}`: the names of the characters in image 1 and image 2.
   */
  reference: z
    .strictObject({
      one: z.string().default("The person from image 1 ({1}) appears in this scene: keep exactly the same face, hairstyle and clothing as in image 1."),
      two: z
        .string()
        .default(
          "Two people from the reference images appear in this scene: {1} is the person from image 1, {2} is the person from image 2. Keep each one's face, hairstyle and clothing exactly as in their image.",
        ),
    })
    .prefault({}),
  framing: z.record(z.string(), z.string()).default({}),
});
export type StyleConfig = z.infer<typeof StyleConfig>;

/**
 * Piper voice: a model name (`tr_TR-fahrettin-medium` → `<model dir>/<name>.onnx`),
 * a path to an `.onnx` file (relative to the model dir), or that plus a speaker
 * id for multi-speaker models. The `.onnx.json` config must sit next to the model.
 */
const PiperVoice = z.strictObject({
  model: z.string().min(1),
  speaker: z.int().min(0).optional(),
});
export type PiperVoice = z.infer<typeof PiperVoice>;

const VoiceEntry = z.strictObject({
  /** macOS `say` voice name; must be a Turkish voice. */
  say: z.string().optional(),
  /** ElevenLabs voice id. */
  elevenlabs: z.string().optional(),
  piper: z.union([z.string(), PiperVoice]).optional(),
  rate: z.number().min(0.5).max(2).optional(),
  /** Piper: pitch factor (1 natural); overrides the character's `voice.tts.pitch`. Needs ffmpeg. */
  pitch: z.number().min(0.5).max(2).optional(),
});
export type VoiceEntry = z.infer<typeof VoiceEntry>;

export const VoiceConfig = z.strictObject({
  $comment: z.string().optional(),
  narrator: VoiceEntry.extend({ profile: z.string().default("anlatıcı") }),
  /** Keys: character id or the exact `voice.profile` text. */
  profiles: z.record(z.string(), VoiceEntry).default({}),
  say: z
    .strictObject({
      /** Words per minute at `rate` 1. */
      baseRate: z.int().min(80).max(400).default(175),
      preferred: z.array(z.string()).default(["Yelda"]),
    })
    .prefault({}),
  elevenlabs: z
    .strictObject({
      model: z.string().default("eleven_multilingual_v2"),
      outputFormat: z.string().default("mp3_44100_128"),
      /** Used when neither the character nor the profile map names a voice. */
      defaultVoice: z.string().optional(),
    })
    .prefault({}),
  piper: z
    .strictObject({
      /** Folder of the `.onnx` + `.onnx.json` files, relative to this config dir. PIPER_MODEL_DIR overrides it. */
      modelDir: z.string().optional(),
      /** Used when neither the narrator/character nor the profile map names a model. */
      defaultModel: z.union([z.string(), PiperVoice]).optional(),
      /** "auto": mp3 when ffmpeg is on PATH, else wav. "mp3" requires ffmpeg. */
      output: z.enum(["auto", "wav", "mp3"]).default("auto"),
      /** Passes `--cuda` (needs onnxruntime-gpu in piper's Python environment). */
      cuda: z.boolean().default(false),
    })
    .prefault({}),
});
export type VoiceConfig = z.infer<typeof VoiceConfig>;

function readJson<T>(schema: z.ZodType<T>, file: string, fallback: unknown): T {
  const raw: unknown = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(kök)"}: ${i.message}`).join("; ");
    throw new Error(`${file} geçersiz: ${issues}`);
  }
  return parsed.data;
}

export const DEFAULT_STYLE: z.input<typeof StyleConfig> = {
  suffix: "cinematic illustration, painterly digital art, muted colors, soft volumetric light, high detail",
  negative: "text, letters, watermark, logo, signature, blurry, lowres, deformed, extra fingers, bad anatomy",
  seed: 0,
  portrait: {
    template:
      "character reference portrait, single person, from the waist up, facing the camera, {appearance}, plain neutral grey background, even studio lighting",
    width: 832,
    height: 1216,
  },
  shot: { width: 1344, height: 768 },
  cover: { width: 832, height: 1216 },
  framing: {
    wide: "wide establishing shot",
    medium: "medium shot",
    close: "close-up shot, face in focus",
    detail: "extreme close-up detail shot",
    pov: "first-person point of view shot",
  },
};

export function loadStyle(configDir = defaultConfigDir()): StyleConfig {
  return readJson(StyleConfig, join(configDir, "stil.json"), DEFAULT_STYLE);
}

export function loadVoices(configDir = defaultConfigDir()): VoiceConfig {
  return readJson(VoiceConfig, join(configDir, "sesler.json"), { narrator: {} });
}
