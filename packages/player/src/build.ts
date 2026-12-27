import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DIST_DIR } from "./server";

const packageDir = fileURLToPath(new URL("..", import.meta.url));

function newest(path: string): number {
  const info = statSync(path, { throwIfNoEntry: false });
  if (!info) return 0;
  if (!info.isDirectory()) return info.mtimeMs;
  return Math.max(0, ...readdirSync(path).map((name) => newest(join(path, name))));
}

/** The built player is missing, or older than its sources: a merge brought changes since the last build. */
export function playerStale(distDir = DIST_DIR, sources = ["src", "index.html", "onizleme.html", "vite.config.ts", "../engine/src", "../schema/src"].map((s) => resolve(packageDir, s))): boolean {
  const built = join(distDir, "index.html");
  if (!existsSync(built)) return true;
  return Math.max(...sources.map(newest)) > statSync(built).mtimeMs;
}

/** Builds the player when it is missing or stale (or when asked to). */
export async function ensurePlayer({ force = false } = {}): Promise<void> {
  if (!force && !playerStale()) return;
  console.log("Oynatıcı derleniyor…");
  const { build } = await import("vite");
  await build({ root: packageDir, configFile: resolve(packageDir, "vite.config.ts"), logLevel: "warn" });
}

/**
 * One folder ready for a static host: the player and the game side by side. Rebuilt from scratch,
 * so nothing of an older version stays behind.
 */
export function packGame(gameDir: string, outDir: string, distDir = DIST_DIR): { files: number; bytes: number } {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(distDir, outDir, { recursive: true });
  // Left out: the production cache, raw clips and older versions (whatever game.json does not
  // name), the interface preview and hidden files.
  const game = JSON.parse(readFileSync(join(gameDir, "game.json"), "utf8")) as { assets?: Record<string, { src: string }> };
  const used = new Set(Object.values(game.assets ?? {}).map((a) => a.src));
  cpSync(gameDir, outDir, {
    recursive: true,
    filter: (src) => {
      const path = relative(gameDir, src).split(sep).join("/");
      if (/(^|\/)(arayuz-onizleme\.json|\.[^/]+)$/.test(path)) return false;
      return !path.startsWith("assets/") || statSync(src).isDirectory() || used.has(path);
    },
  });
  let files = 0;
  let bytes = 0;
  const count = (path: string) => {
    const info = statSync(path);
    if (info.isDirectory()) readdirSync(path).forEach((name) => count(join(path, name)));
    else {
      files++;
      bytes += info.size;
    }
  };
  count(outDir);
  return { files, bytes };
}
