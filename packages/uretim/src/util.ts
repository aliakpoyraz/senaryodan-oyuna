import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// Child processes
// ---------------------------------------------------------------------------

export interface CommandResult {
  stdout: string;
  stderr: string;
}

/** Runs a command and resolves on exit code 0; must kill the child when `timeoutMs` passes. */
export type CommandRunner = (cmd: string, args: string[], opts: { timeoutMs: number }) => Promise<CommandResult>;

export const runCommand: CommandRunner = (cmd, args, { timeoutMs }) =>
  new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) {
          const killed = (error as { killed?: boolean }).killed;
          const why = killed ? `${timeoutMs} ms içinde bitmedi, durduruldu` : (stderr || error.message).trim();
          reject(new Error(`${cmd} başarısız: ${why}`));
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name === "TimeoutError" || name === "AbortError") {
      throw new Error(`${url} ${timeoutMs} ms içinde yanıt vermedi`);
    }
    throw new Error(`${url} adresine ulaşılamadı: ${(error as Error).message}`);
  }
}

/** Throws with status and a short body excerpt; never echoes request headers. */
export async function expectOk(res: Response, what: string): Promise<void> {
  if (res.ok) return;
  let body = "";
  try {
    body = (await res.text()).slice(0, 400);
  } catch {
    // ignore
  }
  throw new Error(`${what}: HTTP ${res.status}${body ? ` — ${body}` : ""}`);
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Stable JSON: object keys sorted, so hashes do not depend on key order. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

/** Deterministic 32-bit seed from a string. */
export function seedFrom(text: string, base = 0): number {
  return (Number.parseInt(sha256(text).slice(0, 8), 16) + base) >>> 0;
}

export function tempOutBase(id: string): string {
  const dir = join(tmpdir(), "oyun-uretim");
  mkdirSync(dir, { recursive: true });
  return join(dir, `${id.replace(/[^a-z0-9_-]/gi, "_")}-${randomUUID().slice(0, 8)}`);
}

export function sniffImage(bytes: Uint8Array): { mime: string; ext: string } | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { mime: "image/png", ext: ".png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: ".jpg" };
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  ) {
    return { mime: "image/webp", ext: ".webp" };
  }
  return undefined;
}

/** MP4/MOV (`ftyp` box), WebM/MKV (EBML) or GIF; undefined for anything else. */
export function sniffVideo(bytes: Uint8Array): { mime: string; ext: string } | undefined {
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp") {
    const brand = String.fromCharCode(...bytes.subarray(8, 12));
    return brand === "qt  " ? { mime: "video/quicktime", ext: ".mov" } : { mime: "video/mp4", ext: ".mp4" };
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { mime: "video/webm", ext: ".webm" };
  }
  if (bytes.length >= 6 && String.fromCharCode(...bytes.subarray(0, 4)) === "GIF8") {
    return { mime: "image/gif", ext: ".gif" };
  }
  return undefined;
}

/** Runs `fn` over `items` with at most `limit` in flight; never rejects, returns settled results. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: "fulfilled", value: await fn(items[i]!) };
      } catch (reason) {
        out[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/**
 * MP3 duration by walking MPEG audio frame headers (CBR and VBR). Returns 0
 * when no frame is found.
 */
export function mp3DurationMs(buf: Uint8Array): number {
  let i = 0;
  if (buf.length > 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    const size = ((buf[6]! & 0x7f) << 21) | ((buf[7]! & 0x7f) << 14) | ((buf[8]! & 0x7f) << 7) | (buf[9]! & 0x7f);
    i = 10 + size + (buf[5]! & 0x10 ? 10 : 0);
  }
  const BITRATES = {
    v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  };
  const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
  let seconds = 0;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff || (buf[i + 1]! & 0xe0) !== 0xe0) {
      i++;
      continue;
    }
    const version = (buf[i + 1]! >> 3) & 0x03; // 3: MPEG1, 2: MPEG2, 0: MPEG2.5
    const layer = (buf[i + 1]! >> 1) & 0x03; // 1: Layer III
    const bitrateIdx = (buf[i + 2]! >> 4) & 0x0f;
    const rateIdx = (buf[i + 2]! >> 2) & 0x03;
    const padding = (buf[i + 2]! >> 1) & 0x01;
    const rates = RATES[version];
    if (version === 1 || layer !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || rateIdx === 3 || !rates) {
      i++;
      continue;
    }
    const kbps = (version === 3 ? BITRATES.v1 : BITRATES.v2)[bitrateIdx]!;
    const sampleRate = rates[rateIdx]!;
    const samples = version === 3 ? 1152 : 576;
    const frameLen = Math.floor(((samples / 8) * kbps * 1000) / sampleRate) + padding;
    if (frameLen < 4) {
      i++;
      continue;
    }
    seconds += samples / sampleRate;
    i += frameLen;
  }
  return Math.round(seconds * 1000);
}

/**
 * WAV (RIFF/WAVE) duration from the `fmt ` byte rate and the `data` chunk
 * size. A missing or oversized data size (streamed output) falls back to the
 * bytes actually present. Returns 0 when the buffer is not a WAV file.
 */
/** Sample rate from the `fmt ` chunk of a RIFF/WAVE file; 0 if it is not one. */
export function wavSampleRate(buf: Uint8Array): number {
  const ascii = (from: number) => String.fromCharCode(...buf.subarray(from, from + 4));
  if (buf.length < 12 || ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return 0;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let i = 12; i + 8 <= buf.length; ) {
    const size = view.getUint32(i + 4, true);
    if (ascii(i) === "fmt " && i + 16 <= buf.length) return view.getUint32(i + 12, true);
    i += 8 + size + (size & 1);
  }
  return 0;
}

export function wavDurationMs(buf: Uint8Array): number {
  const ascii = (from: number) => String.fromCharCode(...buf.subarray(from, from + 4));
  if (buf.length < 12 || ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return 0;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let byteRate = 0;
  let i = 12;
  while (i + 8 <= buf.length) {
    const id = ascii(i);
    let size = view.getUint32(i + 4, true);
    if (id === "fmt " && i + 20 <= buf.length) byteRate = view.getUint32(i + 16, true);
    if (id === "data") {
      const available = buf.length - (i + 8);
      if (size === 0 || size > available) size = available;
      return byteRate > 0 ? Math.round((size * 1000) / byteRate) : 0;
    }
    i += 8 + size + (size & 1);
  }
  return 0;
}

/**
 * Text with a `{…}` slot (`{ad}`, `{soz.n3|…}`) is filled in by the player at
 * run time, so a pre-recorded file could not say it. Such beats get no voice file.
 */
export function hasPlaceholder(text: string): boolean {
  return /\{[^{}]+\}/.test(text);
}
