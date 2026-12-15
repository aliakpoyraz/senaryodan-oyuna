import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Game } from "@oyun/schema";
import { checkUi, checkUiJudge, parseFontCss, readChosen, Run } from "../src";

const sample = JSON.parse(readFileSync(new URL("../../../games/son-sefer/game.json", import.meta.url), "utf8")) as Game;
const example = (name: string) => JSON.parse(readFileSync(new URL(`../../schema/examples/${name}.json`, import.meta.url), "utf8"));

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function runWithGame(): Run {
  const runs = mkdtempSync(join(tmpdir(), "kitap-arayuz-"));
  dirs.push(runs);
  const run = Run.create(runs, "k", { idea: "Gece vapurunda bir muhabire zarf verilir.", length: "tam" });
  mkdirSync(run.path("oyun"));
  run.write("oyun/game.json", sample);
  return run;
}

const LATIN = "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F";
const LATIN_EXT = "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F";

function css(family: string, subsets: [string, string][]): string {
  return subsets
    .map(
      ([subset, range], i) =>
        `/* ${subset} */\n@font-face {\n  font-family: '${family}';\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  src: url(https://fonts.gstatic.com/s/${family.replace(/ /g, "").toLowerCase()}/v1/${i}.woff2) format('woff2');\n  unicode-range: ${range};\n}`,
    )
    .join("\n");
}

/** A Google Fonts stand-in: known families with or without latin-ext, font files as a few bytes. */
function fakeFonts(withoutTurkish: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith("https://fonts.gstatic.com/")) return new Response(new Uint8Array([119, 79, 70, 50]));
    const family = decodeURIComponent(/family=([^:&]+)/.exec(url)![1]!).replace(/\+/g, " ");
    if (family === "Yok Boyle Bir Font") return new Response("", { status: 400 });
    const subsets: [string, string][] = withoutTurkish.includes(family) ? [["latin", LATIN]] : [["latin-ext", LATIN_EXT], ["latin", LATIN]];
    return new Response(css(family, subsets), { headers: { "content-type": "text/css" } });
  }) as typeof fetch;
}

describe("Aşama 4 · arayüz kontrolü", () => {
  it("passes a readable recipe, downloads its fonts and puts it in the built game", async () => {
    const run = runWithGame();
    run.write("arayuz.json", example("ui-harita"));
    const result = await checkUi(run, 1, { fetch: fakeFonts(), screenshots: false });
    expect(result.passed).toBe(true);
    const chosen = run.read("arayuz/secili.json") as { ui: { faces: { asset: string }[] }; assets: Record<string, { kind: string; src: string }> };
    expect(chosen.ui.faces.length).toBeGreaterThan(0);
    for (const face of chosen.ui.faces) expect(chosen.assets[face.asset]?.kind).toBe("font");
    expect(readFileSync(run.path("oyun", Object.values(chosen.assets)[0]!.src)).length).toBe(4);
    const built = readChosen(run);
    expect(built?.ui.box.object).toContain("saklambaç");
    expect(Object.values(built?.assets ?? {}).some((a) => a.kind === "font")).toBe(true);
  });

  it("sends back unreadable colours, a font without Turkish letters and too few corner marks", async () => {
    const run = runWithGame();
    const theme = example("ui-kaset");
    theme.box.ink = "#d9d2c4";
    theme.box.keys = ["A1"];
    theme.box.keys.push("A2");
    theme.fonts.box.family = "Latin Only";
    run.write("arayuz.json", theme);
    const widest = Math.max(...sample.nodes.map((n) => (n.type === "scene" && n.interaction.type === "choice" ? n.interaction.options.length : n.type === "scene" && n.interaction.type === "explore" ? n.interaction.spots.length : 0)));
    const result = await checkUi(run, 1, { fetch: fakeFonts(["Latin Only"]), screenshots: false });
    expect(result.passed).toBe(false);
    expect(result.formatError).toBeFalsy();
    expect(result.notes.some((n) => n.includes("box.ink / box.fill"))).toBe(true);
    expect(result.notes.some((n) => n.includes("Türkçe harfler"))).toBe(true);
    if (widest > 2) expect(result.notes.some((n) => n.includes("box.keys"))).toBe(true);
    expect(readFileSync(run.path("arayuz.geri.md"), "utf8")).toContain("kontrastı");
    expect(run.has("arayuz/secili.json")).toBe(false);
  });

  it("treats a broken recipe as a format error, not a round", async () => {
    const run = runWithGame();
    const theme = example("ui-kaset");
    theme.box.ornament.svg = '<svg viewBox="0 0 10 10"><text>A</text></svg>';
    run.write("arayuz.json", theme);
    let result = await checkUi(run, 1, { fetch: fakeFonts(), screenshots: false });
    expect(result.formatError).toBe(true);
    expect(result.notes[0]).toContain("box.ornament.svg");

    theme.box.ornament.svg = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="none" stroke="currentColor"/></svg>';
    theme.box.extras = ["bant", "raptiye"];
    run.write("arayuz.json", theme);
    result = await checkUi(run, 1, { fetch: fakeFonts(), screenshots: false });
    expect(result.formatError).toBe(true);
    expect(result.notes.join(" ")).toContain("bant ve raptiye");
    expect(result.notes.join(" ")).toContain('class="don"');
  });

  it("names an unknown family and keeps going without fonts when offline", async () => {
    const run = runWithGame();
    const theme = example("ui-harita");
    theme.fonts.label.family = "Yok Boyle Bir Font";
    run.write("arayuz.json", theme);
    const unknown = await checkUi(run, 1, { fetch: fakeFonts(), screenshots: false });
    expect(unknown.passed).toBe(false);
    expect(unknown.notes.join(" ")).toContain("Google Fonts yazı tipi yok");

    run.write("arayuz.json", example("ui-harita"));
    const offline = (async () => {
      throw new Error("ağ yok");
    }) as typeof fetch;
    const result = await checkUi(run, 2, { fetch: offline, screenshots: false });
    expect(result.passed).toBe(true);
    expect(result.notes.join(" ")).toContain("Google Fonts'a ulaşılamadı");
  });

  it("routes the judge's rejection back to the designer and names the next round", async () => {
    const run = runWithGame();
    run.write("arayuz.json", example("ui-kaset"));
    await checkUi(run, 1, { fetch: fakeFonts(), screenshots: false });
    run.write("turlar/onay-arayuz-1.json", { decision: "reject", score: 2, reasons: ["Kutular hikâyeden değil."], fixes: ["Kaseti değil telsiz kâğıdını kullan."] });
    const judged = checkUiJudge(run, 1);
    expect(judged.passed).toBe(false);
    expect(readFileSync(run.path("arayuz.geri.md"), "utf8")).toContain("telsiz kâğıdını");
  });

  it("reads the font files Google Fonts serves, latin and latin-ext only", () => {
    const faces = parseFontCss(`${css("Caveat", [["cyrillic", "U+0400-045F"], ["latin-ext", LATIN_EXT], ["latin", LATIN]])}`);
    expect(faces.map((f) => f.subset)).toEqual(["latin-ext", "latin"]);
    expect(faces[0]!.url).toMatch(/^https:\/\/fonts\.gstatic\.com\//);
  });
});
