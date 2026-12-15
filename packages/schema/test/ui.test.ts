import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { UiTheme } from "../src/game";
import { contrast, coversTurkish, keyLabels, mixHex, sanitizeSvg } from "../src/ui";

const example = (name: string) => JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), "utf8"));

describe("interface theme", () => {
  it("parses the worked examples the designer agent is shown", () => {
    for (const name of ["ui-kaset", "ui-harita"]) expect(UiTheme.safeParse(example(name)).success).toBe(true);
  });

  it("rejects CSS-like or unknown values", () => {
    const theme = example("ui-harita");
    expect(UiTheme.safeParse({ ...theme, box: { ...theme.box, surface: "neon" } }).success).toBe(false);
    expect(UiTheme.safeParse({ ...theme, fonts: { ...theme.fonts, box: { family: "x;}body{", fallback: "serif" } } }).success).toBe(false);
    expect(UiTheme.safeParse({ ...theme, box: { ...theme.box, fill: "red" } }).success).toBe(false);
  });
});

describe("ornament SVG", () => {
  it("keeps plain shapes and rebuilds them", () => {
    const r = sanitizeSvg(example("ui-kaset").box.ornament.svg);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 18"')).toBe(true);
      expect(r.svg).toContain('class="don"');
      expect(r.svg).toContain('aria-hidden="true"');
    }
  });

  it("refuses scripts, text, links, styles, colours and stray content", () => {
    const bad = [
      '<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>',
      '<svg viewBox="0 0 10 10"><text x="1" y="5">A</text></svg>',
      '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" onclick="x()"/></svg>',
      '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#ff0000"/></svg>',
      '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" style="fill:red"/></svg>',
      '<svg viewBox="0 0 10 10"><path d="url(#a)"/></svg>',
      '<svg viewBox="0 0 10 10">hello<circle cx="5" cy="5" r="4"/></svg>',
      '<svg viewBox="0 0 10 10"><!-- x --><circle cx="5" cy="5" r="4"/></svg>',
      '<svg viewBox="0 0 10 10"><g><circle cx="5" cy="5" r="4"/></svg>',
      '<svg><circle cx="5" cy="5" r="4"/></svg>',
      '<circle cx="5" cy="5" r="4"/>',
      '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" class="other"/></svg>',
    ];
    for (const svg of bad) expect(sanitizeSvg(svg).ok, svg).toBe(false);
  });
});

describe("theme helpers", () => {
  it("measures contrast and mixes colours", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(contrast("#2f2d2a", "#f4efe2")).toBeGreaterThan(4.5);
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
  });

  it("labels options in order and marks exits", () => {
    const opts = [{}, {}, { exit: true }];
    expect(keyLabels("sayi", opts)).toEqual(["1", "2", "→"]);
    expect(keyLabels("harf", opts)).toEqual(["A", "B", "→"]);
    expect(keyLabels(["K", "D"], [{}, {}, {}])).toEqual(["K", "D", "3"]);
  });

  it("knows whether a font's subsets carry the Turkish letters", () => {
    const latin = "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+2000-206F";
    const latinExt = "U+0100-02BA, U+02BD-02C5, U+1E00-1E9F, U+2020, U+20A0-20AB";
    expect(coversTurkish([latin])).toBe(false);
    expect(coversTurkish([latin, latinExt])).toBe(true);
  });
});
