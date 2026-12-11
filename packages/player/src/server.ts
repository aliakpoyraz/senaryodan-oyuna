import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { renderUnicodeCompact } from "uqr";

/**
 * Serves the built player (`dist/`), one game folder (game.json + assets) and
 * the two agent endpoints. Without `api` the endpoints answer 503 and the
 * player falls back to its local matching and summary.
 */

export interface PlayerApi {
  interpret(body: unknown): Promise<{ intent: string | null }>;
  /** The ozet agent: summary text and a profile (`baslik`, three `cizgiler`) for the share card. */
  summarize(body: unknown): Promise<{ text: string; profil?: { baslik: string; cizgiler: string[] } }>;
}

export interface ServerOptions {
  gameDir: string;
  port?: number;
  api?: PlayerApi;
  /** Defaults to 0.0.0.0 so phones on the LAN can open it. */
  host?: string;
  /** Print URLs and the QR code (default true). */
  log?: boolean;
  /** Built player folder; defaults to this package's dist/. */
  distDir?: string;
}

export interface RunningServer {
  url: string;
  lanUrl: string;
  close(): Promise<void>;
}

export const DIST_DIR = fileURLToPath(new URL("../dist/", import.meta.url));

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

export function lanAddress(): string | undefined {
  const all = networkInterfaces();
  const candidates: string[] = [];
  for (const [name, list] of Object.entries(all)) {
    for (const info of list ?? []) {
      if (info.family !== "IPv4" || info.internal) continue;
      // Prefer Wi-Fi / Ethernet over VPN and bridge interfaces.
      if (/^(en|eth|wlan|wl)/.test(name)) candidates.unshift(info.address);
      else candidates.push(info.address);
    }
  }
  return candidates[0];
}

/** Resolves `urlPath` inside `root`, or null when it would escape it. */
export function safeJoin(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const full = normalize(join(root, decoded));
  const base = resolve(root);
  if (full !== base && !full.startsWith(base.endsWith(sep) ? base : base + sep)) return null;
  return full;
}

async function fileAt(path: string | null): Promise<{ path: string; size: number } | null> {
  if (!path) return null;
  try {
    const info = await stat(path);
    return info.isFile() ? { path, size: info.size } : null;
  } catch {
    return null;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
  });
  res.end(text);
}

async function readBody(req: IncomingMessage, limit = 256 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > limit) throw Object.assign(new Error("İstek çok büyük"), { status: 413 });
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw Object.assign(new Error("Geçersiz JSON"), { status: 400 });
  }
}

function sendFile(req: IncomingMessage, res: ServerResponse, file: { path: string; size: number }, noCache: boolean): void {
  const type = MIME[extname(file.path).toLowerCase()] ?? "application/octet-stream";
  const headers: Record<string, string | number> = {
    "content-type": type,
    "accept-ranges": "bytes",
    "cache-control": noCache ? "no-cache" : "public, max-age=3600",
  };
  const range = req.headers.range ? /^bytes=(\d*)-(\d*)$/.exec(req.headers.range) : null;
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : file.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : file.size - 1;
    start = Math.max(0, start);
    end = Math.min(file.size - 1, end);
    if (start > end) {
      res.writeHead(416, { "content-range": `bytes */${file.size}` });
      res.end();
      return;
    }
    res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${file.size}`, "content-length": end - start + 1 });
    if (req.method === "HEAD") return void res.end();
    createReadStream(file.path, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, "content-length": file.size });
  if (req.method === "HEAD") return void res.end();
  createReadStream(file.path).pipe(res);
}

const NOT_BUILT = `<!doctype html><meta charset="utf-8"><title>Oynatıcı derlenmemiş</title>
<body style="background:#07090d;color:#ebe5d8;font:16px/1.5 system-ui;padding:24px">
<p>Oynatıcı henüz derlenmemiş. Depo kökünde <code>npm run oynatici:derle</code> çalıştır, sonra sayfayı yenile.</p>`;

export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  const gameDir = resolve(opts.gameDir);
  const distDir = resolve(opts.distDir ?? DIST_DIR);
  const host = opts.host ?? "0.0.0.0";
  const api = opts.api;

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const path = url.pathname;

      if (path === "/api/yorumla" || path === "/api/ozet") {
        if (req.method !== "POST") return sendJson(res, 405, { error: "Yalnızca POST" });
        const body = await readBody(req);
        if (!api) return sendJson(res, 503, { error: "Yorumlayıcı bağlı değil" });
        try {
          const out = path === "/api/yorumla" ? await api.interpret(body) : await api.summarize(body);
          return sendJson(res, 200, out);
        } catch (error) {
          return sendJson(res, 502, { error: error instanceof Error ? error.message : String(error) });
        }
      }

      if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "Desteklenmeyen yöntem" });

      if (path === "/" || path === "/index.html") {
        const index = await fileAt(join(distDir, "index.html"));
        if (!index) {
          res.writeHead(503, { "content-type": "text/html; charset=utf-8" });
          return void res.end(NOT_BUILT);
        }
        return sendFile(req, res, index, true);
      }

      // The game folder wins, so game.json and its assets sit beside the page.
      const fromGame = await fileAt(safeJoin(gameDir, path));
      if (fromGame) return sendFile(req, res, fromGame, path.endsWith(".json"));
      const fromDist = await fileAt(safeJoin(distDir, path));
      if (fromDist) return sendFile(req, res, fromDist, false);
      sendJson(res, 404, { error: "Bulunamadı", path });
    } catch (error) {
      const status = (error as { status?: number }).status ?? 500;
      if (!res.headersSent) sendJson(res, status, { error: error instanceof Error ? error.message : String(error) });
      else res.destroy();
    }
  });

  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(opts.port ?? 5180, host, () => {
      server.off("error", fail);
      done();
    });
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : (opts.port ?? 5180);
  const url = `http://localhost:${port}/`;
  const lan = host === "0.0.0.0" || host === "::" ? lanAddress() : host;
  const lanUrl = lan ? `http://${lan}:${port}/` : url;

  if (opts.log ?? true) {
    const lines = [
      "",
      `  Oynatıcı hazır`,
      `  Bu bilgisayarda : ${url}`,
      `  Aynı ağdaki telefon: ${lanUrl}`,
      "",
    ];
    console.log(lines.join("\n"));
    if (lan) {
      console.log(renderUnicodeCompact(lanUrl, { border: 2 }));
      console.log("  Telefonun kamerasıyla okut. Durdurmak için Ctrl+C.\n");
    }
  }

  return {
    url,
    lanUrl,
    close: () =>
      new Promise<void>((done, fail) => {
        server.closeAllConnections?.();
        server.close((error) => (error ? fail(error) : done()));
      }),
  };
}
