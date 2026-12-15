import type { ChoiceBox, UiFace, UiTheme } from "@oyun/schema";
import { FONT_FALLBACKS, keyLabels, sanitizeSvg } from "@oyun/schema/ui";

/**
 * Applies a game's `meta.ui`: palette, fonts and the choice box recipe become
 * CSS custom properties and data attributes on #app. The stylesheet draws
 * everything from those; nothing here writes free-form CSS from the theme.
 */

/** The plain box for games without a theme: dark glass with the scene's accent. */
export const PLAIN_BOX: ChoiceBox = {
  object: "sade kart",
  surface: "cam",
  fill: "#0d1117",
  ink: "#ece6da",
  accent: "#f0b35a",
  pattern: "yok",
  edge: "yuvarlak",
  extras: [],
  keys: "sayi",
  keyStyle: "etiket",
  tilt: false,
  active: "kalk",
};

const NOISE =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.22'/%3E%3C/svg%3E\")";

/** Mix in CSS, so a colour can also be a var() (the plain box follows the scene accent). */
const mix = (a: string, b: string, pct: number) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
const alpha = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;

/** Torn bottom edge in px, so the tear keeps its size on tall boxes. */
const TORN =
  "polygon(0 0, 100% 0, 100% calc(100% - 7px), 96% calc(100% - 2px), 91% calc(100% - 8px), 85% 100%, 79% calc(100% - 6px), 72% calc(100% - 1px), 66% calc(100% - 7px), 59% calc(100% - 2px), 53% calc(100% - 8px), 46% 100%, 40% calc(100% - 6px), 33% calc(100% - 1px), 27% calc(100% - 7px), 20% calc(100% - 2px), 14% calc(100% - 8px), 8% 100%, 3% calc(100% - 5px), 0 calc(100% - 2px))";
const CHAMFER = "polygon(12px 0, 100% 0, 100% calc(100% - 12px), calc(100% - 12px) 100%, 0 100%, 0 12px)";
/** Postage-stamp perforation: a solid middle plus holes along the edges. */
const STAMP =
  "linear-gradient(#000, #000) center / calc(100% - 12px) calc(100% - 12px) no-repeat, radial-gradient(circle at 6px 6px, transparent 3.2px, #000 3.7px) -6px -6px / 12px 12px";

export interface BoxStyle {
  vars: Record<string, string>;
  data: Record<string, string>;
}

/** CSS variables and data attributes that draw one recipe. Pure: tested without a DOM. */
export function boxStyle(box: ChoiceBox, handFont = false): BoxStyle {
  const { fill, ink, accent } = box;
  const pat = alpha(ink, box.surface === "ekran" ? 14 : 18);
  const layers: string[] = [];

  // Bands across the top (serit), drawn first so they sit on top.
  if (box.extras.includes("serit")) {
    let y = 0;
    (box.stripe ?? [accent]).forEach((c, i) => {
      const h = i === 0 ? 6 : 2;
      layers.push(`linear-gradient(${c}, ${c}) 0 ${y}px / 100% ${h}px no-repeat`);
      y += h + 2;
    });
  }

  switch (box.pattern) {
    case "cizgili":
      layers.push(`repeating-linear-gradient(to bottom, transparent 0 calc(1.3em - 1px), ${pat} calc(1.3em - 1px) 1.3em) 0 0.35em / 100% 100% no-repeat`);
      break;
    case "kareli":
      layers.push(`linear-gradient(${pat} 1px, transparent 1px) 0 0 / 14px 14px`, `linear-gradient(90deg, ${pat} 1px, transparent 1px) 0 0 / 14px 14px`);
      break;
    case "noktali":
      layers.push(`radial-gradient(${pat} 1px, transparent 1.5px) 0 0 / 12px 12px`);
      break;
    case "tarama":
      layers.push("repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0.26) 0 1px, transparent 1px 3px)");
      break;
    case "gren":
      layers.push(`${NOISE} 0 0 / 140px 140px`);
      break;
    case "yok":
      break;
  }

  // The surface's own light.
  switch (box.surface) {
    case "kagit":
      layers.push("radial-gradient(ellipse 140% 120% at 30% 20%, transparent 55%, rgba(60, 40, 20, 0.12) 100%)");
      break;
    case "ekran":
      layers.push(`radial-gradient(ellipse 120% 100% at 50% 35%, ${mix(fill, ink, 86)}, ${fill} 82%)`);
      break;
    case "metal":
      layers.push(`linear-gradient(180deg, ${mix(fill, "#ffffff", 80)}, ${fill} 45%, ${mix(fill, "#000000", 78)})`);
      break;
    case "kumas":
      layers.push(
        "repeating-linear-gradient(45deg, rgba(0, 0, 0, 0.07) 0 2px, transparent 2px 4px)",
        "repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.05) 0 2px, transparent 2px 4px)",
      );
      break;
    case "ahsap":
      layers.push(
        "repeating-linear-gradient(92deg, rgba(0, 0, 0, 0.09) 0 2px, transparent 2px 9px, rgba(0, 0, 0, 0.05) 9px 11px, transparent 11px 23px)",
        "linear-gradient(180deg, rgba(255, 255, 255, 0.07), rgba(0, 0, 0, 0.14))",
      );
      break;
    case "cam":
      break;
  }

  const base = box.surface === "cam" ? alpha(fill, 80) : fill;
  const background = [...layers, base].join(", ");

  // Inner light, frame and stitches live on the surface layer.
  const inset: string[] = [];
  if (box.surface === "ekran") inset.push(`inset 0 0 0 1px ${alpha(ink, 16)}`, "inset 0 0 26px rgba(0, 0, 0, 0.75)");
  if (box.surface === "cam") inset.push(`inset 0 0 0 1px ${alpha(ink, 18)}`);
  if (box.surface === "metal" || box.surface === "ahsap") inset.push("inset 0 1px 0 rgba(255, 255, 255, 0.3)", "inset 0 -2px 0 rgba(0, 0, 0, 0.3)");
  if (box.extras.includes("cerceve")) inset.push(`inset 0 0 0 1px ${alpha(ink, 40)}`, `inset 0 0 0 4px ${base}`, `inset 0 0 0 5px ${alpha(ink, 40)}`);

  const flat = box.surface === "cam" || box.surface === "ekran";
  const radius = box.edge === "yuvarlak" ? "12px" : box.edge === "duz" ? "3px" : "0";
  const vars: Record<string, string> = {
    "--bx-fill": fill,
    "--bx-ink": ink,
    "--bx-accent": accent,
    "--bx-bg": background,
    "--bx-radius": radius,
    "--bx-clip": box.edge === "yirtik" ? TORN : box.edge === "pahli" ? CHAMFER : "none",
    "--bx-mask": box.edge === "pul" ? STAMP : "none",
    "--bx-inset": inset.length ? inset.join(", ") : "none",
    "--bx-drop": flat ? "drop-shadow(0 10px 22px rgba(0, 0, 0, 0.45))" : "drop-shadow(0 10px 14px rgba(0, 0, 0, 0.45)) drop-shadow(0 2px 2px rgba(0, 0, 0, 0.3))",
    "--bx-glow": box.surface === "ekran" ? `0 0 6px ${alpha(ink, 55)}` : "none",
    "--bx-size": handFont ? "1.32em" : "1em",
    "--bx-lh": handFont ? "1.14" : "1.32",
    "--bx-stitch": box.extras.includes("dikis") ? `1.5px dashed ${alpha(ink, 45)}` : "0 none transparent",
  };
  const data: Record<string, string> = {
    boxSurface: box.surface,
    boxEdge: box.edge,
    boxKeys: box.keyStyle,
    boxActive: box.active,
    boxTilt: box.tilt ? "1" : "0",
    boxExtras: box.extras.join(" "),
    boxMotion: box.ornament?.motion ?? "yok",
  };
  return { vars, data };
}

const TILTS = [-1.2, 0.9, -0.6, 1.1, -0.9, 0.7];
export const tiltOf = (i: number) => TILTS[i % TILTS.length]!;

/** The ornament, checked again here: game.json is data, not code. */
export function ornamentSvg(box: ChoiceBox): string {
  if (!box.ornament) return "";
  const r = sanitizeSvg(box.ornament.svg);
  return r.ok ? r.svg : "";
}

export function fontStack(family: string, fallback: keyof typeof FONT_FALLBACKS): string {
  return `"${family.replace(/"/g, "")}", ${FONT_FALLBACKS[fallback]}`;
}

/** @font-face rules for the downloaded files; an unknown asset is skipped. */
export function fontFaceCss(faces: UiFace[], url: (asset: string) => string | undefined): string {
  return faces
    .map((f) => {
      const src = url(f.asset);
      if (!src) return "";
      return `@font-face{font-family:"${f.family.replace(/"/g, "")}";font-style:${f.style};font-weight:${f.weight};font-display:swap;src:url("${src.replace(/"/g, "%22")}") format("woff2");unicode-range:${f.unicodeRange};}`;
    })
    .join("\n");
}

/** Puts a theme on the page. Without one the stylesheet's plain look stays. */
export function applyTheme(app: HTMLElement, ui: UiTheme | undefined, url: (asset: string) => string | undefined): void {
  const box = ui?.box ?? { ...PLAIN_BOX, accent: "var(--accent)" };
  app.dataset.ui = ui ? "oyun" : "sade";
  app.dataset.caption = ui?.caption ?? "sinema";
  app.dataset.reveal = ui?.reveal ?? "harf";
  app.dataset.texture = ui?.texture ?? "gren";
  if (ui) {
    const s = app.style;
    s.setProperty("--ink", ui.palette.ink);
    s.setProperty("--paper", ui.palette.paper);
    s.setProperty("--accent", ui.palette.accent);
    s.setProperty("--font-text", fontStack(ui.fonts.text.family, ui.fonts.text.fallback));
    s.setProperty("--font-display", fontStack(ui.fonts.text.family, ui.fonts.text.fallback));
    s.setProperty("--font-mono", fontStack(ui.fonts.label.family, ui.fonts.label.fallback));
    s.setProperty("--font-box", fontStack(ui.fonts.box.family, ui.fonts.box.fallback));
    const css = fontFaceCss(ui.faces ?? [], url);
    if (css) {
      const style = document.createElement("style");
      style.dataset.theme = "fonts";
      style.textContent = css;
      document.head.append(style);
    }
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", ui.palette.ink);
  }
  const { vars, data } = boxStyle(box, ui?.fonts.box.fallback === "hand");
  for (const [k, v] of Object.entries(vars)) app.style.setProperty(k, v);
  Object.assign(app.dataset, data);
}

export interface BoxItem {
  id: string;
  text: string;
  exit?: boolean;
  spot?: boolean;
  locked?: boolean;
  hint?: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The options as boxes. `data-choice` is what the click handler reads. */
export function boxesHtml(items: BoxItem[], box: ChoiceBox): string {
  const keys = keyLabels(box.keys, items);
  const ornament = ornamentSvg(box);
  return items
    .map((item, i) => {
      const label = item.spot ? `<span class="spot">İncele: </span>${esc(item.text)}` : esc(item.text);
      const hint = item.locked ? `<span class="box-hint">${esc(item.hint ?? "Şimdilik kapalı")}</span>` : "";
      return `<li style="--i:${i};--tilt:${box.tilt ? tiltOf(i) : 0}deg"><button type="button" class="box${item.exit ? " is-exit" : ""}" data-choice="${esc(item.id)}"${item.locked ? " disabled" : ""}><span class="lit" aria-hidden="true"></span><span class="box-head"><span class="box-key" aria-hidden="true">${esc(keys[i]!)}</span>${ornament ? `<span class="box-orn">${ornament}</span>` : ""}</span><span class="box-text">${label}</span>${hint}</button></li>`;
    })
    .join("");
}

/** The free-text box's head: the recipe's label and ornament. */
export function freeHeadHtml(box: ChoiceBox): string {
  const ornament = ornamentSvg(box);
  if (!box.freeLabel && !ornament) return "";
  return `<span class="box-key" aria-hidden="true">${esc(box.freeLabel ?? "")}</span>${ornament ? `<span class="box-orn">${ornament}</span>` : ""}`;
}
