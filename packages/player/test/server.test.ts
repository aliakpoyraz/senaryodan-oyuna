import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { safeJoin, startServer, type RunningServer } from "../src/server";

const root = mkdtempSync(join(tmpdir(), "oynatici-"));
const gameDir = join(root, "oyun");
const distDir = join(root, "dist");
mkdirSync(join(gameDir, "ses"), { recursive: true });
mkdirSync(distDir);
writeFileSync(join(gameDir, "game.json"), '{"schemaVersion":1}');
writeFileSync(join(gameDir, "ses", "a.mp3"), Buffer.alloc(100, 7));
writeFileSync(join(distDir, "index.html"), "<!doctype html><title>oynatıcı</title>");
writeFileSync(join(root, "gizli.txt"), "dışarıda");

describe("player server", () => {
  let server: RunningServer;
  let base: string;
  beforeAll(async () => {
    server = await startServer({ gameDir, distDir, port: 0, host: "127.0.0.1", log: false });
    base = server.url;
  });
  afterAll(() => server.close());

  it("serves the page and the game", async () => {
    const page = await fetch(base);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("oynatıcı");
    const game = await fetch(new URL("game.json", base));
    expect(game.headers.get("content-type")).toContain("application/json");
    expect(await game.json()).toEqual({ schemaVersion: 1 });
  });

  it("has no agent endpoints: play needs nothing but static files", async () => {
    for (const path of ["api/yorumla", "api/ozet"]) {
      const res = await fetch(new URL(path, base), { method: "POST", body: JSON.stringify({ text: "merhaba" }) });
      expect(res.status).toBe(405);
      expect((await fetch(new URL(path, base))).status).toBe(404);
    }
  });

  it("supports byte ranges for audio", async () => {
    const res = await fetch(new URL("ses/a.mp3", base), { headers: { range: "bytes=10-19" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 10-19/100");
    expect((await res.arrayBuffer()).byteLength).toBe(10);
  });

  it("never leaves the served folders", async () => {
    expect(safeJoin(gameDir, "/../gizli.txt")).toBeNull();
    expect(safeJoin(gameDir, "/%2e%2e/gizli.txt")).toBeNull();
    const res = await fetch(`${base}%2e%2e/gizli.txt`);
    expect(res.status).toBe(404);
  });
});
