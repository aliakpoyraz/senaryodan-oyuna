import { spawn } from "node:child_process";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { Game } from "@oyun/schema";
import { defaultConfigDir, loadStyle } from "./config";
import { comfyUrl, createImageProvider, loraModel } from "./providers";
import type { CharacterLora, LoraRegistry } from "./providers/comfyui";
import type { ImageProvider } from "./types";
import { fetchWithTimeout, seedFrom, sha256 } from "./util";

/**
 * Character LoRAs for a game, the way the film-orkestrasyon setup makes them: for every main
 * character a training set of ~30 pictures of the same person in different actions, each with a
 * caption that starts with the character's trigger word; then a Z-Image Turbo LoRA trained with
 * Ostris AI Toolkit (the job file of D:\ai-toolkit\config\cezeri, 2000 steps at 512 px, ~49 min on
 * an RTX 3090); then the LoRA copied into ComfyUI's loras folder and written to
 * `lora/loralar.json`, which `COMFYUI_GORSEL=zimage-lora` reads.
 *
 * With LORA_MODEL=sdxl (or COMFYUI_GORSEL=sdxl-lora) the LoRAs are trained on RealVisXL V5.0, the
 * photorealistic SDXL, at 1024 px instead (the main picture is drawn with it too), for
 * `COMFYUI_GORSEL=sdxl-lora`.
 *
 * The pictures are made with FLUX.2 klein from one main picture (`ana.png` in the character's
 * folder: put a ChatGPT picture there to use it, otherwise klein draws one from the character's
 * appearance). Every step skips what is already there, so a cut run goes on where it stopped.
 */

/** Actions and framings of the training set (`prompt` for the image model, `caption` for training). */
export const LORA_POSES: readonly { prompt: string; caption: string }[] = [
  { prompt: "full-length shot, standing and waving hello with the right hand, friendly smile", caption: "full body, waving hello with right hand, smiling" },
  { prompt: "full-length shot, walking toward the camera, mid-stride, arms swinging naturally", caption: "full body, walking toward the camera" },
  { prompt: "medium shot from the waist up, arms crossed, calm confident look", caption: "medium shot, arms crossed, calm expression" },
  { prompt: "close-up head and shoulders portrait, looking straight at the camera, neutral expression", caption: "close-up portrait, looking at the camera, neutral expression" },
  { prompt: "three-quarter close-up portrait, gentle closed-mouth smile, looking slightly to the side", caption: "three-quarter close-up, gentle smile, looking aside" },
  { prompt: "profile view from the side, head and shoulders, thoughtful look into the distance", caption: "side profile, head and shoulders, thoughtful" },
  { prompt: "medium shot, sitting on a chair at a table, typing on a laptop, focused", caption: "sitting at a table, typing on a laptop, focused" },
  { prompt: "medium shot, talking on a mobile phone held to the ear, serious expression", caption: "medium shot, talking on a phone, serious" },
  { prompt: "full-length shot, running, dynamic motion, determined face", caption: "full body, running, determined" },
  { prompt: "medium shot, pointing forward with the index finger, explaining something", caption: "medium shot, pointing forward, explaining" },
  { prompt: "medium shot, laughing, head slightly tilted back, eyes crinkled", caption: "medium shot, laughing" },
  { prompt: "close-up, worried expression, eyebrows drawn together, hand near the mouth", caption: "close-up, worried expression, hand near mouth" },
  { prompt: "medium shot, surprised expression, eyes wide, mouth slightly open", caption: "medium shot, surprised expression" },
  { prompt: "full-length shot, sitting on stairs, elbows on knees, tired", caption: "full body, sitting on stairs, tired" },
  { prompt: "medium shot, opening a door with one hand, looking into the room", caption: "medium shot, opening a door, looking inside" },
  { prompt: "medium shot from behind over the shoulder, head turned back toward the camera", caption: "over the shoulder view from behind, looking back" },
  { prompt: "medium shot, holding a cup of tea in both hands, relaxed", caption: "medium shot, holding a cup of tea, relaxed" },
  { prompt: "medium shot, reading a sheet of paper held in both hands, concentrating", caption: "medium shot, reading a paper, concentrating" },
  { prompt: "full-length shot, leaning against a wall, hands in pockets", caption: "full body, leaning against a wall, hands in pockets" },
  { prompt: "medium shot, kneeling and looking at something on the floor, curious", caption: "kneeling, looking at the floor, curious" },
  { prompt: "close-up, determined expression, jaw set, looking just past the camera", caption: "close-up, determined expression" },
  { prompt: "medium shot, shrugging both shoulders, palms up, puzzled smile", caption: "medium shot, shrugging, palms up" },
  { prompt: "full-length shot, standing with a backpack on one shoulder, ready to leave", caption: "full body, standing with a backpack" },
  { prompt: "medium shot, writing on a whiteboard with a marker, back half turned", caption: "medium shot, writing on a whiteboard" },
  { prompt: "medium shot, holding a small electronic circuit board, examining it closely", caption: "medium shot, examining a small circuit board" },
  { prompt: "close-up, sad expression, eyes lowered", caption: "close-up, sad expression, eyes lowered" },
  { prompt: "medium shot, shaking hands with someone just out of frame, polite smile", caption: "medium shot, shaking hands, polite smile" },
  { prompt: "full-length shot, walking away from the camera, looking back over the shoulder", caption: "full body, walking away, looking back" },
  { prompt: "medium shot at night, lit by a single warm lamp, quiet look", caption: "medium shot, night, warm lamp light" },
  { prompt: "low angle full-length shot, standing tall, hands on hips", caption: "low angle, full body, hands on hips" },
];

/** Settings rotated over the poses, so the LoRA learns the person and not one room. */
export const LORA_BACKGROUNDS: readonly { prompt: string; caption: string }[] = [
  { prompt: "plain mid-grey studio backdrop, soft even light", caption: "plain grey background" },
  { prompt: "a university corridor with lockers, daylight from windows, softly blurred", caption: "university corridor" },
  { prompt: "a workshop with metal machines and tool racks, warm practical light, softly blurred", caption: "workshop" },
  { prompt: "a city street at dusk, street lamps, softly blurred", caption: "street at dusk" },
  { prompt: "a small office with a desk and shelves, soft window light, softly blurred", caption: "office" },
  { prompt: "a park with trees, overcast daylight, softly blurred", caption: "park" },
];

export interface LoraCharacterPlan {
  id: string;
  name: string;
  trigger: string;
  /** LoRA file name in ComfyUI's loras folder. */
  lora: string;
  /** Folder of the training set (`ana.png`, `<trigger>_01.png` + `.txt`, ...). */
  folder: string;
  /** How many shots show the character. */
  shots: number;
  /** The base model the LoRA is for. */
  model: "zimage" | "sdxl";
}

/** The photorealistic SDXL checkpoint the sdxl LoRAs are trained on and drawn with. */
export const SDXL_CHECKPOINT = "RealVisXL_V5.0_fp16.safetensors";

export interface LoraOptions {
  game: Game;
  /** The run folder: `lora/loralar.json` and the training logs go under it. */
  runDir: string;
  env?: NodeJS.ProcessEnv;
  configDir?: string;
  /** Only these characters. Default: the most-seen ones, at most LORA_EN_COK (6). */
  only?: string[];
  /** Train at most one character, then return (each call stays well under a tool's time limit). */
  one?: boolean;
  /** Make the training sets, train nothing. */
  dataOnly?: boolean;
  /** Tests: the image provider for the training set (default: FLUX.2 klein from ComfyUI). */
  imageProvider?: ImageProvider;
  /** Tests: the image provider for the main picture (default: klein; RealVisXL for SDXL LoRAs). */
  mainImageProvider?: ImageProvider;
  /** Tests: runs one AI Toolkit job (default: `venv\Scripts\python.exe run.py <job>`). */
  train?: (job: string, log: string, plan: LoraCharacterPlan) => Promise<void>;
  /** Tests: frees ComfyUI's graphics memory before training (default POST /free). */
  freeComfy?: () => Promise<void>;
  log?: (line: string) => void;
}

export interface LoraSummary {
  plans: LoraCharacterPlan[];
  /** Characters with a trained LoRA in the registry. */
  ready: string[];
  /** Trained by this call. */
  trained: string[];
  /** Still without a LoRA. */
  remaining: string[];
}

const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".webp"];
const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);

/** ASCII letters of an id (Turkish letters folded): part of the trigger word. */
function slug(text: string): string {
  const folded = text
    .toLowerCase()
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ş/g, "s")
    .replace(/ü/g, "u")
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "");
  return folded || "kisi";
}

/** Where things go, from the environment (Windows defaults are the film-orkestrasyon ones). */
export function loraPaths(runDir: string, env: NodeJS.ProcessEnv = process.env) {
  const toolkit = env.AI_TOOLKIT_DIR || "D:\\ai-toolkit";
  return {
    registry: env.LORA_KAYIT || join(runDir, "lora", "loralar.json"),
    data: env.LORA_VERI_DIR || join(runDir, "lora", "veri"),
    toolkit,
    python: join(toolkit, "venv", process.platform === "win32" ? "Scripts" : "bin", process.platform === "win32" ? "python.exe" : "python"),
    output: env.LORA_CIKTI_DIR || join(toolkit, "output", "senaryodan"),
    comfyLoras: env.COMFY_LORA_DIR || "",
    /** SDXL_CKPT, else RealVisXL next to the loras folder (models\checkpoints). */
    sdxlCheckpoint: env.SDXL_CKPT || (env.COMFY_LORA_DIR ? join(env.COMFY_LORA_DIR, "..", "checkpoints", SDXL_CHECKPOINT) : ""),
    logs: join(runDir, "lora"),
  };
}

/** The main characters of a game: those in the most shots first, at most `max`. */
export function planLoras(game: Game, runDir: string, env: NodeJS.ProcessEnv = process.env, only?: string[]): LoraCharacterPlan[] {
  const counts = new Map<string, number>();
  for (const node of game.nodes) for (const shot of node.visual?.shots ?? []) for (const id of new Set(shot.characters ?? [])) counts.set(id, (counts.get(id) ?? 0) + 1);
  const max = num(env.LORA_EN_COK, 6);
  const tag = sha256(basename(runDir)).slice(0, 3);
  const { data } = loraPaths(runDir, env);
  const model = loraModel(env);
  const chosen = game.world.characters
    .filter((c) => (only ? only.includes(c.id) : (counts.get(c.id) ?? 0) > 0))
    .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))
    .slice(0, only ? undefined : max);
  return chosen.map((c) => {
    const trigger = `s${slug(c.id)}${tag}`;
    return { id: c.id, name: c.name, trigger, lora: model === "sdxl" ? `${trigger}-sdxl.safetensors` : `${trigger}.safetensors`, folder: join(data, c.id), shots: counts.get(c.id) ?? 0, model };
  });
}

export function readRegistry(file: string): LoraRegistry {
  if (!existsSync(file)) return { characters: {} };
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<LoraRegistry>;
  return { characters: parsed.characters ?? {} };
}

function writeRegistry(file: string, registry: LoraRegistry): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(registry, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** Default training size per base model (px). */
export const LORA_RESOLUTION: Record<"zimage" | "sdxl", number> = { zimage: 512, sdxl: 1024 };

/**
 * The AI Toolkit job: for Z-Image the film-orkestrasyon one (Z-Image Turbo, training adapter v2);
 * for SDXL a rank-32 LoRA on the RealVisXL checkpoint file (`checkpoint`).
 */
export function loraJob(plan: LoraCharacterPlan, output: string, steps = 2000, resolution = LORA_RESOLUTION[plan.model ?? "zimage"], checkpoint = ""): Record<string, unknown> {
  const name = basename(plan.lora, ".safetensors");
  if (plan.model === "sdxl") return sdxlJob(plan, name, output, steps, resolution, checkpoint);
  return {
    job: "extension",
    meta: { name: "[name]", version: "1.0" },
    config: {
      name,
      process: [
        {
          type: "sd_trainer",
          training_folder: output,
          device: "cuda:0",
          trigger_word: plan.trigger,
          network: { type: "lora", linear: 16, linear_alpha: 16 },
          save: { dtype: "float16", save_every: 500, max_step_saves_to_keep: 4 },
          datasets: [{ folder_path: plan.folder, caption_ext: "txt", caption_dropout_rate: 0.0, shuffle_tokens: false, cache_latents_to_disk: true, cache_text_embeddings: true, resolution: [resolution] }],
          train: {
            batch_size: 1,
            steps,
            gradient_accumulation_steps: 1,
            train_unet: true,
            train_text_encoder: false,
            gradient_checkpointing: true,
            noise_scheduler: "flowmatch",
            timestep_type: "weighted",
            skip_first_sample: true,
            optimizer: "adamw8bit",
            lr: 0.0001,
            dtype: "bf16",
          },
          model: {
            name_or_path: "Tongyi-MAI/Z-Image-Turbo",
            arch: "zimage:turbo",
            assistant_lora_path: "ostris/zimage_turbo_training_adapter/zimage_turbo_training_adapter_v2.safetensors",
            quantize: true,
            qtype: "qfloat8",
            quantize_te: true,
            qtype_te: "qfloat8",
            low_vram: false,
            layer_offloading: false,
          },
          sample: {
            sampler: "flowmatch",
            sample_every: 500,
            width: resolution,
            height: resolution,
            prompts: [`[trigger], ${LORA_POSES[0]!.caption}, ${LORA_BACKGROUNDS[1]!.caption}, cinematic photo`, `[trigger], ${LORA_POSES[3]!.caption}, ${LORA_BACKGROUNDS[0]!.caption}, cinematic photo`],
            neg: "",
            seed: 42,
            walk_seed: true,
            guidance_scale: 1,
            sample_steps: 9,
          },
        },
      ],
    },
  };
}

function sdxlJob(plan: LoraCharacterPlan, name: string, output: string, steps: number, resolution: number, checkpoint: string): Record<string, unknown> {
  return {
    job: "extension",
    meta: { name: "[name]", version: "1.0" },
    config: {
      name,
      process: [
        {
          type: "sd_trainer",
          training_folder: output,
          device: "cuda:0",
          trigger_word: plan.trigger,
          network: { type: "lora", linear: 32, linear_alpha: 32 },
          save: { dtype: "float16", save_every: 500, max_step_saves_to_keep: 4 },
          datasets: [{ folder_path: plan.folder, caption_ext: "txt", caption_dropout_rate: 0.05, shuffle_tokens: false, cache_latents_to_disk: true, resolution: [resolution] }],
          train: {
            batch_size: 1,
            steps,
            gradient_accumulation_steps: 1,
            train_unet: true,
            train_text_encoder: false,
            gradient_checkpointing: true,
            noise_scheduler: "ddpm",
            skip_first_sample: true,
            optimizer: "adamw8bit",
            lr: 0.0001,
            dtype: "bf16",
          },
          model: { name_or_path: checkpoint, arch: "sdxl", is_xl: true },
          sample: {
            sampler: "ddpm",
            sample_every: steps,
            width: resolution,
            height: resolution,
            prompts: [`[trigger], ${LORA_POSES[0]!.caption}, ${LORA_BACKGROUNDS[1]!.caption}, photo`, `[trigger], ${LORA_POSES[3]!.caption}, ${LORA_BACKGROUNDS[0]!.caption}, photo`],
            neg: "cartoon, illustration, blurry",
            seed: 42,
            walk_seed: true,
            guidance_scale: 5,
            sample_steps: 25,
          },
        },
      ],
    },
  };
}

function findMain(folder: string): string | undefined {
  if (!existsSync(folder)) return undefined;
  const hit = readdirSync(folder).find((f) => f.toLowerCase().startsWith("ana.") && IMAGE_EXT.includes(extname(f).toLowerCase()));
  return hit ? join(folder, hit) : undefined;
}

function hasImage(base: string): string | undefined {
  return IMAGE_EXT.map((e) => `${base}${e}`).find((f) => existsSync(f));
}

/** The upstream text-embedding cache keeps the autograd graph on the card (commit 5686b55); the hoca's fix, once. */
function patchToolkit(toolkit: string, log: (l: string) => void): void {
  const file = join(toolkit, "toolkit", "dataloader_mixins.py");
  if (!existsSync(file)) return;
  const source = readFileSync(file, "utf8");
  const old = "    def cache_text_embeddings(self: 'AiToolkitDataset'):\n";
  const fixed = `    @torch.no_grad()\n${old}`;
  if (source.includes(old) && !source.includes(fixed)) {
    writeFileSync(file, source.replace(old, fixed));
    log("AI Toolkit düzeltildi: metin önbelleği torch.no_grad ile");
  }
}

function runToolkit(python: string, toolkit: string, env: NodeJS.ProcessEnv): (job: string, log: string) => Promise<void> {
  return (job, logFile) =>
    new Promise((resolve, reject) => {
      const out = createWriteStream(logFile, { flags: "a" });
      const tmp = join(toolkit, "tmp");
      mkdirSync(tmp, { recursive: true });
      const hfHome = env.HF_HOME || (existsSync("D:\\hf-cache") ? "D:\\hf-cache" : undefined);
      const child = spawn(python, ["run.py", job], {
        cwd: toolkit,
        env: { ...env, ...(hfHome ? { HF_HOME: hfHome } : {}), TEMP: tmp, TMP: tmp, PYTHONIOENCODING: "utf-8" },
        windowsHide: true,
      });
      child.stdout.pipe(out);
      child.stderr.pipe(out);
      child.on("error", (e) => (out.end(), reject(e)));
      child.on("close", (code) => {
        out.end();
        code === 0 ? resolve() : reject(new Error(`AI Toolkit ${code} koduyla bitti (günlük: ${logFile})`));
      });
    });
}

/**
 * Makes the training sets and trains the LoRAs that are missing. Each finished LoRA is in the
 * registry at once, so a cut run loses at most the character it was training.
 */
export async function prepareLoras(opts: LoraOptions): Promise<LoraSummary> {
  const env = opts.env ?? process.env;
  const log = opts.log ?? (() => {});
  const configDir = opts.configDir ?? defaultConfigDir(env);
  const paths = loraPaths(opts.runDir, env);
  const plans = planLoras(opts.game, opts.runDir, env, opts.only);
  const characters = new Map(opts.game.world.characters.map((c) => [c.id, c]));
  const style = loadStyle(configDir);
  const count = Math.min(LORA_POSES.length * LORA_BACKGROUNDS.length, num(env.LORA_GORSEL, 30));
  const steps = num(env.LORA_ADIM, 2000);
  const model = loraModel(env);
  const resolution = num(env.LORA_COZUNURLUK, LORA_RESOLUTION[model]);
  const registry = readRegistry(paths.registry);
  const trained: string[] = [];
  let images: ImageProvider | undefined = opts.imageProvider;
  const imageProvider = () => (images ??= createImageProvider("comfyui", { env: { ...env, COMFYUI_GORSEL: "klein" }, configDir })!);
  // SDXL: the main picture comes from RealVisXL itself (no LoRAs yet), so the set starts photoreal.
  let mainImages: ImageProvider | undefined = opts.mainImageProvider ?? opts.imageProvider;
  const mainProvider = () =>
    model === "sdxl"
      ? (mainImages ??= createImageProvider("comfyui", { env: { ...env, COMFYUI_GORSEL: "sdxl-lora", LORA_KAYIT: "", COMFYUI_WORKFLOW: undefined, COMFYUI_WORKFLOW_REF: undefined, COMFYUI_WORKFLOW_REF2: undefined }, configDir })!)
      : imageProvider();

  const isReady = (p: LoraCharacterPlan) => {
    const entry = registry.characters[p.id];
    return !!entry && entry.lora === p.lora && (!paths.comfyLoras || existsSync(join(paths.comfyLoras, entry.lora)));
  };

  for (const plan of plans) {
    if (isReady(plan)) {
      log(`${plan.id}: LoRA hazır (${plan.lora})`);
      continue;
    }
    const c = characters.get(plan.id)!;
    mkdirSync(plan.folder, { recursive: true });

    // 1. The main picture: a ChatGPT (or any) picture named ana.png, else drawn from the appearance.
    let main = findMain(plan.folder);
    if (!main) {
      const appearance = c.appearancePrompt ?? c.appearance;
      const prompt = [style.portrait.template.replace(/\{(name|appearance|role)\}/g, (_m, k: string) => (k === "appearance" ? appearance : k === "name" ? c.name : c.role)), style.suffix].join(", ");
      const r = await mainProvider().generate({ id: `lora/${plan.id}/ana`, prompt, negative: style.negative, width: style.portrait.width, height: style.portrait.height, seed: seedFrom(`lora/${plan.id}/ana`, style.seed), outBase: join(plan.folder, "ana") });
      main = r.file;
      log(`${plan.id}: ana görsel çizildi (${basename(main)}); ChatGPT görseli kullanmak için ana.png'yi değiştirip veri görsellerini silin`);
    }

    // 2. The training set: the same person in every pose, captions starting with the trigger word.
    let made = 0;
    for (let i = 0; i < count; i++) {
      const pose = LORA_POSES[i % LORA_POSES.length]!;
      const bg = LORA_BACKGROUNDS[i % LORA_BACKGROUNDS.length]!;
      const base = join(plan.folder, `${plan.trigger}_${String(i + 1).padStart(2, "0")}`);
      if (!hasImage(base)) {
        const prompt = `Picture 1 shows this exact person: keep the face, hair, age, body and clothes exactly the same as in Picture 1. Only this one person in the image. ${pose.prompt}. Setting: ${bg.prompt}. ${style.suffix}`;
        await imageProvider().generate({ id: `lora/${plan.id}/${i + 1}`, prompt, negative: style.negative, width: 1024, height: 1024, seed: seedFrom(`lora/${plan.id}/${i + 1}`, style.seed), references: [main], outBase: base });
        made++;
      }
      writeFileSync(`${base}.txt`, `${plan.trigger}, ${pose.caption}, ${bg.caption}\n`);
    }
    log(`${plan.id}: eğitim verisi hazır, ${count} görsel + etiket (${made} yeni) → ${plan.folder}`);
    if (opts.dataOnly) continue;
    if (opts.one && trained.length > 0) continue;

    // 3. Training: one at a time (one card), ComfyUI's models unloaded first.
    if (!paths.comfyLoras) throw new Error("COMFY_LORA_DIR tanımlı değil (ComfyUI'nin models\\loras klasörü)");
    if (!opts.train && !existsSync(paths.python)) throw new Error(`AI Toolkit bulunamadı: ${paths.python} (AI_TOOLKIT_DIR)`);
    if (model === "sdxl" && !opts.train && !existsSync(paths.sdxlCheckpoint)) throw new Error(`SDXL modeli bulunamadı: ${paths.sdxlCheckpoint || "(SDXL_CKPT tanımsız)"} (windows\\realvisxl-kur.cmd indirir)`);
    const jobDir = join(paths.toolkit, "config", "senaryodan");
    mkdirSync(jobDir, { recursive: true });
    const job = join(jobDir, `${basename(plan.lora, ".safetensors")}.json`);
    writeFileSync(job, JSON.stringify(loraJob(plan, paths.output, steps, resolution, paths.sdxlCheckpoint), null, 2));
    const logFile = join(paths.logs, `${plan.id}-egitim.log`);
    mkdirSync(paths.logs, { recursive: true });
    await (opts.freeComfy ?? (() => freeComfy(env)))();
    if (!opts.train) patchToolkit(paths.toolkit, log);
    log(`${plan.id}: LoRA eğitimi başladı (${model === "sdxl" ? "RealVisXL SDXL" : "Z-Image Turbo"}, ${steps} adım, ${resolution} px; RTX 3090'da ~${model === "sdxl" ? 35 : 50} dk; günlük ${logFile})`);
    const started = Date.now();
    await (opts.train ?? runToolkit(paths.python, paths.toolkit, env))(job, logFile, plan);
    const result = join(paths.output, basename(plan.lora, ".safetensors"), plan.lora);
    if (!existsSync(result)) throw new Error(`${plan.id}: eğitim bitti ama ${result} yok (günlük: ${logFile})`);
    mkdirSync(paths.comfyLoras, { recursive: true });
    copyFileSync(result, join(paths.comfyLoras, plan.lora));
    const entry: CharacterLora = { lora: plan.lora, trigger: plan.trigger };
    registry.characters[plan.id] = entry;
    writeRegistry(paths.registry, registry);
    trained.push(plan.id);
    log(`${plan.id}: LoRA hazır, ${Math.round((Date.now() - started) / 60000)} dk → ${join(paths.comfyLoras, plan.lora)}`);
  }

  const ready = plans.filter(isReady).map((p) => p.id);
  return { plans, ready, trained, remaining: plans.filter((p) => !ready.includes(p.id)).map((p) => p.id) };
}

/** Unloads ComfyUI's models so the training has the whole card; ComfyUI itself stays open. */
async function freeComfy(env: NodeJS.ProcessEnv): Promise<void> {
  try {
    await fetchWithTimeout(`${comfyUrl(env)}/free`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }) }, 30_000);
  } catch {
    // ComfyUI closed: nothing to free.
  }
}
