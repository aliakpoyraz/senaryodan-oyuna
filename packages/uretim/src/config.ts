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
      /** Eleven v4: the most expressive model; reads audio tags ("[whispers]"), Turkish included. */
      model: z.string().default("eleven_v4"),
      outputFormat: z.string().default("mp3_44100_128"),
      /** Used when neither the character nor the profile map names a voice, and none could be designed. */
      defaultVoice: z.string().optional(),
      /**
       * Voice Design: a speaker with no voice id but a `voice.design` prompt gets a voice made from
       * it once per game (kept in `<game>/assets/elevenlabs-sesler.json`). Costs credits once.
       */
      design: z.boolean().default(true),
      designModel: z.string().default("eleven_ttv_v4"),
      /** The narrator's design prompt when the game's sound plan gives none. */
      narratorDesign: z.string().optional(),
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

/** Same look as the shipped `stil.json`: a photographic film still. */
export const DEFAULT_STYLE: z.input<typeof StyleConfig> = {
  suffix:
    "photorealistic 35mm film still, shot on a full-frame cinema camera, natural motivated light, real skin texture with pores and fine lines, real fabric weave and wear, subtle film grain, true-to-life color, unbranded generic objects, plain unlabeled packaging, blank signs and surfaces",
  negative:
    "text, letters, caption, watermark, logo, brand name, trademark, product label, signature, illustration, painting, drawing, cartoon, anime, cgi, 3d render, plastic skin, airbrushed, blurry, lowres, jpeg artifacts, deformed, disfigured, extra fingers, extra limbs, bad anatomy, cropped head",
  seed: 0,
  portrait: {
    template:
      "full-length photograph of a single person: {appearance}; standing, facing the camera, neutral expression, arms relaxed, plain mid-grey studio backdrop, soft even studio light, 85mm lens, sharp focus from head to shoes",
    width: 832,
    height: 1216,
  },
  shot: { width: 1536, height: 864 },
  cover: { width: 832, height: 1216 },
  framing: {
    wide: "wide establishing shot, 24mm lens, deep focus",
    medium: "medium shot from the waist up, 50mm lens",
    close: "close-up of the face, 85mm lens, shallow depth of field, eyes in sharp focus",
    detail: "extreme close-up detail shot, 100mm macro lens",
    pov: "first-person point of view shot, 28mm lens",
  },
};

export function loadStyle(configDir = defaultConfigDir()): StyleConfig {
  return readJson(StyleConfig, join(configDir, "stil.json"), DEFAULT_STYLE);
}

export function loadVoices(configDir = defaultConfigDir()): VoiceConfig {
  return readJson(VoiceConfig, join(configDir, "sesler.json"), { narrator: {} });
}
