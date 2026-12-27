import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { packGame, playerStale } from "../src/build";

const root = mkdtempSync(join(tmpdir(), "paket-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const put = (path: string, text = "x") => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};

describe("packGame", () => {
  it("writes the player and the game as one folder, without what the game does not use", () => {
    put("dist/index.html", "<html>");
    put("dist/assets/index-abc.js");
    put("oyun/game.json", JSON.stringify({ assets: { "img/a": { src: "assets/img/a.1.png" }, "vid/a": { src: "assets/vid/a.2.mp4" } } }));
    put("oyun/assets/img/a.1.png");
    put("oyun/assets/img/a.0.png", "eski");
    put("oyun/assets/vid/a.2.mp4");
    put("oyun/assets/ham/vid-lip-a.mp4");
    put("oyun/assets/uretim.json", "{}");
    put("oyun/arayuz-onizleme.json", "{}");
    put("yayin/eski.txt");
    const pack = packGame(join(root, "oyun"), join(root, "yayin"), join(root, "dist"));
    expect(pack.files).toBe(5);
    for (const f of ["index.html", "assets/index-abc.js", "game.json", "assets/img/a.1.png", "assets/vid/a.2.mp4"]) expect(existsSync(join(root, "yayin", f)), f).toBe(true);
    for (const f of ["eski.txt", "assets/img/a.0.png", "assets/ham/vid-lip-a.mp4", "assets/uretim.json", "arayuz-onizleme.json"]) expect(existsSync(join(root, "yayin", f)), f).toBe(false);
  });
});

describe("playerStale", () => {
  it("asks for a build when there is none, or an older one than the sources", () => {
    expect(playerStale(join(root, "yok"))).toBe(true);
    const index = join(root, "dist/index.html");
    utimesSync(index, new Date("2001-01-01"), new Date("2001-01-01"));
    expect(playerStale(join(root, "dist"))).toBe(true);
    const later = new Date(Date.now() + 60_000);
    utimesSync(index, later, later);
    expect(playerStale(join(root, "dist"))).toBe(false);
  });
});
