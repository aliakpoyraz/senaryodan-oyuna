/**
 * Helpers for the interface theme (`meta.ui`), shared by the build checks and
 * the player so both read a theme the same way.
 */

// ---------------------------------------------------------------------------
// Ornament SVG: a small drawing the designer agent writes by hand
// ---------------------------------------------------------------------------

const ELEMENTS = new Set(["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon"]);
const NUMBERS = /^[-+0-9eE.,\s]+$/;
const PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]+$/;
const TRANSFORM = /^(\s*(translate|rotate|scale|matrix|skewX|skewY)\(\s*[-+0-9eE.,\s]+\)\s*)+$/;

const ATTRIBUTES: Record<string, (value: string) => boolean> = {
  xmlns: (v) => v === "http://www.w3.org/2000/svg",
  viewBox: (v) => NUMBERS.test(v) && v.trim().split(/[\s,]+/).length === 4,
  d: (v) => PATH.test(v),
  points: (v) => NUMBERS.test(v),
  transform: (v) => TRANSFORM.test(v),
  fill: (v) => v === "none" || v === "currentColor",
  stroke: (v) => v === "none" || v === "currentColor",
  "stroke-linecap": (v) => ["butt", "round", "square"].includes(v),
  "stroke-linejoin": (v) => ["miter", "round", "bevel"].includes(v),
  "stroke-dasharray": (v) => NUMBERS.test(v),
  class: (v) => v === "don",
};
for (const name of ["cx", "cy", "r", "rx", "ry", "x", "y", "width", "height", "x1", "y1", "x2", "y2", "stroke-width", "opacity", "fill-opacity", "stroke-opacity"]) {
  ATTRIBUTES[name] = (v) => NUMBERS.test(v);
}

export const SVG_MAX_ELEMENTS = 60;

export type SvgResult = { ok: true; svg: string } | { ok: false; error: string };

/**
 * Accepts only plain shapes in currentColor: no text, links, scripts, styles,
 * images or references. Returns the drawing rebuilt from what was checked, so
 * nothing the check did not read can reach the page.
 */
export function sanitizeSvg(input: string): SvgResult {
  const source = input.trim();
  const tag = /<\s*(\/)?\s*([A-Za-z][\w-]*)((?:\s+[A-Za-z_:][-\w:]*\s*=\s*"[^"<>]*")*)\s*(\/)?\s*>/g;
  const out: string[] = [];
  const stack: string[] = [];
  let last = 0;
  let count = 0;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(source))) {
    if (source.slice(last, match.index).trim() !== "") return { ok: false, error: "SVG'de etiket dışında metin var; yazı ve yorum kullanılamaz." };
    last = tag.lastIndex;
    const [, closing, name, attrText, selfClosing] = match;
    if (!ELEMENTS.has(name!)) return { ok: false, error: `SVG'de <${name}> kullanılamaz; yalnızca ${[...ELEMENTS].join(", ")}.` };
    if (closing) {
      if (stack.pop() !== name) return { ok: false, error: `SVG etiketleri düzgün kapanmıyor (</${name}>).` };
      out.push(`</${name}>`);
      continue;
    }
    if (out.length === 0 && name !== "svg") return { ok: false, error: "SVG <svg viewBox=\"…\"> ile başlamalı." };
    if (out.length > 0 && stack.length === 0) return { ok: false, error: "SVG tek bir <svg> öğesi olmalı." };
    if (name === "svg" && out.length > 0) return { ok: false, error: "SVG içinde ikinci <svg> olamaz." };
    if (++count > SVG_MAX_ELEMENTS) return { ok: false, error: `SVG en çok ${SVG_MAX_ELEMENTS} öğe içerebilir.` };
    const attrs: string[] = [];
    const attr = /([A-Za-z_:][-\w:]*)\s*=\s*"([^"<>]*)"/g;
    let a: RegExpExecArray | null;
    while ((a = attr.exec(attrText!))) {
      const [, key, value] = a;
      const valid = ATTRIBUTES[key!];
      if (!valid) return { ok: false, error: `SVG'de ${key} özniteliği kullanılamaz.` };
      if (!valid(value!)) return { ok: false, error: `SVG'de ${key}="${value}" geçersiz${key === "fill" || key === "stroke" ? " (yalnızca none ya da currentColor)" : key === "class" ? " (yalnızca class=\"don\")" : ""}.` };
      if (key !== "xmlns") attrs.push(`${key}="${value}"`);
    }
    if (name === "svg") {
      if (!attrs.some((x) => x.startsWith("viewBox="))) return { ok: false, error: "<svg> öğesinde viewBox olmalı." };
      attrs.unshift('xmlns="http://www.w3.org/2000/svg"');
      attrs.push('aria-hidden="true"', 'focusable="false"');
    }
    out.push(`<${name}${attrs.length ? ` ${attrs.join(" ")}` : ""}${selfClosing ? " />" : ">"}`);
    if (!selfClosing) stack.push(name!);
  }
  if (source.slice(last).trim() !== "") return { ok: false, error: "SVG'de etiket dışında metin var; yazı ve yorum kullanılamaz." };
  if (out.length === 0) return { ok: false, error: "SVG boş." };
  if (stack.length > 0) return { ok: false, error: `SVG etiketleri kapanmamış: ${stack.join(", ")}.` };
  return { ok: true, svg: out.join("") };
}

// ---------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------

function channel(v: number): number {
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of #rrggbb. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [relativeLuminance(a), relativeLuminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

/** Mixes two #rrggbb colours; t = 0 gives a, 1 gives b. */
export function mixHex(a: string, b: string, t: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [pa, pb] = [parse(a), parse(b)];
  return `#${pa.map((v, i) => Math.round(v + (pb[i]! - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

// ---------------------------------------------------------------------------
// Option marks and fonts
// ---------------------------------------------------------------------------

const LETTERS = "ABCDEFGHIJ";

/**
 * The corner mark of each listed option. Exits always read "→"; the others
 * count from 1 in order, whatever the keys are.
 */
export function keyLabels(keys: "sayi" | "harf" | string[], options: { exit?: boolean }[]): string[] {
  let n = 0;
  return options.map((o) => {
    if (o.exit) return "→";
    const i = n++;
    if (keys === "sayi") return String(i + 1);
    if (keys === "harf") return LETTERS[i] ?? String(i + 1);
    return keys[i] ?? String(i + 1);
  });
}

/** Turkish letters outside Latin-1: Ğ ğ İ ı Ş ş. */
const TURKISH_EXTRA = [0x011e, 0x011f, 0x0130, 0x0131, 0x015e, 0x015f];

function parseRanges(unicodeRange: string): [number, number][] {
  return unicodeRange.split(",").flatMap((part) => {
    const m = /^\s*[uU]\+([0-9a-fA-F?]+)(?:-([0-9a-fA-F]+))?\s*$/.exec(part);
    if (!m) return [];
    if (m[1]!.includes("?")) return [[parseInt(m[1]!.replace(/\?/g, "0"), 16), parseInt(m[1]!.replace(/\?/g, "f"), 16)] as [number, number]];
    const from = parseInt(m[1]!, 16);
    return [[from, m[2] ? parseInt(m[2], 16) : from] as [number, number]];
  });
}

/** True when the faces' ranges together cover the Turkish letters beyond Latin-1. */
export function coversTurkish(unicodeRanges: string[]): boolean {
  const ranges = unicodeRanges.flatMap(parseRanges);
  return TURKISH_EXTRA.every((cp) => ranges.some(([a, b]) => cp >= a && cp <= b));
}

export const FONT_FALLBACKS: Record<"serif" | "sans" | "mono" | "hand", string> = {
  serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  hand: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive',
};
