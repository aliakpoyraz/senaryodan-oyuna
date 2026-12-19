import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod";
import { contrast, coversTurkish, sanitizeSvg, UiTheme } from "@oyun/schema";
import type { Asset, Game, GameNode, UiFace, UiFont } from "@oyun/schema";
import { Approval } from "./book";
import { ALL_LAYERS, assemble } from "./compose";
import type { Chosen } from "./compose";
import type { CheckResult, Run } from "./run";

/**
 * Aşama 4 · Arayüz: the designer agent writes this game's subtitle look and
 * choice box as a recipe (arayuz.json); the code checks it, downloads its
 * fonts into the package and photographs it with the game's real texts; the
 * interface judge looks at the photographs.
 *
 *   arayuz.json                 the designer's latest recipe
 *   arayuz.geri.md              why the last round was sent back
 *   arayuz/secili.json          the last recipe that passed the code checks, with its font files
 *   arayuz/onizleme/*.png       screenshots for the judge; kontrol.md lists them with the measured issues
 *   turlar/onay-arayuz-N.json   the judge's verdict on round N
 */

/** What the designer writes: the theme without the downloaded files. */
export const UiDesign = UiTheme.omit({ faces: true });
export type UiDesign = z.infer<typeof UiDesign>;


export const MIN_TEXT_CONTRAST = 4.5;
export const MIN_MARK_CONTRAST = 3;

const FEEDBACK = "arayuz.geri.md";

export interface UiCheckOptions {
  /** Injected in tests; the real one reaches Google Fonts. */
  fetch?: typeof fetch;
  /** Screenshots need the built player and a browser; tests switch them off. */
  screenshots?: boolean;
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

export async function checkUi(run: Run, round: number, opts: UiCheckOptions = {}): Promise<CheckResult> {
  if (!run.has("arayuz.json")) return run.record("arayuz", round, { passed: false, score: 0, notes: ["arayuz.json yok; ajan dosyayı yazmamış."], formatError: true });
  let raw: unknown;
  try {
    raw = run.read("arayuz.json");
  } catch (error) {
    return run.record("arayuz", round, { passed: false, score: 0, notes: [`arayuz.json geçerli JSON değil: ${(error as Error).message}`], formatError: true });
  }
  const parsed = UiDesign.safeParse(raw);
  if (!parsed.success) {
    const notes = parsed.error.issues.slice(0, 15).map((i) => `arayuz.json biçim hatası, ${i.path.join(".") || "(kök)"}: ${i.message}`);
    return run.record("arayuz", round, { passed: false, score: 0, notes, formatError: true });
  }
  const design = parsed.data;
  const box = design.box;

  // Recipe rules the schema cannot say.
  const format: string[] = [];
  if (box.extras.includes("bant") && box.extras.includes("raptiye")) format.push("box.extras: bant ve raptiye birlikte olamaz; birini seç.");
  if (box.extras.includes("serit") && !box.stripe) format.push("box.extras serit içeriyor ama box.stripe (şerit renkleri) yok.");
  if (box.ornament) {
    const svg = sanitizeSvg(box.ornament.svg);
    if (!svg.ok) format.push(`box.ornament.svg: ${svg.error}`);
    else if (box.ornament.motion === "don" && !svg.svg.includes('class="don"')) format.push('box.ornament.motion "don" ama dönecek parça yok: dönen öğeye class="don" ver.');
  }
  if (format.length) return run.record("arayuz", round, { passed: false, score: 0, notes: format, formatError: true });

  // What a reader needs: readable colours, enough marks for the widest choice.
  const notes: string[] = [];
  const need = (label: string, a: string, b: string, min: number) => {
    const r = contrast(a, b);
    if (r < min) notes.push(`${label} kontrastı ${r.toFixed(1)}:1, en az ${min}:1 olmalı (${a} / ${b}).`);
  };
  need("Altyazı yazısı / karartma (palette.paper / palette.ink)", design.palette.paper, design.palette.ink, MIN_TEXT_CONTRAST);
  need("Vurgu / karartma (palette.accent / palette.ink)", design.palette.accent, design.palette.ink, MIN_MARK_CONTRAST);
  need("Kutu yazısı / kutu yüzeyi (box.ink / box.fill)", box.ink, box.fill, MIN_TEXT_CONTRAST);
  need("Kutu vurgusu / kutu yüzeyi (box.accent / box.fill)", box.accent, box.fill, MIN_MARK_CONTRAST);

  const game = baseGame(run);
  const widest = Math.max(0, ...game.nodes.map(optionCount));
  if (Array.isArray(box.keys) && box.keys.length < widest) {
    notes.push(`box.keys ${box.keys.length} etiket veriyor ama en kalabalık seçimde ${widest} seçenek var; en az ${widest} etiket yaz ya da "sayi"/"harf" kullan.`);
  }

  // Fonts: they must exist on Google Fonts and carry the Turkish letters.
  const fonts = await downloadFonts(run, [design.fonts.text, design.fonts.label, design.fonts.box], opts.fetch ?? fetch);
  notes.push(...fonts.errors);
  const warnings = [...fonts.warnings];

  if (notes.length) {
    return run.record("arayuz", round, { passed: false, score: -notes.length, notes }, FEEDBACK);
  }

  const chosen: Chosen = { ui: { ...design, ...(fonts.faces.length ? { faces: fonts.faces } : {}) }, assets: fonts.assets };
  mkdirSync(run.path("arayuz"), { recursive: true });
  run.write("arayuz/secili.json", chosen);

  const shots = opts.screenshots === false ? { files: [], issues: [], warning: undefined } : await screenshots(run, game, chosen);
  if (shots.warning) warnings.push(shots.warning);
  writeReport(run, round, design, shots.files, shots.issues, warnings);

  const summary = [
    `nesne: ${box.object}`,
    `yazı tipleri: ${[...new Set([design.fonts.text.family, design.fonts.label.family, design.fonts.box.family])].join(", ")} (${fonts.faces.length} dosya)`,
    ...(shots.files.length ? [`önizleme: ${shots.files.join(", ")}`] : []),
    ...shots.issues.map((i) => `ölçüm: ${i}`),
    ...warnings.map((w) => `uyarı: ${w}`),
    "→ onay-arayuz arayuz/kontrol.md'yi ve görüntüleri okuyacak",
  ];
  return run.record("arayuz", round, { passed: true, score: 0, notes: summary });
}

/** The interface judge's verdict: a rejection goes back to the designer. */
export function checkUiJudge(run: Run, round: number): CheckResult {
  const file = `turlar/onay-arayuz-${round}.json`;
  if (!run.has(file)) return run.record("onayarayuz", round, { passed: false, score: 0, notes: [`${file} yok; hakem dosyayı yazmamış.`], formatError: true });
  const parsed = Approval.safeParse(run.read(file));
  if (!parsed.success) {
    return run.record("onayarayuz", round, { passed: false, score: 0, notes: parsed.error.issues.slice(0, 10).map((i) => `${file} biçim hatası, ${i.path.join(".") || "(kök)"}: ${i.message}`), formatError: true });
  }
  const a = parsed.data;
  const passed = a.decision === "pass";
  return run.record("onayarayuz", round, { passed, score: a.score, notes: passed ? a.reasons : [...a.fixes, ...a.reasons.map((r) => `gerekçe: ${r}`)] }, FEEDBACK);
}

/** The game as it stands: the built one when there is one (it may carry produced assets), else the book assembled. */
function baseGame(run: Run): Game {
  if (run.has("oyun/game.json")) return run.read("oyun/game.json") as Game;
  return assemble(run, ALL_LAYERS).game;
}

/** Options a scene lists at most: all options of a choice, the spots of an exploration. */
function optionCount(node: GameNode): number {
  if (node.type !== "scene") return 0;
  const i = node.interaction;
  if (i.type === "choice") return i.options.length;
  if (i.type === "explore") return i.spots.length;
  return 0;
}

// ---------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SUBSETS = new Set(["latin", "latin-ext"]);

interface CssFace {
  subset: string;
  style: "normal" | "italic";
  weight: number;
  url: string;
  unicodeRange: string;
}

/** The @font-face blocks Google Fonts serves, latin and latin-ext only. */
export function parseFontCss(css: string): CssFace[] {
  const out: CssFace[] = [];
  const block = /\/\*\s*([a-z0-9-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = block.exec(css))) {
    const [, subset, body] = m;
    if (!SUBSETS.has(subset!)) continue;
    const style = /font-style:\s*(normal|italic)/.exec(body!)?.[1] as "normal" | "italic" | undefined;
    const weight = Number(/font-weight:\s*(\d+)/.exec(body!)?.[1]);
    const url = /src:\s*url\((https:[^)\s]+)\)/.exec(body!)?.[1];
    const unicodeRange = /unicode-range:\s*([^;]+);/.exec(body!)?.[1]?.trim();
    if (style && weight && url && unicodeRange) out.push({ subset: subset!, style, weight, url, unicodeRange });
  }
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function downloadFonts(
  run: Run,
  wanted: UiFont[],
  fetchFn: typeof fetch,
): Promise<{ faces: UiFace[]; assets: Record<string, Asset>; errors: string[]; warnings: string[] }> {
  const faces: UiFace[] = [];
  const assets: Record<string, Asset> = {};
  const errors: string[] = [];
  const warnings: string[] = [];
  const families = [...new Set(wanted.map((f) => f.family.trim()))];
  const dir = run.path("oyun", "fonts");
  for (const family of families) {
    let css: string | undefined;
    try {
      css = await fontCss(family, fetchFn);
    } catch (error) {
      warnings.push(`Google Fonts'a ulaşılamadı (${(error as Error).message}); "${family}" indirilmedi, oyun yedek yazı tipiyle açılır.`);
      continue;
    }
    if (css === undefined) {
      errors.push(`"${family}" diye bir Google Fonts yazı tipi yok; adı fonts.google.com'daki gibi yaz (ör. "IBM Plex Mono", "Caveat").`);
      continue;
    }
    const list = parseFontCss(css);
    const regular = list.filter((f) => f.style === "normal");
    if (!coversTurkish(regular.map((f) => f.unicodeRange))) {
      errors.push(`"${family}" yazı tipinde Türkçe harfler (ğ, ı, İ, ş) yok; latin-ext alt kümesi olan bir yazı tipi seç.`);
      continue;
    }
    mkdirSync(dir, { recursive: true });
    const byUrl = new Map<string, string>();
    for (const f of list) {
      let id = byUrl.get(f.url);
      if (!id) {
        const name = `${slug(family)}-${f.weight}${f.style === "italic" ? "i" : ""}-${f.subset}`;
        id = `font/${name}`;
        const file = join(dir, `${name}.woff2`);
        if (!existsSync(file)) {
          try {
            const res = await fetchFn(f.url, { headers: { "user-agent": UA } });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            writeFileSync(file, Buffer.from(await res.arrayBuffer()));
          } catch (error) {
            warnings.push(`"${family}" dosyası indirilemedi (${(error as Error).message}).`);
            continue;
          }
        }
        assets[id] = { kind: "font", src: `fonts/${name}.woff2` };
        byUrl.set(f.url, id);
      }
      faces.push({ family, style: f.style, weight: f.weight, unicodeRange: f.unicodeRange, asset: id });
    }
  }
  return { faces, assets, errors, warnings };
}

/** The family's CSS with a regular, a semibold and an italic face when it has them. Undefined: no such family. */
async function fontCss(family: string, fetchFn: typeof fetch): Promise<string | undefined> {
  const name = encodeURIComponent(family).replace(/%20/g, "+");
  for (const axes of [":ital,wght@0,400;0,600;1,400", ":wght@400;600", ""]) {
    const res = await fetchFn(`https://fonts.googleapis.com/css2?family=${name}${axes}&display=swap`, { headers: { "user-agent": UA } });
    if (res.ok) return res.text();
    if (res.status !== 400) throw new Error(`HTTP ${res.status}`);
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Screenshots
// ---------------------------------------------------------------------------

const VIEWS = [
  { name: "altyazi-genis", an: "altyazi", width: 1440, height: 900 },
  { name: "secim-genis", an: "secim", width: 1440, height: 900 },
  { name: "secim-telefon", an: "secim", width: 390, height: 844 },
  { name: "altyazi-telefon", an: "altyazi", width: 390, height: 844 },
  { name: "yazma-genis", an: "yazma", width: 1440, height: 900 },
] as const;

/** The built player must carry the preview page and be newer than its sources. */
export function ensurePlayerBuilt(): string | undefined {
  const pkg = fileURLToPath(new URL("../../player/", import.meta.url));
  const built = join(pkg, "dist", "onizleme.html");
  const newest = (dir: string): number =>
    readdirSync(dir, { withFileTypes: true }).reduce((t, e) => Math.max(t, e.isDirectory() ? newest(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs), 0);
  const sources = Math.max(newest(join(pkg, "src")), statSync(join(pkg, "index.html")).mtimeMs, statSync(join(pkg, "onizleme.html")).mtimeMs);
  if (existsSync(built) && statSync(built).mtimeMs >= sources) return undefined;
  const repo = fileURLToPath(new URL("../../../", import.meta.url));
  const res = spawnSync("npm", ["run", "oynatici:derle", "--silent"], { cwd: repo, stdio: "pipe", timeout: 180_000, shell: process.platform === "win32" });
  return res.status === 0 ? undefined : `oynatıcı derlenemedi: ${String(res.stderr ?? "").slice(0, 200)}`;
}

/** Chrome, Edge or KITAP_TARAYICI through playwright-core; `undefined` when none starts. */
export async function launchBrowser() {
  const { chromium } = await import("playwright-core");
  const attempts = [
    ...(process.env.KITAP_TARAYICI ? [() => chromium.launch({ executablePath: process.env.KITAP_TARAYICI })] : []),
    () => chromium.launch({ channel: "chrome" }),
    () => chromium.launch({ channel: "msedge" }),
    () => chromium.launch(),
  ];
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch {
      /* try the next browser */
    }
  }
  return undefined;
}

async function screenshots(run: Run, game: Game, chosen: Chosen): Promise<{ files: string[]; issues: string[]; warning?: string }> {
  const build = ensurePlayerBuilt();
  if (build) return { files: [], issues: [], warning: `Önizleme alınamadı: ${build}` };
  // A copy beside game.json, so the preview finds the shots' images and the font files.
  const previewGame: Game = { ...game, meta: { ...game.meta, ui: chosen.ui }, assets: { ...game.assets, ...chosen.assets } };
  mkdirSync(run.path("oyun"), { recursive: true });
  run.write("oyun/arayuz-onizleme.json", previewGame);
  const out = run.path("arayuz", "onizleme");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const browser = await launchBrowser();
  if (!browser) return { files: [], issues: [], warning: "Önizleme alınamadı: tarayıcı bulunamadı (Chrome ya da Edge kurulu olmalı; başka bir tarayıcı için KITAP_TARAYICI=<yol>)." };
  const { startServer } = await import("@oyun/player/server");
  const server = await startServer({ gameDir: run.path("oyun"), port: 0, host: "127.0.0.1", log: false });
  const files: string[] = [];
  const issues: string[] = [];
  const hasFree = game.nodes.some((n) => n.type === "scene" && n.interaction.type === "freeText");
  try {
    for (const view of VIEWS) {
      if (view.an === "yazma" && !hasFree) continue;
      const page = await browser.newPage({ viewport: { width: view.width, height: view.height } });
      try {
        const url = new URL(`onizleme.html?oyun=arayuz-onizleme.json&an=${view.an}`, server.url.replace("localhost", "127.0.0.1"));
        await page.goto(url.href, { waitUntil: "load", timeout: 30_000 });
        await page.waitForSelector("body[data-hazir]", { timeout: 20_000 });
        const found = JSON.parse((await page.getAttribute("body", "data-sorunlar")) ?? "[]") as string[];
        for (const i of found) issues.push(`${view.name}: ${i}`);
        const file = `arayuz/onizleme/${view.name}.png`;
        await page.screenshot({ path: run.path(file) });
        files.push(file);
      } catch (error) {
        issues.push(`${view.name}: önizleme açılmadı (${(error as Error).message.split("\n")[0]})`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
  return { files, issues };
}

function writeReport(run: Run, round: number, design: UiDesign, files: string[], issues: string[], warnings: string[]): void {
  const lines = [
    `# Arayüz kontrolü · tur ${round}`,
    "",
    `Nesne: ${design.box.object}`,
    `Altyazı: ${design.caption}, ${design.reveal}, doku ${design.texture}`,
    `Yazı tipleri: altyazı ${design.fonts.text.family}, etiket ${design.fonts.label.family}, kutu ${design.fonts.box.family}`,
    "",
    "## Görüntüler",
    "",
    ...(files.length ? files.map((f) => `- ${f}`) : ["- (alınamadı; tarifi JSON'dan değerlendir)"]),
    "",
    "## Ölçülen sorunlar",
    "",
    ...(issues.length ? issues.map((i) => `- ${i}`) : ["- yok"]),
    "",
    "## Uyarılar",
    "",
    ...(warnings.length ? warnings.map((w) => `- ${w}`) : ["- yok"]),
  ];
  writeFileSync(run.path("arayuz", "kontrol.md"), `${lines.join("\n")}\n`);
}
