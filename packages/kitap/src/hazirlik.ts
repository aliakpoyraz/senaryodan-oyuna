import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import {
  alignSpeech,
  checkWorkflow,
  comfyUrl,
  createImageProvider,
  createLipsyncProvider,
  createVideoProvider,
  createVoiceProvider,
  fetchWithTimeout,
  imageWorkflowFiles,
  lipsyncFrames,
  lipsyncSettings,
  lipsyncWorkflowFile,
  loadStyle,
  LORA_PRESETS,
  loraModel,
  loraPaths,
  loadVoices,
  loadWorkflow,
  MINIMAX_IMAGE_MODEL,
  MINIMAX_PRICE_PER_SECOND,
  MINIMAX_VIDEO_MODEL,
  minimaxResolution,
  PiperVoiceProvider,
  resolveVoiceMode,
  sha256,
  speakingFrames,
  spokenLine,
  videoFrames,
  videoWorkflowFile,
  type ImageMode,
  type ImageProvider,
  type ObjectInfo,
  type VideoMode,
  type VideoProvider,
  type VoiceMode,
  type WorkflowIssue,
} from "@oyun/uretim";
import { launchBrowser } from "./arayuz";

/**
 * `kitap hazirlik`: everything a game needs from this computer, checked before the pipeline starts,
 * so a missing model or a full GPU shows up in minutes instead of hours into production. The first
 * time (and whenever ComfyUI, the GPU or a workflow changes) it also produces one portrait, one shot
 * per reference count, one clip of the longest length at full size and one lip-sync clip: the
 * worst case for memory. The timings it measures replace the guessed `--tahmin` rates.
 */

export type Level = "tamam" | "bilgi" | "uyari" | "hata";

export interface Finding {
  level: Level;
  text: string;
  /** What to do about it. */
  fix?: string;
}

export interface ReadinessOptions {
  /** The studio folder: the stamp goes to its `runs/`, the free disk is measured there. */
  studio: string;
  /** Default `<studio>/uretim`. */
  configDir?: string;
  image?: ImageMode;
  video?: VideoMode;
  voice?: VoiceMode;
  lipsync?: boolean;
  /** "auto": skip the test production when one already passed with the same ComfyUI, GPU and workflows. */
  smoke?: "auto" | "always" | "never";
  /** Node, disk, browser and Claude Code; off when `kitap uret` checks only what production needs. */
  general?: boolean;
  env?: NodeJS.ProcessEnv;
  /** Called as each finding comes, so a long test production shows progress. */
  report?: (finding: Finding) => void;
  /** Stand-in for starting Chrome or Edge (tests). */
  browser?: () => Promise<boolean>;
}

export interface ReadinessReport {
  ready: boolean;
  findings: Finding[];
}

/** The last passed test production, beside the runs (git ignores `runs/`). */
export const STAMP = join("runs", ".hazirlik.json");

interface Stamp {
  at: string;
  /** ComfyUI address, version, GPU and the workflows tested; a change runs the test again. */
  key: string;
  rates: {
    image?: { workflow: string; seconds: number };
    clip?: { workflow: string; seconds: number };
  };
}

const GB = 1024 ** 3;
const gb = (bytes: number) => `${(bytes / GB).toFixed(1).replace(".", ",")} GB`;
const elapsed = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} sn` : `${Math.floor(s / 60)} dk ${s % 60} sn`;
};
const fileHash = (file: string) => sha256(readFileSync(file)).slice(0, 16);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Node versions the repo runs on (same rule as windows/KURULUM.cmd). */
function nodeOk(version = process.versions.node): boolean {
  const [a = 0, b = 0] = version.split(".").map(Number);
  return a > 22 || (a === 22 && b >= 12) || (a === 20 && b >= 19);
}

function readStamp(studio: string): Stamp | undefined {
  try {
    return JSON.parse(readFileSync(join(studio, STAMP), "utf8")) as Stamp;
  } catch {
    return undefined;
  }
}

/**
 * URETIM_GORSEL_SN / URETIM_KLIP_SN from the last test production, for `kitap uret --tahmin`, when
 * the same workflows are in use and the variables are not set by hand.
 */
export function measuredRates(studio: string, env: NodeJS.ProcessEnv = process.env, configDir = join(studio, "uretim")): Record<string, string> {
  const stamp = readStamp(studio);
  const out: Record<string, string> = {};
  if (!stamp) return out;
  try {
    const { image, clip } = stamp.rates;
    if (!env.URETIM_GORSEL_SN && image && fileHash(imageWorkflowFiles({ env, configDir }).txt2img) === image.workflow) out.URETIM_GORSEL_SN = String(Math.max(1, Math.round(image.seconds)));
    if (!env.URETIM_KLIP_SN && clip && fileHash(videoWorkflowFile({ env, configDir })) === clip.workflow) out.URETIM_KLIP_SN = String(Math.max(1, Math.round(clip.seconds)));
  } catch {
    /* a workflow file is missing: keep the guessed rates */
  }
  return out;
}

async function getJson<T>(url: string, timeoutMs: number, headers: Record<string, string> = {}): Promise<{ status: number; body?: T }> {
  const res = await fetchWithTimeout(url, { method: "GET", headers }, timeoutMs);
  if (!res.ok) return { status: res.status };
  return { status: res.status, body: (await res.json()) as T };
}

interface SystemStats {
  system?: { comfyui_version?: string; ram_total?: number };
  devices?: { name?: string; type?: string; vram_total?: number }[];
}

/** "cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync" → "NVIDIA GeForce RTX 4090". */
const gpuName = (name = "") => name.replace(/^\w+:\d+\s*/, "").replace(/\s*:.*$/, "").trim() || "bilinmeyen aygıt";

/** Which installer brings a model file. */
function installer(file: string): string {
  if (/ltx|klein-9b|qwen_3_8b|flux2-vae/i.test(file)) return "studio\\uretim\\ltx-kur.cmd indirir";
  if (/klein-4b|qwen_3_4b/i.test(file)) return "studio\\uretim\\klein-kur.cmd indirir";
  return "studio/uretim/README.md'deki model listesine bakın";
}

function describeIssue(issue: WorkflowIssue, file: string): Finding {
  const where = basename(file);
  switch (issue.kind) {
    case "dugum":
      return { level: "hata", text: `ComfyUI "${issue.classType}" düğümünü tanımıyor (${where})`, fix: "ComfyUI'yi güncelleyin (Comfy Desktop: Ayarlar > Güncelle); eklenti düğümüyse README'deki eklentiyi kurun" };
    case "model":
      return issue.seenAs
        ? { level: "hata", text: `model başka klasörde: ${issue.value} (${where})`, fix: `ComfyUI onu "${issue.seenAs}" olarak görüyor; dosyayı model klasörünün kökündeki yerine taşıyın` }
        : { level: "hata", text: `model eksik: ${issue.value} (${issue.classType}, ${where})`, fix: installer(issue.value ?? "") };
    case "deger":
      return { level: "hata", text: `${issue.classType}.${issue.input} = "${issue.value}" bu ComfyUI'de yok (${where})`, fix: "ComfyUI'yi güncelleyin" };
  }
}

/** A grey PNG: the first frame for a test clip when no image model is in use. */
export function solidPng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x80)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** `seconds` of a voice-like hum (a 140 Hz tone that swells four times a second), 16-bit mono WAV. */
export function toneWav(seconds: number, rate = 24_000): Buffer {
  const samples = Math.round(seconds * rate);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const t = i / rate;
    const v = Math.sin(2 * Math.PI * 140 * t) * (0.25 + 0.2 * Math.sin(2 * Math.PI * 4 * t));
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8, "latin1");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36, "latin1");
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

const PORTRAIT =
  "full-length photograph of a single person: a man in his fifties with a short grey beard, weathered face, navy wool coat, dark trousers, worn leather boots; standing, facing the camera, neutral expression, plain mid-grey studio backdrop, soft even studio light, 85mm lens";
const SHOT =
  "medium shot from the waist up, 50mm lens, the person from image 1 stands at the wet railing of an old ferry at night, cold blue light from the deck lamps, light rain, the dark sea behind him";
const CLIP =
  "The camera holds still on the man at the railing. He breathes slowly, rain drifts past the deck lamps and the sea moves behind him; he turns his head a little toward the water. Rain patters on the metal deck and a distant ferry horn sounds once. No text or captions appear.";
const LIP = "A medium shot; the camera stays still. The man speaks calmly to someone just off camera, his face relaxed. No text or captions appear.";
const TALK = "A medium shot; the camera stays still, and the light and the background stay exactly as in the first frame. The man faces the person he is talking to, with natural blinks and small head movements. Right away, in a natural conversational voice, the man (S1) says,";
const LINE = "Bu bir deneme cümlesi. Rüzgâr dindi, vapur birazdan iskeleye yanaşacak.";

/** Runs every check that applies to the given production settings. */
export async function checkReadiness(opts: ReadinessOptions): Promise<ReadinessReport> {
  const env = opts.env ?? process.env;
  const configDir = opts.configDir ?? join(opts.studio, "uretim");
  const image = opts.image ?? "threejs";
  const video = opts.video ?? "none";
  const lipsync = opts.lipsync !== false;
  const findings: Finding[] = [];
  const add = (level: Level, text: string, fix?: string) => {
    const finding: Finding = { level, text, ...(fix ? { fix } : {}) };
    findings.push(finding);
    opts.report?.(finding);
  };
  const failed = () => findings.some((f) => f.level === "hata");

  // --- this computer ---
  if (opts.general !== false) {
    if (nodeOk()) add("tamam", `Node ${process.versions.node}`);
    else add("hata", `Node ${process.versions.node} eski`, "windows\\KURULUM.cmd taşınabilir Node 24 kurar");
    try {
      const fs = statfsSync(opts.studio);
      const free = fs.bavail * fs.bsize;
      const want = video === "comfyui" ? 20 * GB : 2 * GB;
      if (free < 2 * GB) add("hata", `diskte ${gb(free)} boş`, "yer açın");
      else if (free < want) add("uyari", `diskte ${gb(free)} boş; kliplerle bir oyun birkaç GB tutar`, "yer açın");
      else add("tamam", `disk: ${gb(free)} boş`);
    } catch {
      /* statfs is missing on very old Node: the Node check already says so */
    }
    const browser = await (opts.browser ?? (async () => {
      const b = await launchBrowser();
      await b?.close();
      return !!b;
    }))().catch(() => false);
    if (browser) add("tamam", "tarayıcı (arayüz önizlemesi): var");
    else add("hata", "Chrome ya da Edge başlatılamadı: arayüz hakemi ekran görüntüsü olmadan karar veremez", "Chrome kurun ya da KITAP_TARAYICI=<tarayıcının yolu> verin");
    const claude = spawnSync("claude", ["--version"], { encoding: "utf8", timeout: 20_000, shell: process.platform === "win32" });
    if (claude.status === 0) add("tamam", `Claude Code ${String(claude.stdout).trim()}`);
    else add("uyari", "claude komutu bulunamadı (gözetimsiz koşu için gerekir)", "windows\\CLAUDE-GIRIS.cmd");
  }

  // --- ComfyUI ---
  let info: ObjectInfo | undefined;
  let stats: SystemStats | undefined;
  const url = comfyUrl(env);
  const workflows: { what: string; file: string }[] = [];
  let speaks = false;
  // Errors from here to the end of the workflow checks stop the test production; others do not.
  const comfyStart = findings.length;
  const comfyFailed = () => findings.slice(comfyStart).some((f) => f.level === "hata");
  if (image === "comfyui" || video === "comfyui") {
    try {
      stats = (await getJson<SystemStats>(`${url}/system_stats`, 5000)).body;
    } catch {
      stats = undefined;
    }
    if (!stats) {
      let elsewhere: string | undefined;
      if (!env.COMFYUI_URL) {
        for (const other of ["http://127.0.0.1:8000"]) {
          const ok = await getJson(`${other}/system_stats`, 3000).then((r) => !!r.body, () => false);
          if (ok) elsewhere = other;
        }
      }
      if (elsewhere) add("hata", `ComfyUI ${url}'de değil, ${elsewhere}'de çalışıyor`, `COMFYUI_URL=${elsewhere} verin (windows\\YENI-OYUN.cmd kendisi bulur)`);
      else add("hata", `ComfyUI'ye ulaşılamadı: ${url}`, "Comfy Desktop'u açın; başka adresteyse COMFYUI_URL verin");
    } else {
      const device = stats.devices?.[0];
      const vram = device?.vram_total ?? 0;
      const ram = stats.system?.ram_total ?? 0;
      add("tamam", `ComfyUI ${url} (sürüm ${stats.system?.comfyui_version ?? "?"}; ${gpuName(device?.name)}, ${gb(vram)} VRAM; ${gb(ram)} RAM)`);
      if (device?.type === "cpu") add("hata", "ComfyUI ekran kartını görmüyor (CPU modunda)", "ComfyUI'yi --cpu olmadan, NVIDIA sürücüsü güncel olarak başlatın");
      const ltx = video === "comfyui" && /ltx/i.test(basename(videoWorkflowFile({ env, configDir })));
      if (ltx && vram > 0 && vram < 22 * GB) add("uyari", `LTX 2.5 24 GB için ayarlı; ${gb(vram)} VRAM'de bellek yetmeyebilir (deneme üretimi gösterir)`);
      if (ltx && ram > 0 && ram < 46 * GB) add("uyari", `sistem belleği ${gb(ram)}: LTX 2.5'in modelleri (~37 GB) kart ile RAM arasında taşınır, 64 GB önerilir (tahmin)`);
      const queue = await getJson<{ queue_running?: unknown[]; queue_pending?: unknown[] }>(`${url}/queue`, 5000).catch(() => undefined);
      const waiting = (queue?.body?.queue_running?.length ?? 0) + (queue?.body?.queue_pending?.length ?? 0);
      if (waiting > 0) add("uyari", `ComfyUI kuyruğunda ${waiting} iş var; üretim onların arkasında bekler`);
      try {
        info = (await getJson<ObjectInfo>(`${url}/object_info`, 60_000)).body;
      } catch (error) {
        add("hata", `ComfyUI düğüm listesi alınamadı: ${message(error)}`);
      }
    }

    try {
      if (image === "comfyui") {
        const files = imageWorkflowFiles({ env, configDir });
        workflows.push({ what: "görsel", file: files.txt2img });
        if (files.ref) workflows.push({ what: "görsel (1 referans)", file: files.ref });
        if (files.ref2) workflows.push({ what: "görsel (2 referans)", file: files.ref2 });
        if (LORA_PRESETS.includes((env.COMFYUI_GORSEL ?? "").trim().toLowerCase())) {
          // kitap lora draws the training sets with FLUX.2 klein and trains with AI Toolkit.
          const klein = imageWorkflowFiles({ env: { ...env, COMFYUI_GORSEL: "klein", COMFYUI_WORKFLOW: undefined, COMFYUI_WORKFLOW_REF: undefined, COMFYUI_WORKFLOW_REF2: undefined }, configDir });
          workflows.push({ what: "LoRA eğitim verisi (klein)", file: klein.txt2img });
          if (klein.ref) workflows.push({ what: "LoRA eğitim verisi (klein, 1 referans)", file: klein.ref });
          const toolkit = env.AI_TOOLKIT_DIR || "D:\\ai-toolkit";
          const python = join(toolkit, "venv", process.platform === "win32" ? "Scripts" : "bin", process.platform === "win32" ? "python.exe" : "python");
          if (!existsSync(python)) add("hata", `karakter LoRA'sı için AI Toolkit yok: ${python}`, "AI_TOOLKIT_DIR'i ai-toolkit klasörüne ayarlayın (film-orkestrasyon\\scripts\\lora_egit.py --kur kurar)");
          else add("tamam", `AI Toolkit: ${toolkit} (karakter LoRA'ları, ${loraModel(env) === "sdxl" ? "RealVisXL SDXL, ~35" : "Z-Image Turbo, ~50"} dk/karakter)`);
          if (loraModel(env) === "sdxl") {
            const ckpt = loraPaths("", env).sdxlCheckpoint;
            if (!ckpt || !existsSync(ckpt)) add("hata", `SDXL LoRA eğitimi için RealVisXL yok: ${ckpt || "(SDXL_CKPT tanımsız)"}`, "studio\\uretim\\realvisxl-kur.cmd ile indirin ya da SDXL_CKPT'yi checkpoint dosyasına ayarlayın");
          }
          if (!env.COMFY_LORA_DIR || !existsSync(env.COMFY_LORA_DIR)) add("hata", `COMFY_LORA_DIR yok ya da bulunamadı: ${env.COMFY_LORA_DIR ?? "(tanımsız)"}`, "ComfyUI'nin models\\loras klasörünü COMFY_LORA_DIR olarak ayarlayın");
        }
      }
      if (video === "comfyui") {
        workflows.push({ what: "klip", file: videoWorkflowFile({ env, configDir }) });
        const lip = lipsync ? lipsyncWorkflowFile({ env, configDir }) : undefined;
        if (lip) {
          workflows.push({ what: "dudak senkronu", file: lip });
          speaks = !!lipsyncSettings({ env, configDir })?.speaks;
        } else if (lipsync && env.COMFYUI_LIPSYNC_WORKFLOW?.trim().toLowerCase() === "yok") add("uyari", "konuşan klipler kapalı (COMFYUI_LIPSYNC_WORKFLOW=yok): replikler ağzı kapalı kliplerin üstünde okunur", "yerel H3 için COMFYUI_LIPSYNC_WORKFLOW=...\\comfyui\\minimax-h3-konusma.json");
        else if (lipsync && env.COMFYUI_LIPSYNC_WORKFLOW?.trim().toLowerCase() !== "yok") add("uyari", "dudak senkronu iş akışı yok; replikler dudak senkronsuz kalır");
      }
    } catch (error) {
      add("hata", message(error));
    }
    const missing = new Set<string>();
    for (const { what, file } of workflows) {
      if (!existsSync(file)) {
        add("hata", `${what} iş akışı bulunamadı: ${file}`);
        continue;
      }
      if (!info) continue;
      const issues = checkWorkflow(loadWorkflow(file), info);
      for (const issue of issues) {
        const finding = describeIssue(issue, file);
        // The same model file or node in several workflows is one problem.
        const key = issue.kind === "model" ? `model:${issue.value}` : issue.kind === "dugum" ? `dugum:${issue.classType}` : finding.text;
        if (missing.has(key)) continue;
        missing.add(key);
        add(finding.level, finding.text, finding.fix);
      }
    }
    if (info && workflows.length && missing.size === 0 && !findings.some((f) => f.text.includes("iş akışı bulunamadı"))) add("tamam", `iş akışları (${workflows.map((w) => basename(w.file)).join(", ")}): düğümler ve modeller tamam`);
  }

  if (image === "api") {
    if (!env.IMAGE_API_URL || !env.IMAGE_API_MODEL) add("hata", "--gorsel api için IMAGE_API_URL ve IMAGE_API_MODEL gerekli");
    else add("tamam", `görsel API: ${env.IMAGE_API_MODEL}`);
  }

  // --- MiniMax H3: runs on MiniMax's servers; only the key and the settings are checked here ---
  if (image === "minimax" || video === "minimax") {
    const parts = [image === "minimax" ? `görsel ${env.MINIMAX_GORSEL_MODEL?.trim() || MINIMAX_IMAGE_MODEL}` : "", video === "minimax" ? `video ${env.MINIMAX_VIDEO_MODEL?.trim() || MINIMAX_VIDEO_MODEL}` : ""].filter(Boolean);
    if (!env.MINIMAX_API_KEY?.trim()) {
      add("hata", "MiniMax için MINIMAX_API_KEY gerekli", "platform.minimax.io > API Keys'ten anahtar alıp windows\\minimax-anahtar.txt dosyasına yapıştırın; hesaba bakiye yükleyin");
    } else {
      try {
        // Builds the provider only to check the model and resolution go together; nothing is sent.
        if (video === "minimax") createVideoProvider("minimax", { env, configDir });
        const resolution = video === "minimax" ? minimaxResolution(env) : undefined;
        add("tamam", `MiniMax H3 (${parts.join(", ")}${resolution ? `, ${resolution}` : ""}): anahtar var; üretim sunucuda yapılır, ekran kartı gerekmez`);
        if (resolution) add("bilgi", `MiniMax klipleri saniyesi ~$${MINIMAX_PRICE_PER_SECOND[resolution]} ile ücretlendirilir (en az 4 sn); tahmini tutarı kitap uret --tahmin yazar`);
        if (video === "minimax" && lipsync) add("bilgi", env.MINIMAX_DUDAK?.trim().toLowerCase() === "ac" ? "MiniMax dudak senkronu açık (deneysel)" : "MiniMax ile dudak senkronu kapalı (açmak için MINIMAX_DUDAK=ac; deneysel)");
      } catch (error) {
        add("hata", message(error));
      }
    }
  }

  const comfyBroken = comfyFailed();

  // --- ffmpeg: clip frames for KK 5, pitch and mp3 for Piper ---
  const voice = resolveVoiceMode(opts.voice ?? "browser", env);
  const ffmpeg = env.FFMPEG_BIN || "ffmpeg";
  let ffmpegOk = false;
  if (video !== "none" || voice === "piper") {
    const run = spawnSync(ffmpeg, ["-version"], { encoding: "utf8", timeout: 15_000 });
    ffmpegOk = run.status === 0;
    if (ffmpegOk) add("tamam", String(run.stdout).split("\n")[0]!.replace(/ Copyright.*$/, "").trim());
    else {
      const loses = [video !== "none" ? "KK 5 kliplerin karelerine bakamaz" : "", video === "minimax" ? "4 sn'den kısa istenen klipler kısaltılamaz" : "", voice === "piper" ? "kadın ve çocuk sesleri inceltilmez" : ""].filter(Boolean).join(", ");
      if (speaks) add("hata", `ffmpeg bulunamadı: konuşan klipler sese oturtulamaz${loses ? `; ${loses}` : ""}`, "studio\\uretim\\piper-kur.cmd ffmpeg'i de kurar; başka yerdeyse FFMPEG_BIN");
      else add("uyari", `ffmpeg bulunamadı: ${loses}`, "studio\\uretim\\piper-kur.cmd ffmpeg'i de kurar; başka yerdeyse FFMPEG_BIN");
    }
  }

  // --- voice ---
  let piper: PiperVoiceProvider | undefined;
  if (opts.voice === "auto") add("bilgi", voice === "elevenlabs" ? "ses: ElevenLabs (ELEVENLABS_API_KEY var; kredi harcar)" : "ses: Piper (ELEVENLABS_API_KEY yok; yerel model, ücretsiz)");
  if (voice === "say" && process.platform !== "darwin") add("hata", "--ses say yalnızca macOS'ta çalışır", "--ses piper ya da otomatik");
  if (voice === "piper") {
    const bin = env.PIPER_BIN || "piper";
    const run = spawnSync(bin, ["--help"], { encoding: "utf8", timeout: 60_000 });
    if (run.status !== 0) add("hata", `Piper çalışmadı (${bin})`, "studio\\uretim\\piper-kur.cmd; başka yerdeyse PIPER_BIN");
    else {
      try {
        const provider = createVoiceProvider("piper", { env, configDir }) as PiperVoiceProvider;
        const speakers = ["narrator", ...Object.keys(loadVoices(configDir).profiles)];
        const models = new Set<string>();
        const lacking = new Set<string>();
        for (const speaker of speakers) {
          try {
            models.add(provider.voice({ id: "hazirlik", text: "", speaker, voice: { profile: speaker, description: "" } }).model);
          } catch (error) {
            lacking.add(message(error));
          }
        }
        const absent = [...models].filter((m) => !existsSync(m) || !existsSync(`${m}.json`));
        for (const m of absent) add("hata", `Piper modeli eksik: ${basename(m)} (${dirname(m)})`, "studio\\uretim\\piper-kur.cmd; başka klasördeyse PIPER_MODEL_DIR");
        for (const l of lacking) add("hata", l);
        if (!absent.length && !lacking.size) {
          add("tamam", `Piper: ${models.size} ses modeli`);
          piper = provider;
        }
      } catch (error) {
        add("hata", `Piper: ${message(error)}`);
      }
    }
  }
  if (voice === "elevenlabs") {
    const key = env.ELEVENLABS_API_KEY?.trim() ?? "";
    const base = (env.ELEVENLABS_API_URL || "https://api.elevenlabs.io").replace(/\/+$/, "");
    if (!key) add("hata", "--ses elevenlabs için ELEVENLABS_API_KEY gerekli");
    else {
      try {
        const res = await getJson<{ tier?: string; character_count?: number; character_limit?: number; voice_slots_used?: number; voice_limit?: number }>(`${base}/v1/user/subscription`, 15_000, { "xi-api-key": key });
        if (res.status === 401 || res.status === 403) add("hata", "ElevenLabs anahtarı geçersiz", "ELEVENLABS_API_KEY'i ElevenLabs > API Keys'ten yeniden alın");
        else if (!res.body) add("hata", `ElevenLabs yanıt vermedi (HTTP ${res.status})`);
        else {
          const s = res.body;
          const left = Math.max(0, (s.character_limit ?? 0) - (s.character_count ?? 0));
          const slots = Math.max(0, (s.voice_limit ?? 0) - (s.voice_slots_used ?? 0));
          const n = (x: number) => x.toLocaleString("tr-TR");
          add("tamam", `ElevenLabs (${s.tier ?? "?"}): kalan ${n(left)} kredi, boş ses yeri ${slots}`);
          if (left < 40_000) add("uyari", `kalan kredi ${n(left)}: tam bir oyun ~30-40 bin kredi harcar; biterse kalan replikler seslendirilmez`);
          if (loadVoices(configDir).elevenlabs.design && slots < 8) {
            add("uyari", `boş ses yeri ${slots}: her oyun karakter sayısı + 1 ses tasarlar`, "ElevenLabs > Voices'tan eski oyunların seslerini silin");
          }
        }
      } catch (error) {
        add("hata", `ElevenLabs'a ulaşılamadı: ${message(error)}`);
      }
    }
  }

  // --- the test production ---
  if ((image === "comfyui" || video === "comfyui") && stats && info) {
    const smoke = opts.smoke ?? "auto";
    if (smoke === "never") {
      if (opts.general !== false) add("uyari", "deneme üretimi yapılmadı (--denemesiz): bellek ve süre doğrulanmadı");
    } else if (comfyBroken) {
      add("uyari", "deneme üretimi yapılmadı: önce ComfyUI hatalarını giderin");
    } else {
      const key = sha256(
        JSON.stringify({ url, version: stats.system?.comfyui_version, gpu: stats.devices?.[0]?.name, image, video, lipsync, files: workflows.map((w) => fileHash(w.file)) }),
      ).slice(0, 16);
      const stamp = readStamp(opts.studio);
      if (smoke === "auto" && stamp?.key === key) {
        add("tamam", `deneme üretimi ${new Date(stamp.at).toLocaleString("tr-TR")} tarihinde bu ayarlarla geçti; tekrarlanmadı (yeniden: --yeniden)`);
      } else {
        await smokeTest({ env, configDir, image, video, lipsync, piper, ffmpeg: ffmpegOk ? ffmpeg : undefined, add, key, studio: opts.studio });
      }
    }
  }

  return { ready: !failed(), findings };
}

async function smokeTest(o: {
  env: NodeJS.ProcessEnv;
  configDir: string;
  image: ImageMode;
  video: VideoMode;
  lipsync: boolean;
  piper?: PiperVoiceProvider;
  ffmpeg?: string;
  add: (level: Level, text: string, fix?: string) => void;
  key: string;
  studio: string;
}): Promise<void> {
  const { env, configDir, add } = o;
  const parts = [o.image === "comfyui" ? "görsel" : "", o.video === "comfyui" ? "en uzun klip" : "", o.video === "comfyui" && o.lipsync ? "dudak senkronu" : ""].filter(Boolean);
  add("bilgi", `deneme üretimi: ${parts.join(", ")}; ilk seferde modeller yüklenir, 10-20 dk sürebilir`);
  const dir = mkdtempSync(join(tmpdir(), "kitap-hazirlik-"));
  const rates: Stamp["rates"] = {};
  let step = "görsel";
  try {
    let still: string;
    if (o.image === "comfyui") {
      const style = loadStyle(configDir);
      const provider = createImageProvider("comfyui", { env, configDir }) as ImageProvider;
      let t = Date.now();
      const portrait = await provider.generate({ id: "hazirlik-portre", prompt: `${PORTRAIT}, ${style.suffix}`, width: style.portrait.width, height: style.portrait.height, seed: 7, outBase: join(dir, "portre") });
      add("tamam", `görsel (portre ${style.portrait.width}×${style.portrait.height}): ${elapsed(Date.now() - t)}, model yükleme dahil`);
      still = portrait.file;
      let seconds = (Date.now() - t) / 1000;
      for (let refs = 1; refs <= provider.maxReferences; refs++) {
        step = `görsel (${refs} referans)`;
        t = Date.now();
        const shot = await provider.generate({
          id: `hazirlik-cekim-${refs}`,
          prompt: `${SHOT}, ${style.suffix}`,
          width: style.shot.width,
          height: style.shot.height,
          seed: 7,
          references: Array.from({ length: refs }, () => portrait.file),
          outBase: join(dir, `cekim-${refs}`),
        });
        seconds = (Date.now() - t) / 1000;
        add("tamam", `görsel (çekim ${style.shot.width}×${style.shot.height}, ${refs} referans): ${elapsed(Date.now() - t)}`);
        still = shot.file;
      }
      rates.image = { workflow: fileHash(imageWorkflowFiles({ env, configDir }).txt2img), seconds };
    } else {
      still = join(dir, "kare.png");
      writeFileSync(still, solidPng(1536, 864));
    }

    if (o.video === "comfyui") {
      step = "klip";
      const provider = createVideoProvider("comfyui", { env, configDir }) as VideoProvider;
      const v = provider.settings;
      const frames = videoFrames(env, v) ?? v.maxFrames;
      const t = Date.now();
      const clip = await provider.generate({ id: "hazirlik-klip", image: still, prompt: CLIP, negative: v.negative, width: v.width, height: v.height, frames, fps: v.fps, seed: 7, outBase: join(dir, "klip") });
      const took = Date.now() - t;
      add("tamam", `klip (${v.width}×${v.height}, ${Math.round((frames - 1) / v.fps)} sn, ${frames} kare; en uzun klip): ${elapsed(took)}, model yükleme dahil`);
      // Back to the workflow's default length, the unit of URETIM_KLIP_SN (same curve as the estimate).
      rates.clip = { workflow: fileHash(videoWorkflowFile({ env, configDir })), seconds: took / 1000 / (frames / v.frames) ** 0.9 };
      if (v.audio && o.ffmpeg) {
        const probe = spawnSync(o.ffmpeg, ["-hide_banner", "-i", clip.file], { encoding: "utf8", timeout: 30_000 });
        if (/Stream #.*Audio:/.test(String(probe.stderr))) add("tamam", "klipte ortam sesi var");
        else add("uyari", "klipte ses izi yok: iş akışı sesi kaydetmiyor olabilir");
      }

      const lipsync = o.lipsync ? createLipsyncProvider("comfyui", { env, configDir }) : undefined;
      if (lipsync) {
        step = "dudak senkronu";
        let audio = join(dir, "ses.wav");
        let durationMs = 3000;
        writeFileSync(audio, toneWav(3));
        if (o.piper) {
          // A real line from the real voice, when the local model is there; a hum otherwise.
          const spoken = await o.piper.speak({ id: "hazirlik-ses", text: LINE, speaker: "narrator", voice: { profile: "narrator", description: "" }, outBase: join(dir, "ses-piper") }).catch(() => undefined);
          if (spoken && spoken.durationMs >= 1000 && spoken.durationMs <= ((lipsync.settings.maxFrames - 1) / lipsync.settings.fps) * 1000) {
            audio = spoken.file;
            durationMs = spoken.durationMs;
          }
        }
        const l = lipsync.settings;
        const seconds = durationMs / 1000;
        const t2 = Date.now();
        const talk = await lipsync.generate({
          id: "hazirlik-dudak",
          image: still,
          audio,
          duration: seconds,
          prompt: lipsync.speaks ? TALK : LIP,
          line: spokenLine(LINE),
          negative: l.negative,
          width: l.width,
          height: l.height,
          frames: lipsync.speaks ? speakingFrames(seconds, l) : lipsyncFrames(seconds, l),
          fps: l.fps,
          seed: 7,
          outBase: join(dir, "dudak"),
        });
        add("tamam", `dudak senkronu (${seconds.toFixed(1).replace(".", ",")} sn ses): ${elapsed(Date.now() - t2)}`);
        if (lipsync.speaks) {
          const fit = await alignSpeech(talk.file, audio, { seconds, fps: l.fps, out: join(dir, "dudak-hizali.mp4"), ffmpeg: o.ffmpeg });
          if (fit.heard) add("tamam", `konuşan klip sese oturtuldu (${fit.cut.toFixed(1).replace(".", ",")} sn kesildi, hız ×${fit.speed.toFixed(2).replace(".", ",")})`);
          else add("uyari", "konuşan klipte konuşma duyulmadı: model Türkçe sözleri söylemiyor olabilir", "ilk oyundan önce kısa bir üretimle ağız hareketine bakın; kötüyse COMFYUI_LIPSYNC_WORKFLOW=yok");
        }
      }
    }
    mkdirSync(join(o.studio, "runs"), { recursive: true });
    writeFileSync(join(o.studio, STAMP), `${JSON.stringify({ at: new Date().toISOString(), key: o.key, rates } satisfies Stamp, null, 2)}\n`);
    add("tamam", "deneme üretimi geçti; süreler --tahmin'e işlendi");
  } catch (error) {
    const text = message(error);
    const fix = /out of memory|outofmemory|allocation on device|cuda error/i.test(text)
      ? "ekran kartı belleği yetmedi: ComfyUI'yi --reserve-vram 2 ile yeniden başlatın; yetmezse COMFYUI_VIDEO_FRAMES=121 ile klipleri 5 sn'ye sabitleyin"
      : /deserializ|header too small|incomplete metadata|safetensors_rust/i.test(text)
        ? "model dosyası bozuk ya da yarım inmiş: studio\\uretim\\ltx-kur.cmd'yi yeniden çalıştırın (eksik baytları tamamlar)"
        : /bitirmedi/.test(text)
        ? "ComfyUI çok yavaş ya da takıldı: ComfyUI penceresine bakın; gerekirse COMFYUI_VIDEO_TIMEOUT_MS'i artırın"
        : "ComfyUI penceresindeki hata satırına bakın";
    add("hata", `deneme üretimi başarısız (${step}): ${text.slice(0, 500)}`, fix);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
