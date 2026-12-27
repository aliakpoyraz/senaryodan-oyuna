import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import type { ImageProvider, ImageRequest, ImageResult, VideoProvider, VideoRequest, VideoResult, VideoSettings } from "../types";
import { type CommandRunner, expectOk, fetchWithTimeout, runCommand, sleep, sniffImage, sniffVideo, tempOutBase } from "../util";

/**
 * MiniMax H3 through MiniMax's own API (platform.minimax.io): stills with MiniMax-H3-Image,
 * clips with MiniMax-H3. Nothing runs on this computer, so no ComfyUI and no graphics card;
 * every successful image and every second of video is billed to the MINIMAX_API_KEY account.
 */

/** Global API. Mainland China accounts use https://api.minimaxi.com (MINIMAX_API_URL). */
export const MINIMAX_API_URL = "https://api.minimax.io";
export const MINIMAX_IMAGE_MODEL = "MiniMax-H3-Image";
export const MINIMAX_VIDEO_MODEL = "MiniMax-H3";
export const MINIMAX_RESOLUTIONS = ["480P", "768P", "1080P", "2K"] as const;
export type MiniMaxResolution = (typeof MINIMAX_RESOLUTIONS)[number];

/** Which resolutions each H3 variant makes (platform.minimax.io, December 2026); unknown models are not checked. */
export const MINIMAX_MODEL_RESOLUTIONS: Record<string, readonly MiniMaxResolution[]> = {
  "MiniMax-H3": ["480P", "768P", "2K"],
  "MiniMax-H3-MG": ["768P", "2K"],
  "MiniMax-H3-Highspeed": ["480P", "768P"],
  "MiniMax-H3-Lite": ["480P", "768P"],
  "MiniMax-H3-NC": ["480P", "768P"],
  "MiniMax-H3-Max": ["480P", "768P", "1080P"],
  "MiniMax-H3-Max-Turbo": ["480P", "768P", "1080P"],
};

/** H3 makes clips of 4-15 whole seconds. */
export const MINIMAX_MIN_SECONDS = 4;
export const MINIMAX_MAX_SECONDS = 15;

/** List price per second of output video (USD, December 2026), for `--tahmin`. */
export const MINIMAX_PRICE_PER_SECOND: Record<MiniMaxResolution, number> = { "480P": 0.05, "768P": 0.08, "1080P": 0.08, "2K": 0.13 };

/**
 * What clip lengths and sizes production asks H3 for. `frameStep` 1 at 24 fps: a clip is whole
 * seconds (`clipFrames` rounds up), and a lip-sync clip is exactly as long as its line. H3 returns
 * at least 4 s; a shorter request is cut to length with ffmpeg. `clipSeconds`: about 5 min a clip
 * on MiniMax's servers (measured by others; not on this project), only for `--tahmin`.
 */
export const MINIMAX_VIDEO_SETTINGS: VideoSettings = {
  width: 1344,
  height: 768,
  frames: 121,
  fps: 24,
  negative: "",
  frameStep: 1,
  maxFrames: 1 + MINIMAX_MAX_SECONDS * 24,
  clipSeconds: 300,
  audio: true,
};

interface ClientOptions {
  apiKey: string;
  /** Default https://api.minimax.io (MINIMAX_API_URL). */
  baseUrl?: string;
  timeoutMs?: number;
  /** Rate limits (429) and overload (529) are retried this many times. Default 4. */
  retries?: number;
  retryDelayMs?: number;
}

function mime(file: string, kind: "image" | "audio"): string {
  const ext = extname(file).toLowerCase().slice(1);
  if (kind === "audio") return ext === "wav" ? "audio/wav" : "audio/mpeg";
  return ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
}

/** A local file as a data URI: the API takes base64 directly, so nothing is uploaded elsewhere. */
function dataUri(file: string, kind: "image" | "audio"): string {
  return `data:${mime(file, kind)};base64,${readFileSync(file).toString("base64")}`;
}

class MiniMaxClient {
  protected readonly baseUrl: string;

  constructor(protected readonly client: ClientOptions) {
    if (!client.apiKey?.trim()) throw new Error("MINIMAX_API_KEY tanımlı değil (platform.minimax.io > API Keys).");
    this.baseUrl = (client.baseUrl || MINIMAX_API_URL).replace(/\/+$/, "");
  }

  protected headers(): Record<string, string> {
    return { authorization: `Bearer ${this.client.apiKey.trim()}`, "content-type": "application/json" };
  }

  /**
   * POST with retries on 429 and 529 only: generation endpoints are not idempotent and a retried
   * request that had in fact gone through is billed twice, so other errors are not retried.
   */
  protected async post(path: string, body: unknown, what: string, timeoutMs: number): Promise<Response> {
    const retries = this.client.retries ?? 4;
    const delay = this.client.retryDelayMs ?? 5000;
    for (let attempt = 0; ; attempt++) {
      const res = await fetchWithTimeout(`${this.baseUrl}${path}`, { method: "POST", headers: this.headers(), body: JSON.stringify(body) }, timeoutMs);
      if ((res.status === 429 || res.status === 529) && attempt < retries) {
        await res.text().catch(() => "");
        await sleep(delay * 2 ** attempt);
        continue;
      }
      await expectOk(res, what);
      return res;
    }
  }

  protected async download(url: string, what: string, timeoutMs: number): Promise<Uint8Array> {
    const res = await fetchWithTimeout(url, { method: "GET" }, timeoutMs);
    await expectOk(res, what);
    return new Uint8Array(await res.arrayBuffer());
  }
}

export interface MiniMaxImageOptions extends ClientOptions {
  /** Default MiniMax-H3-Image (MINIMAX_GORSEL_MODEL); MiniMax-H3-Image-Highspeed takes the same fields. */
  model?: string;
  /** How many character portraits a shot sends as references (the API takes up to 16). Default 3. */
  maxReferences?: number;
}

/**
 * Stills with MiniMax-H3-Image. A shot with characters goes to /v1/images/edits with their
 * portraits as reference pictures, so faces and clothes stay the same from shot to shot;
 * portraits, the cover and empty scenes go to /v1/images/generations.
 */
export class MiniMaxImageProvider extends MiniMaxClient implements ImageProvider {
  readonly name = "minimax";
  readonly maxReferences: number;
  private readonly model: string;

  constructor(opts: MiniMaxImageOptions) {
    super(opts);
    this.model = opts.model?.trim() || MINIMAX_IMAGE_MODEL;
    this.maxReferences = Math.max(0, Math.min(16, opts.maxReferences ?? 3));
  }

  cacheKey(): string {
    return `minimax-image|${this.model}|${this.maxReferences}`;
  }

  /** The asked size, scaled up when it is under the API's smallest area (655,360 px); multiples of 16. */
  static size(width: number, height: number): string {
    const min = 655_360;
    const scale = width * height < min ? Math.sqrt(min / (width * height)) : 1;
    const snap = (x: number) => Math.ceil((x * scale) / 16) * 16;
    return `${snap(width)}x${snap(height)}`;
  }

  /**
   * The references are numbered in the order they are sent. The negative prompt is left out on
   * purpose: the model reads "no X" as "X" and draws it, so the visual director writes what should
   * be there instead (gorsel-yonetmen.md).
   */
  static prompt(req: ImageRequest, references: number): string {
    if (!references) return req.prompt;
    const pictures = references === 1 ? "Picture 1 shows" : `Pictures 1-${references} show`;
    return `${req.prompt}\n\n${pictures} the characters in this shot, most important first: keep each one's face, hair, age, build and clothes exactly as in their picture. Use the pictures only for the people, not for the setting, the pose or the framing.`;
  }

  async generate(req: ImageRequest): Promise<ImageResult> {
    const timeoutMs = this.client.timeoutMs ?? 600_000;
    const refs = (req.references ?? []).slice(0, this.maxReferences);
    const body = {
      model: this.model,
      prompt: MiniMaxImageProvider.prompt(req, refs.length),
      n: 1,
      size: MiniMaxImageProvider.size(req.width, req.height),
      output_format: "png",
      response_format: "b64_json",
      ...(refs.length ? { images: refs.map((r) => ({ image_url: dataUri(r, "image") })) } : {}),
    };
    const res = await this.post(refs.length ? "/v1/images/edits" : "/v1/images/generations", body, `MiniMax görsel (${req.id})`, timeoutMs);
    const json = (await res.json()) as { data?: { b64_json?: string; url?: string; error?: { message?: string } }[] };
    const item = json.data?.[0];
    if (item?.error) throw new Error(`MiniMax görsel üretmedi (${req.id}): ${item.error.message ?? "bilinmeyen hata"}`);
    const bytes = item?.b64_json ? new Uint8Array(Buffer.from(item.b64_json, "base64")) : item?.url ? await this.download(item.url, `MiniMax görsel indirme (${req.id})`, timeoutMs) : undefined;
    if (!bytes) throw new Error(`MiniMax yanıtında görsel yok (${req.id})`);
    const kind = sniffImage(bytes);
    if (!kind) throw new Error(`MiniMax tanınmayan bir dosya döndürdü (${req.id})`);
    const file = `${req.outBase ?? tempOutBase(req.id)}${kind.ext}`;
    writeFileSync(file, bytes);
    return { file, mime: kind.mime };
  }
}

export interface MiniMaxVideoOptions extends ClientOptions {
  /** Default MiniMax-H3 (MINIMAX_VIDEO_MODEL). MiniMax-H3-Max-Turbo is cheaper; it has no 4 s clips. */
  model?: string;
  /** Default 2K (MINIMAX_COZUNURLUK). */
  resolution?: MiniMaxResolution;
  settings?: VideoSettings;
  /**
   * Lip-sync: the shot's still and the line's voice go in as references (H3 has no audio-driven
   * mode), the prompt names the spoken line. Experimental: MINIMAX_DUDAK=ac.
   */
  lipsync?: boolean;
  /** How often the task is polled. Default 10 s. */
  pollMs?: number;
  /** Cuts clips H3 made longer than asked (it makes at least 4 s). Default `ffmpeg` (FFMPEG_BIN). */
  ffmpeg?: string;
  runner?: CommandRunner;
}

interface Task {
  status?: string;
  content?: { url?: string };
  error?: { message?: string } | string;
  error_message?: string;
}

/**
 * Clips with MiniMax-H3: POST /v2/video_generation with the shot's still as the first frame,
 * poll /v2/query/video_generation/{task_id}, download `content.url`. H3 puts ambient sound
 * into the clip, which the player plays quietly under the narration.
 */
export class MiniMaxVideoProvider extends MiniMaxClient implements VideoProvider {
  readonly name = "minimax";
  readonly settings: VideoSettings;
  readonly takesAudio: boolean;
  /** H3 makes the speech itself, with the voice file only as an example of the voice. */
  readonly speaks: boolean;
  private readonly model: string;
  private readonly resolution: MiniMaxResolution;

  constructor(private readonly opts: MiniMaxVideoOptions) {
    super(opts);
    this.model = opts.model?.trim() || MINIMAX_VIDEO_MODEL;
    this.resolution = opts.resolution ?? "2K";
    if (!MINIMAX_RESOLUTIONS.includes(this.resolution)) throw new Error(`MINIMAX_COZUNURLUK şunlardan biri olmalı: ${MINIMAX_RESOLUTIONS.join(", ")}`);
    const allowed = MINIMAX_MODEL_RESOLUTIONS[this.model];
    if (allowed && !allowed.includes(this.resolution)) {
      throw new Error(`${this.model} ${this.resolution} üretmiyor (${allowed.join(", ")}); MINIMAX_COZUNURLUK ya da MINIMAX_VIDEO_MODEL'i değiştirin (2K: MiniMax-H3)`);
    }
    this.settings = opts.settings ?? MINIMAX_VIDEO_SETTINGS;
    this.takesAudio = !!opts.lipsync;
    this.speaks = !!opts.lipsync;
  }

  cacheKey(): string {
    return `minimax-video|${this.model}|${this.resolution}${this.takesAudio ? "|lipsync" : ""}`;
  }

  /** Whole seconds H3 is asked for: the clip's length rounded up, 4-15 s. */
  static seconds(frames: number, fps: number): number {
    return Math.min(MINIMAX_MAX_SECONDS, Math.max(MINIMAX_MIN_SECONDS, Math.ceil((frames - 1) / fps - 1e-6)));
  }

  /**
   * Lip-sync prompt: H3 makes the speech itself from the reference voice, so it is told the
   * exact words; the game plays the real voice file and shows this clip without its sound.
   */
  static lipsyncPrompt(req: VideoRequest): string {
    const words = req.line?.replace(/\s+/g, " ").trim();
    return [
      req.prompt,
      "Picture 1 is the opening frame: keep the person, the clothes, the light and the background exactly as in it.",
      words ? `The person says exactly these Turkish words, with the voice of the reference audio and lips in sync: "${words}"` : "The person speaks with the voice of the reference audio, lips in sync.",
      "No music, no other voices, no text on screen.",
    ].join(" ");
  }

  async generate(req: VideoRequest): Promise<VideoResult> {
    if (this.takesAudio && (!req.audio || !req.duration)) throw new Error(`Dudak senkronu ses dosyası ister (${req.id})`);
    const timeoutMs = this.opts.timeoutMs ?? 30 * 60_000;
    const want = (req.frames - 1) / req.fps;
    const seconds = MiniMaxVideoProvider.seconds(req.frames, req.fps);
    const content = this.takesAudio
      ? [
          { type: "text", text: MiniMaxVideoProvider.lipsyncPrompt(req) },
          { type: "image_url", image_url: { url: dataUri(req.image, "image") }, role: "reference_image" },
          { type: "audio_url", audio_url: { url: dataUri(req.audio!, "audio") }, role: "reference_audio" },
        ]
      : [
          { type: "text", text: req.prompt },
          { type: "image_url", image_url: { url: dataUri(req.image, "image") }, role: "first_frame" },
        ];
    const created = await this.post(
      "/v2/video_generation",
      { model: this.model, content, resolution: this.resolution, duration: seconds, ratio: this.takesAudio ? "16:9" : "adaptive", generate_audio: this.settings.audio },
      `MiniMax klip (${req.id})`,
      60_000,
    );
    const taskId = ((await created.json()) as { task_id?: string }).task_id;
    if (!taskId) throw new Error(`MiniMax görev numarası döndürmedi (${req.id})`);

    const url = await this.waitFor(taskId, req.id, timeoutMs);
    const bytes = await this.download(url, `MiniMax klip indirme (${req.id})`, 5 * 60_000);
    const kind = sniffVideo(bytes) ?? { mime: "video/mp4", ext: ".mp4" };
    const file = `${req.outBase ?? tempOutBase(req.id)}${kind.ext}`;
    writeFileSync(file, bytes);
    if (seconds - want > 0.05) await this.trim(file, want);
    return { file, mime: kind.mime };
  }

  private async waitFor(taskId: string, id: string, timeoutMs: number): Promise<string> {
    const end = Date.now() + timeoutMs;
    const poll = this.opts.pollMs ?? 10_000;
    for (;;) {
      const res = await fetchWithTimeout(`${this.baseUrl}/v2/query/video_generation/${encodeURIComponent(taskId)}?response_format=flat`, { method: "GET", headers: this.headers() }, 60_000);
      await expectOk(res, `MiniMax klip durumu (${id})`);
      const raw = (await res.json()) as Task & { task?: Task };
      const task = raw.task ?? raw;
      if (task.status === "succeeded") {
        if (!task.content?.url) throw new Error(`MiniMax klibi bitti ama adresi yok (${id})`);
        return task.content.url;
      }
      if (task.status === "failed" || task.status === "cancelled") {
        const why = typeof task.error === "string" ? task.error : (task.error?.message ?? task.error_message ?? task.status);
        throw new Error(`MiniMax klip üretemedi (${id}): ${why}`);
      }
      if (Date.now() > end) throw new Error(`MiniMax klibi ${Math.round(timeoutMs / 60_000)} dk içinde bitmedi (${id}, görev ${taskId})`);
      await sleep(poll);
    }
  }

  /** Cuts the clip to `seconds`; without ffmpeg the longer clip stays (the player holds its own length). */
  private async trim(file: string, seconds: number): Promise<void> {
    const out = `${file}.kisa${extname(file)}`;
    try {
      await (this.opts.runner ?? runCommand)(
        this.opts.ffmpeg || "ffmpeg",
        ["-y", "-loglevel", "error", "-i", file, "-t", seconds.toFixed(3), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", out],
        { timeoutMs: 5 * 60_000 },
      );
      renameSync(out, file);
    } catch {
      rmSync(out, { force: true });
    }
  }
}
