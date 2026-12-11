/// <reference lib="dom" />
import type { Profile } from "../logic/summary";

/**
 * The share card: a 4:5 image of the ending, drawn on a canvas in the
 * player's own look (ink, letterbox bars, Bodoni titles, mono captions) and
 * saved as PNG. Nothing here needs the network; fonts fall back to serif.
 */

export interface CardData {
  gameTitle: string;
  endingTitle: string;
  profile: Profile;
  summary: string;
  /** Start-screen values, e.g. { label: "Adın", value: "Ali" }. */
  personal: { label: string; value: string }[];
  accent: string;
  /** A frame of the stage, drawn dimmed behind the text. */
  backdrop?: string;
}

const W = 1080;
const H = 1350;
const PAD = 84;
const BAR = 112;
const INK = "#07090d";
const PAPER = "#ece6da";
const PAPER_DIM = "#a49e92";
const PAPER_FAINT = "#6b675f";
const RULE = "rgba(236, 230, 218, 0.14)";
const DISPLAY = `"Bodoni Moda", "Didot", "Bodoni 72", Georgia, serif`;
const TEXT = `"Literata", "Iowan Old Style", Georgia, serif`;
const MONO = `"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace`;

async function fontsReady(): Promise<void> {
  try {
    await Promise.all([
      document.fonts.load(`italic 500 80px ${DISPLAY}`),
      document.fonts.load(`400 30px ${TEXT}`),
      document.fonts.load(`italic 400 30px ${TEXT}`),
      document.fonts.load(`600 22px ${MONO}`),
    ]);
  } catch {
    /* system fonts then */
  }
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Lines that fit `width`; the last one ends with an ellipsis when text is left over. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i]!;
    if (ctx.measureText(next).width <= width || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = words[i]!;
    if (lines.length === maxLines) {
      let last = lines[maxLines - 1]!;
      while (last && ctx.measureText(`${last}…`).width > width) last = last.slice(0, -1).trimEnd();
      lines[maxLines - 1] = `${last}…`;
      return lines;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function caps(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, size = 22, align: CanvasTextAlign = "left"): void {
  ctx.font = `600 ${size}px ${MONO}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.letterSpacing = `${(size * 0.16).toFixed(1)}px`;
  ctx.fillText(text.toLocaleUpperCase("tr"), x, y);
  ctx.letterSpacing = "0px";
  ctx.textAlign = "left";
}

export async function drawCard(data: CardData): Promise<HTMLCanvasElement> {
  await fontsReady();
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.textBaseline = "alphabetic";

  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, W, H);
  const img = data.backdrop ? await loadImage(data.backdrop) : null;
  if (img) {
    const scale = Math.max(W / img.width, H / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.globalAlpha = 0.42;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    ctx.globalAlpha = 1;
  }
  const fade = ctx.createLinearGradient(0, 0, 0, H);
  fade.addColorStop(0, "rgba(7, 9, 13, 0.35)");
  fade.addColorStop(0.45, "rgba(7, 9, 13, 0.82)");
  fade.addColorStop(1, "rgba(7, 9, 13, 0.97)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, W, H);

  // Letterbox bars, the player's signature.
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, BAR);
  ctx.fillRect(0, H - BAR, W, BAR);
  caps(ctx, `Son · ${data.gameTitle}`, PAD, BAR / 2 + 8, data.accent);

  const width = W - PAD * 2;
  let y = BAR + 120;

  // The ending reached.
  ctx.font = `italic 500 92px ${DISPLAY}`;
  ctx.fillStyle = PAPER;
  for (const line of wrap(ctx, data.endingTitle, width, 2)) {
    ctx.fillText(line, PAD, y);
    y += 96;
  }

  // Profile.
  y += 36;
  ctx.fillStyle = RULE;
  ctx.fillRect(PAD, y, width, 2);
  y += 64;
  caps(ctx, "Oyuncu profili", PAD, y, PAPER_DIM, 20);
  y += 72;
  ctx.font = `italic 500 64px ${DISPLAY}`;
  ctx.fillStyle = data.accent;
  for (const line of wrap(ctx, data.profile.baslik, width, 2)) {
    ctx.fillText(line, PAD, y);
    y += 70;
  }
  y += 18;
  ctx.font = `400 32px ${TEXT}`;
  for (const item of data.profile.cizgiler) {
    const lines = wrap(ctx, item, width - 48, 2);
    ctx.fillStyle = data.accent;
    ctx.fillText("—", PAD, y);
    ctx.fillStyle = PAPER;
    for (const line of lines) {
      ctx.fillText(line, PAD + 48, y);
      y += 44;
    }
    y += 10;
  }

  // Summary, as much as fits above the bottom bar.
  y += 30;
  ctx.fillStyle = RULE;
  ctx.fillRect(PAD, y, width, 2);
  y += 62;
  ctx.font = `italic 400 30px ${TEXT}`;
  ctx.fillStyle = PAPER_DIM;
  const room = Math.max(1, Math.floor((H - BAR - 56 - y) / 44) + 1);
  for (const line of wrap(ctx, data.summary, width, Math.min(7, room))) {
    ctx.fillText(line, PAD, y);
    y += 44;
  }

  // Start-screen values in the bottom bar.
  const personal = data.personal.map((p) => `${p.label} · ${p.value}`).join("   ");
  caps(ctx, personal || data.gameTitle, PAD, H - BAR / 2 + 8, PAPER_FAINT, 20);
  return canvas;
}

/** On phones the share sheet (save to photos); elsewhere a PNG download. */
export async function saveCard(canvas: HTMLCanvasElement, filename: string, title: string): Promise<void> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Kart çizilemedi");
  const file = new File([blob], filename, { type: "image/png" });
  const touch = matchMedia("(pointer: coarse)").matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
