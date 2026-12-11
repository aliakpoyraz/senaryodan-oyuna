import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import type { ImageProvider, ImageRequest, ImageResult } from "../types";
import { expectOk, fetchWithTimeout, sha256, sleep, sniffImage, stableJson, tempOutBase } from "../util";

/** ComfyUI API-format workflow: `{ [nodeId]: { class_type, inputs } }`. */
export type Workflow = Record<string, unknown>;

export interface ComfyUIOptions {
  /** Default http://127.0.0.1:8188 (COMFYUI_URL). */
  url?: string;
  /** Text-to-image workflow (required). */
  workflow: Workflow;
  /** Variant that reads `{{reference}}` (IPAdapter etc.); without it references are ignored. */
  referenceWorkflow?: Workflow;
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

interface HistoryImage {
  filename: string;
  subfolder?: string;
  type?: string;
}

interface HistoryEntry {
  outputs?: Record<string, { images?: HistoryImage[] }>;
  status?: { status_str?: string; completed?: boolean; messages?: unknown[] };
}

export class ComfyUIProvider implements ImageProvider {
  readonly name = "comfyui";
  readonly supportsReference: boolean;
  private readonly url: string;
  private readonly clientId = randomUUID();

  constructor(private readonly opts: ComfyUIOptions) {
    this.url = (opts.url ?? "http://127.0.0.1:8188").replace(/\/+$/, "");
    this.supportsReference = !!opts.referenceWorkflow && workflowUses(opts.referenceWorkflow, "reference");
  }

  cacheKey(): string {
    return `comfyui|${sha256(stableJson([this.opts.workflow, this.opts.referenceWorkflow ?? null]))}`;
  }

  private get requestTimeout(): number {
    return this.opts.requestTimeoutMs ?? 30_000;
  }

  /** POST /upload/image (multipart, field `image`); returns the name LoadImage expects. */
  async upload(file: string): Promise<string> {
    const bytes = readFileSync(file);
    const kind = sniffImage(bytes);
    // Content-addressed name: the same portrait is uploaded once and never clashes.
    const name = `oyun-ref-${sha256(bytes).slice(0, 16)}${kind?.ext ?? extname(file)}`;
    const form = new FormData();
    form.append("image", new Blob([bytes], { type: kind?.mime ?? "application/octet-stream" }), name);
    form.append("overwrite", "true");
    form.append("type", "input");
    const res = await fetchWithTimeout(`${this.url}/upload/image`, { method: "POST", body: form }, this.requestTimeout);
    await expectOk(res, `ComfyUI görsel yükleme (${basename(file)})`);
    const json = (await res.json()) as { name?: string; subfolder?: string };
    if (!json.name) throw new Error("ComfyUI yükleme yanıtında name yok");
    return json.subfolder ? `${json.subfolder}/${json.name}` : json.name;
  }

  async generate(req: ImageRequest): Promise<ImageResult> {
    const useRef = !!req.reference && this.supportsReference;
    const template = useRef ? this.opts.referenceWorkflow! : this.opts.workflow;
    const reference = useRef ? await this.upload(req.reference!) : undefined;
    const prompt = fillWorkflow(template, {
      prompt: req.prompt,
      negative: req.negative ?? "",
      seed: req.seed ?? Math.floor(Math.random() * 2 ** 32),
      width: req.width,
      height: req.height,
      reference,
    });

    const promptId = await this.queue(prompt);
    const image = await this.waitFor(promptId, req.id);

    const params = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder ?? "", type: image.type ?? "output" });
    const res = await fetchWithTimeout(`${this.url}/view?${params}`, { method: "GET" }, this.requestTimeout);
    await expectOk(res, `ComfyUI görsel indirme (${req.id})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0) throw new Error(`ComfyUI boş görsel döndürdü: ${req.id}`);
    const kind = sniffImage(bytes) ?? { mime: res.headers.get("content-type") ?? "image/png", ext: extname(image.filename) || ".png" };
    const file = `${req.outBase ?? tempOutBase(req.id)}${kind.ext}`;
    writeFileSync(file, bytes);
    return { file, mime: kind.mime };
  }

  private async queue(prompt: Workflow): Promise<string> {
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
  private async waitFor(promptId: string, id: string): Promise<HistoryImage> {
    const timeoutMs = this.opts.timeoutMs ?? 10 * 60_000;
    const pollMs = this.opts.pollMs ?? 1000;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const res = await fetchWithTimeout(`${this.url}/history/${encodeURIComponent(promptId)}`, { method: "GET" }, this.requestTimeout);
      await expectOk(res, "ComfyUI geçmişi");
      const entry = ((await res.json()) as Record<string, HistoryEntry>)[promptId];
      if (entry) {
        if (entry.status?.status_str === "error") {
          throw new Error(`ComfyUI üretimi hata verdi (${id}): ${JSON.stringify(entry.status.messages ?? []).slice(0, 400)}`);
        }
        const images = Object.values(entry.outputs ?? {}).flatMap((o) => o.images ?? []);
        const image = images.find((i) => (i.type ?? "output") === "output") ?? images[0];
        if (image) return image;
        if (entry.status?.completed) throw new Error(`ComfyUI iş akışı görsel üretmedi (${id}); SaveImage düğümü var mı?`);
      }
      await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
    }
    await this.cancel(promptId);
    throw new Error(`ComfyUI ${Math.round(timeoutMs / 1000)} sn içinde bitirmedi (${id}); iş kuyruktan silindi.`);
  }

  private async cancel(promptId: string): Promise<void> {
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
