import { writeFileSync } from "node:fs";
import type { ImageProvider, ImageRequest, ImageResult } from "../types";
import { expectOk, fetchWithTimeout, sniffImage, tempOutBase } from "../util";

export interface HttpImageOptions {
  /** Base URL (…/v1) or the full …/images/generations endpoint (IMAGE_API_URL). */
  url: string;
  apiKey: string;
  model: string;
  /**
   * "exact": send width×height as asked. "openai": snap to the nearest of
   * 1024x1024, 1536x1024, 1024x1536. Default: "openai" for api.openai.com.
   */
  sizeMode?: "exact" | "openai";
  timeoutMs?: number;
}

const OPENAI_SIZES = [
  [1024, 1024],
  [1536, 1024],
  [1024, 1536],
] as const;

/** OpenAI-images-compatible API: POST {url}/images/generations; accepts b64_json or url responses. */
export class HttpImageProvider implements ImageProvider {
  readonly name = "api";
  /** The generations endpoint takes no reference image. */
  readonly supportsReference = false;
  private readonly endpoint: string;
  private readonly sizeMode: "exact" | "openai";

  constructor(private readonly opts: HttpImageOptions) {
    if (!opts.url) throw new Error("IMAGE_API_URL tanımlı değil.");
    if (!opts.model) throw new Error("IMAGE_API_MODEL tanımlı değil.");
    const base = opts.url.replace(/\/+$/, "");
    this.endpoint = /\/images\/generations$/.test(base) ? base : `${base}/images/generations`;
    this.sizeMode = opts.sizeMode ?? (new URL(this.endpoint).hostname === "api.openai.com" ? "openai" : "exact");
  }

  size(width: number, height: number): string {
    if (this.sizeMode === "exact") return `${width}x${height}`;
    const ratio = width / height;
    const [w, h] = [...OPENAI_SIZES].sort(
      (a, b) => Math.abs(Math.log(a[0] / a[1] / ratio)) - Math.abs(Math.log(b[0] / b[1] / ratio)),
    )[0]!;
    return `${w}x${h}`;
  }

  cacheKey(): string {
    return `api|${this.endpoint}|${this.opts.model}|${this.sizeMode}`;
  }

  async generate(req: ImageRequest): Promise<ImageResult> {
    const timeoutMs = this.opts.timeoutMs ?? 180_000;
    // No negative-prompt field in this API: fold it into the prompt.
    const prompt = req.negative ? `${req.prompt}\n\nAvoid: ${req.negative}` : req.prompt;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;
    const res = await fetchWithTimeout(
      this.endpoint,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ model: this.opts.model, prompt, n: 1, size: this.size(req.width, req.height) }),
      },
      timeoutMs,
    );
    await expectOk(res, `Görsel API (${req.id})`);
    const json = (await res.json()) as { data?: { b64_json?: string; url?: string }[] };
    const item = json.data?.[0];
    let bytes: Uint8Array;
    if (item?.b64_json) {
      bytes = Buffer.from(item.b64_json, "base64");
    } else if (item?.url) {
      const img = await fetchWithTimeout(item.url, { method: "GET" }, timeoutMs);
      await expectOk(img, `Görsel indirme (${req.id})`);
      bytes = new Uint8Array(await img.arrayBuffer());
    } else {
      throw new Error(`Görsel API yanıtında data[0].b64_json ya da url yok (${req.id})`);
    }
    const kind = sniffImage(bytes);
    if (!kind) throw new Error(`Görsel API tanınmayan bir dosya döndürdü (${req.id})`);
    const file = `${req.outBase ?? tempOutBase(req.id)}${kind.ext}`;
    writeFileSync(file, bytes);
    return { file, mime: kind.mime };
  }
}
