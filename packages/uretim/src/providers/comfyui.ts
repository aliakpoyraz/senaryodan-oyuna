import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import type { ImageProvider, ImageRequest, ImageResult, VideoProvider, VideoRequest, VideoResult, VideoSettings } from "../types";
import { expectOk, fetchWithTimeout, sha256, sleep, sniffImage, sniffVideo, stableJson, tempOutBase } from "../util";

/** ComfyUI API-format workflow: `{ [nodeId]: { class_type, inputs } }`. */
export type Workflow = Record<string, unknown>;

export interface ComfyUIOptions {
  /** Default http://127.0.0.1:8188 (COMFYUI_URL). */
  url?: string;
  /** Text-to-image workflow (required). */
  workflow: Workflow;
  /** Variant that reads `{{reference}}` (IPAdapter, FLUX.2 klein…); without it references are ignored. */
  referenceWorkflow?: Workflow;
  /** Variant for two characters: reads `{{reference}}` and `{{reference2}}`. */
  referenceWorkflow2?: Workflow;
  /** Total wait for one image, queue time included. Default 10 min. */
  timeoutMs?: number;
  pollMs?: number;
  requestTimeoutMs?: number;
}

export interface PlaceholderValues {
  prompt: string;
  negative: string;
  seed: number;
  width: number;
  height: number;
  reference?: string;
  reference2?: string;
  /** Video workflows: the uploaded first frame, clip length and frame rate. */
  image?: string;
  frames?: number;
  fps?: number;
  /** Two-stage video workflows: the first stage's size, half the final size. */
  base_width?: number;
  base_height?: number;
  /** Lip-sync workflows: the uploaded voice file and its length in seconds. */
  audio?: string;
  duration?: number;
  /** Speaking clips (MiniMax H3): the words the person in the picture says. */
  line?: string;
  /** Character LoRA workflows: the LoRA files (ComfyUI loras folder) and their strengths. */
  lora1?: string;
  lora1_strength?: number;
  lora2?: string;
  lora2_strength?: number;
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g;

/**
 * Replaces `{{name}}` in every string of the workflow. A string that is exactly
 * one placeholder takes the value's own type (numbers stay numbers); otherwise
 * the value is spliced in as text. Unknown or unfilled placeholders throw.
 */
export function fillWorkflow(template: Workflow, values: PlaceholderValues): Workflow {
  const lookup = (name: string): string | number => {
    const value = (values as unknown as Record<string, string | number | undefined>)[name];
    if (value === undefined) throw new Error(`İş akışında doldurulamayan yer tutucu: {{${name}}}`);
    return value;
  };
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") {
      const whole = /^\{\{(\w+)\}\}$/.exec(node);
      if (whole) return lookup(whole[1]!);
      return node.replace(PLACEHOLDER, (_m, name: string) => String(lookup(name)));
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
    }
    return node;
  };
  return walk(template) as Workflow;
}

export function workflowUses(template: Workflow, name: string): boolean {
  return JSON.stringify(template).includes(`{{${name}}}`);
}

export function loadWorkflow(file: string): Workflow {
  if (!existsSync(file)) throw new Error(`ComfyUI iş akışı bulunamadı: ${file}`);
  const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`ComfyUI iş akışı API biçiminde bir nesne olmalı: ${file}`);
  }
  // Keys starting with "_" (e.g. "_comment") are documentation, not nodes.
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => !k.startsWith("_")));
}

/**
 * The `_defaults` key of a video workflow: the size, length and frame rate the
 * model is tuned for, so switching the workflow file switches them too.
 */
export function loadVideoDefaults(file: string, fallback: VideoSettings): VideoSettings {
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { _defaults?: Partial<VideoSettings> };
  const d = parsed._defaults ?? {};
  const int = (v: unknown, f: number) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : f);
  const frames = int(d.frames, fallback.frames);
  const clipSeconds = typeof d.clipSeconds === "number" && d.clipSeconds > 0 ? d.clipSeconds : fallback.clipSeconds;
  return {
    width: int(d.width, fallback.width),
    height: int(d.height, fallback.height),
    frames,
    fps: int(d.fps, fallback.fps),
    negative: typeof d.negative === "string" ? d.negative : fallback.negative,
    frameStep: int(d.frameStep, fallback.frameStep),
    ...(int(d.frameOffset, 0) ? { frameOffset: int(d.frameOffset, 1) } : {}),
    ...(int(d.minFrames, 0) ? { minFrames: int(d.minFrames, 1) } : {}),
    // Without a declared maximum the default length is the longest the workflow is tuned for.
    maxFrames: Math.max(frames, int(d.maxFrames, frames)),
    ...(clipSeconds !== undefined ? { clipSeconds } : {}),
    audio: typeof d.audio === "boolean" ? d.audio : fallback.audio,
  };
}

const AUDIO_MIME: Record<string, string> = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".flac": "audio/flac", ".m4a": "audio/mp4" };

interface HistoryImage {
  filename: string;
  subfolder?: string;
  type?: string;
}

interface HistoryEntry {
  /** Output nodes put files under `images`, `gifs`, `videos`… depending on the node. */
  outputs?: Record<string, Record<string, unknown>>;
  status?: { status_str?: string; completed?: boolean; messages?: unknown[] };
}

const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|mkv|gif)$/i;

/** The failing node and ComfyUI's own message ("Allocation on device…"), else the raw status messages. */
function executionError(messages: unknown[] | undefined): string {
  for (const m of messages ?? []) {
    if (!Array.isArray(m) || m[0] !== "execution_error") continue;
    const e = (m[1] ?? {}) as { node_id?: string; node_type?: string; exception_type?: string; exception_message?: string };
    const where = e.node_type ? `${e.node_type}${e.node_id ? ` (düğüm ${e.node_id})` : ""}: ` : "";
    return `${where}${(e.exception_message ?? e.exception_type ?? "").trim().slice(0, 600)}`;
  }
  return JSON.stringify(messages ?? []).slice(0, 400);
}

function outputFiles(entry: HistoryEntry): HistoryImage[] {
  return Object.values(entry.outputs ?? {}).flatMap((o) =>
    Object.values(o ?? {})
      .filter(Array.isArray)
      .flat()
      .filter((x): x is HistoryImage => !!x && typeof (x as HistoryImage).filename === "string"),
  );
}

interface ClientOptions {
  url?: string;
  timeoutMs?: number;
  pollMs?: number;
  requestTimeoutMs?: number;
}

/** HTTP side shared by the image and video providers: upload, queue, poll, download, cancel. */
class ComfyUIClient {
  protected readonly url: string;
  private readonly clientId = randomUUID();

  constructor(private readonly client: ClientOptions) {
    this.url = (client.url ?? "http://127.0.0.1:8188").replace(/\/+$/, "");
  }

  protected get requestTimeout(): number {
    return this.client.requestTimeoutMs ?? 30_000;
  }

  /**
   * POST /upload/image (multipart, field `image`); returns the name LoadImage expects. ComfyUI
   * takes voice files through the same endpoint, and LoadAudio reads them from the same folder.
   */
  async upload(file: string): Promise<string> {
    const bytes = readFileSync(file);
    const kind = sniffImage(bytes);
    const ext = kind?.ext ?? extname(file).toLowerCase();
    const mime = kind?.mime ?? AUDIO_MIME[ext] ?? "application/octet-stream";
    // Content-addressed name: the same portrait is uploaded once and never clashes.
    const name = `oyun-ref-${sha256(bytes).slice(0, 16)}${ext}`;
    const form = new FormData();
    form.append("image", new Blob([bytes], { type: mime }), name);
    form.append("overwrite", "true");
    form.append("type", "input");
    const res = await fetchWithTimeout(`${this.url}/upload/image`, { method: "POST", body: form }, this.requestTimeout);
    await expectOk(res, `ComfyUI görsel yükleme (${basename(file)})`);
    const json = (await res.json()) as { name?: string; subfolder?: string };
    if (!json.name) throw new Error("ComfyUI yükleme yanıtında name yok");
    return json.subfolder ? `${json.subfolder}/${json.name}` : json.name;
  }

  protected async download(file: HistoryImage, id: string): Promise<{ bytes: Uint8Array; contentType: string | null }> {
    const params = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder ?? "", type: file.type ?? "output" });
    const res = await fetchWithTimeout(`${this.url}/view?${params}`, { method: "GET" }, Math.max(this.requestTimeout, 120_000));
    await expectOk(res, `ComfyUI dosya indirme (${id})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0) throw new Error(`ComfyUI boş dosya döndürdü: ${id}`);
    return { bytes, contentType: res.headers.get("content-type") };
  }

  protected async queue(prompt: Workflow): Promise<string> {
    const res = await fetchWithTimeout(
      `${this.url}/prompt`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, client_id: this.clientId }) },
      this.requestTimeout,
    );
    await expectOk(res, "ComfyUI iş akışını reddetti (düğüm adlarını ve modelleri $KITAP_STUDIO/uretim/README.md'ye göre denetleyin)");
    const json = (await res.json()) as { prompt_id?: string; node_errors?: Record<string, unknown> };
    if (json.node_errors && Object.keys(json.node_errors).length > 0) {
      throw new Error(`ComfyUI düğüm hatası: ${JSON.stringify(json.node_errors).slice(0, 400)}`);
    }
    if (!json.prompt_id) throw new Error("ComfyUI yanıtında prompt_id yok");
    return json.prompt_id;
  }

  /** Polls GET /history/{id}; on timeout removes the job from the queue and interrupts it if running. */
  protected async waitFor(promptId: string, id: string, want: "image" | "video"): Promise<HistoryImage> {
    const timeoutMs = this.client.timeoutMs ?? 10 * 60_000;
    const pollMs = this.client.pollMs ?? 1000;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const res = await fetchWithTimeout(`${this.url}/history/${encodeURIComponent(promptId)}`, { method: "GET" }, this.requestTimeout);
      await expectOk(res, "ComfyUI geçmişi");
      const entry = ((await res.json()) as Record<string, HistoryEntry>)[promptId];
      if (entry) {
        if (entry.status?.status_str === "error") throw new Error(`ComfyUI üretimi hata verdi (${id}): ${executionError(entry.status.messages)}`);
        const files = outputFiles(entry).filter((f) => (want === "video" ? VIDEO_EXT : IMAGE_EXT).test(f.filename));
        const file = files.find((i) => (i.type ?? "output") === "output") ?? files[0];
        if (file) return file;
        if (entry.status?.completed) {
          const node = want === "video" ? "SaveVideo" : "SaveImage";
          throw new Error(`ComfyUI iş akışı ${want === "video" ? "video" : "görsel"} üretmedi (${id}); ${node} düğümü var mı?`);
        }
      }
      await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
    }
    await this.cancel(promptId);
    throw new Error(`ComfyUI ${Math.round(timeoutMs / 1000)} sn içinde bitirmedi (${id}); iş kuyruktan silindi.`);
  }

  protected async cancel(promptId: string): Promise<void> {
    const post = (path: string, body: unknown) =>
      fetchWithTimeout(
        `${this.url}${path}`,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
        5000,
      ).catch(() => undefined);
    await post("/queue", { delete: [promptId] });
    // Interrupt only if our job is the one running now.
    const res = await fetchWithTimeout(`${this.url}/queue`, { method: "GET" }, 5000).catch(() => undefined);
    const queue = res?.ok ? ((await res.json().catch(() => ({}))) as { queue_running?: unknown[][] }) : {};
    if (queue.queue_running?.some((item) => Array.isArray(item) && item[1] === promptId)) {
      await post("/interrupt", { prompt_id: promptId });
    }
  }
}

export class ComfyUIProvider extends ComfyUIClient implements ImageProvider {
  readonly name = "comfyui";
  readonly maxReferences: number;
  /** Index n-1: the workflow for n references. */
  private readonly byCount: Workflow[];

  constructor(private readonly opts: ComfyUIOptions) {
    super(opts);
    const one = opts.referenceWorkflow && workflowUses(opts.referenceWorkflow, "reference") ? opts.referenceWorkflow : undefined;
    const two = one && opts.referenceWorkflow2 && workflowUses(opts.referenceWorkflow2, "reference2") ? opts.referenceWorkflow2 : undefined;
    this.byCount = [one, two].filter((w): w is Workflow => !!w);
    this.maxReferences = this.byCount.length;
  }

  cacheKey(): string {
    return `comfyui|${sha256(stableJson([this.opts.workflow, this.opts.referenceWorkflow ?? null, this.opts.referenceWorkflow2 ?? null]))}`;
  }

  async generate(req: ImageRequest): Promise<ImageResult> {
    const refs = (req.references ?? []).slice(0, this.maxReferences);
    const template = refs.length > 0 ? this.byCount[refs.length - 1]! : this.opts.workflow;
    const [reference, reference2] = await Promise.all(refs.map((r) => this.upload(r)));
    const prompt = fillWorkflow(template, {
      prompt: req.prompt,
      negative: req.negative ?? "",
      seed: req.seed ?? Math.floor(Math.random() * 2 ** 32),
      width: req.width,
      height: req.height,
      reference,
      reference2,
    });

    const promptId = await this.queue(prompt);
    const image = await this.waitFor(promptId, req.id, "image");
    const { bytes, contentType } = await this.download(image, req.id);
    const kind = sniffImage(bytes) ?? { mime: contentType ?? "image/png", ext: extname(image.filename) || ".png" };
    const file = `${req.outBase ?? tempOutBase(req.id)}${kind.ext}`;
    writeFileSync(file, bytes);
    return { file, mime: kind.mime };
  }
}

/** One character's LoRA (written by `kitap lora`). */
export interface CharacterLora {
  /** File name in ComfyUI's loras folder. */
  lora: string;
  /** Word the LoRA was trained on; written at the start of the prompt. */
  trigger: string;
  strength?: number;
}

/** `lora/loralar.json` of a run: character id → its LoRA. */
export interface LoraRegistry {
  characters: Record<string, CharacterLora>;
}

export interface ComfyUILoraOptions extends ClientOptions {
  /** Without a LoRA (no character, or one without a LoRA): the plain text-to-image workflow. */
  workflow: Workflow;
  /** Reads `{{lora1}}` and `{{lora1_strength}}`. */
  loraWorkflow: Workflow;
  /** Two characters: also `{{lora2}}` and `{{lora2_strength}}`. */
  loraWorkflow2?: Workflow;
  registry: LoraRegistry;
  /** Default strength of one LoRA (hoca: 0.8). */
  strength?: number;
  /** Strength of each of two LoRAs in one image. Default 0.8 (hoca: 0.8 and 0.8, or 0.5 and 0.8). */
  strength2?: number;
}

/**
 * Character LoRAs (Z-Image Turbo, ai-toolkit): an image of characters that have a LoRA in the
 * registry is made with their LoRAs chained (at most two) and their trigger words at the start of
 * the prompt, as in the film-orkestrasyon setup. Faces come from the LoRAs, so no portrait goes in
 * as a picture; everything else uses the plain text-to-image workflow.
 */
export class ComfyUILoraProvider extends ComfyUIClient implements ImageProvider {
  readonly name = "comfyui";
  readonly maxReferences: number;
  readonly referenceImages = false;

  constructor(private readonly opts: ComfyUILoraOptions) {
    super(opts);
    this.maxReferences = opts.loraWorkflow2 ? 2 : 1;
  }

  cacheKey(): string {
    return `comfyui-lora|${sha256(stableJson([this.opts.workflow, this.opts.loraWorkflow, this.opts.loraWorkflow2 ?? null, this.opts.registry, this.opts.strength ?? null, this.opts.strength2 ?? null]))}`;
  }

  /** The characters of a request that have a LoRA, most important first, at most two. */
  lorasFor(req: Pick<ImageRequest, "characters">): CharacterLora[] {
    const seen = new Set<string>();
    return (req.characters ?? [])
      .filter((id) => !seen.has(id) && seen.add(id))
      .map((id) => this.opts.registry.characters[id])
      .filter((l): l is CharacterLora => !!l)
      .slice(0, this.maxReferences);
  }

  async generate(req: ImageRequest): Promise<ImageResult> {
    const loras = this.lorasFor(req);
    const template = loras.length === 2 ? this.opts.loraWorkflow2! : loras.length === 1 ? this.opts.loraWorkflow : this.opts.workflow;
    const strength = (l: CharacterLora) => l.strength ?? (loras.length === 2 ? (this.opts.strength2 ?? 0.8) : (this.opts.strength ?? 0.8));
    const prompt = fillWorkflow(template, {
      prompt: loras.length ? `${loras.map((l) => l.trigger).join(", ")}. ${req.prompt}` : req.prompt,
      negative: req.negative ?? "",
      seed: req.seed ?? Math.floor(Math.random() * 2 ** 32),
      width: req.width,
      height: req.height,
      ...(loras[0] ? { lora1: loras[0].lora, lora1_strength: strength(loras[0]) } : {}),
      ...(loras[1] ? { lora2: loras[1].lora, lora2_strength: strength(loras[1]) } : {}),
    });
    const promptId = await this.queue(prompt);
    const image = await this.waitFor(promptId, req.id, "image");
    const { bytes, contentType } = await this.download(image, req.id);
    const kind = sniffImage(bytes) ?? { mime: contentType ?? "image/png", ext: extname(image.filename) || ".png" };
    const file = `${req.outBase ?? tempOutBase(req.id)}${kind.ext}`;
    writeFileSync(file, bytes);
    return { file, mime: kind.mime };
  }
}

/** Reads a run's `lora/loralar.json`; a missing file is an empty registry. */
export function loadLoraRegistry(file: string | undefined): LoraRegistry {
  if (!file || !existsSync(file)) return { characters: {} };
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<LoraRegistry>;
  return { characters: parsed.characters ?? {} };
}

export interface ComfyUIVideoOptions extends ClientOptions {
  /** Image-to-video workflow; must read `{{image}}` (a LoadImage input). Lip-sync workflows also read `{{audio}}`. */
  workflow: Workflow;
  settings: VideoSettings;
}

/** Image-to-video: uploads the shot's still, runs the workflow, downloads the clip. */
export class ComfyUIVideoProvider extends ComfyUIClient implements VideoProvider {
  readonly name = "comfyui";
  readonly settings: VideoSettings;
  /** Lip-sync workflow: reads the line's voice (`{{audio}}`). */
  readonly takesAudio: boolean;
  /** Speaking workflow: the model says the line (`{{line}}`) itself. */
  readonly speaks: boolean;

  constructor(private readonly opts: ComfyUIVideoOptions) {
    // A clip takes minutes, not seconds: default wait 30 min.
    super({ ...opts, timeoutMs: opts.timeoutMs ?? 30 * 60_000 });
    if (!workflowUses(opts.workflow, "image")) {
      throw new Error("Video iş akışı {{image}} yer tutucusunu kullanmıyor (LoadImage düğümünün image girişine yazılmalı).");
    }
    this.settings = opts.settings;
    this.takesAudio = workflowUses(opts.workflow, "audio");
    this.speaks = workflowUses(opts.workflow, "line");
  }

  cacheKey(): string {
    return `comfyui-video|${sha256(stableJson(this.opts.workflow))}`;
  }

  async generate(req: VideoRequest): Promise<VideoResult> {
    if (this.takesAudio && (!req.audio || !req.duration)) throw new Error(`Dudak senkronu iş akışı ses dosyası ister (${req.id})`);
    if (this.speaks && !req.line) throw new Error(`Konuşan klip iş akışı repliğin sözlerini ister (${req.id})`);
    const [image, audio] = await Promise.all([this.upload(req.image), this.takesAudio && req.audio ? this.upload(req.audio) : undefined]);
    const prompt = fillWorkflow(this.opts.workflow, {
      prompt: req.prompt,
      negative: req.negative ?? "",
      seed: req.seed ?? Math.floor(Math.random() * 2 ** 32),
      width: req.width,
      height: req.height,
      base_width: Math.round(req.width / 2),
      base_height: Math.round(req.height / 2),
      image,
      frames: req.frames,
      fps: req.fps,
      audio,
      duration: req.duration,
      line: req.line,
    });
    const promptId = await this.queue(prompt);
    const out = await this.waitFor(promptId, req.id, "video");
    const { bytes, contentType } = await this.download(out, req.id);
    const kind = sniffVideo(bytes) ?? { mime: contentType ?? "video/mp4", ext: extname(out.filename) || ".mp4" };
    const file = `${req.outBase ?? tempOutBase(req.id)}${kind.ext}`;
    writeFileSync(file, bytes);
    return { file, mime: kind.mime };
  }
}
