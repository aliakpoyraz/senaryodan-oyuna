import type { CodexEntry, Game } from "@oyun/schema";
import type { AudioSettings, VoiceMode } from "../audio/audio";

/** Codex, memory and settings panels (the map lives in map.ts). Plain HTML strings. */

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const CATEGORY: Record<CodexEntry["category"], string> = {
  character: "Kişiler",
  location: "Yerler",
  clue: "İpuçları",
  lore: "Arka plan",
};

export function renderCodex(
  game: Game,
  entries: CodexEntry[],
  fresh: ReadonlySet<string>,
  vars: Readonly<Record<string, number>>,
  flags: Readonly<Record<string, boolean>>,
): string {
  const parts: string[] = [];
  const shown = game.state.variables.filter((v) => !v.hidden);
  if (shown.length > 0) {
    parts.push(
      `<section class="sheet-section"><h4>Durum</h4><ul class="entries">${shown
        .map((v) => {
          const value = vars[v.id] ?? v.initial;
          const pct = ((value - v.min) / (v.max - v.min || 1)) * 100;
          return `<li class="meter"><b>${esc(v.label)}</b><span>${value}</span><i style="--v:${pct.toFixed(0)}%"></i></li>`;
        })
        .join("")}</ul></section>`,
    );
  }
  for (const cat of ["character", "location", "clue", "lore"] as const) {
    const list = entries.filter((e) => e.category === cat);
    if (list.length === 0) continue;
    parts.push(
      `<section class="sheet-section"><h4>${CATEGORY[cat]}</h4><ul class="entries">${list
        .map((e) => `<li class="${fresh.has(e.id) ? "is-new" : ""}"><b>${esc(e.title)}</b>${esc(e.text)}</li>`)
        .join("")}</ul></section>`,
    );
  }
  const memories = game.state.flags.filter((f) => flags[f.id]);
  if (memories.length > 0) {
    parts.push(
      `<section class="sheet-section"><h4>Hatırladıkların</h4><ul class="entries">${memories
        .map((f) => `<li>${esc(f.label)}</li>`)
        .join("")}</ul></section>`,
    );
  }
  if (parts.length === 0) parts.push(`<p class="empty">Henüz bir şey kaydedilmedi. Hikâye ilerledikçe burası dolacak.</p>`);
  return parts.join("");
}

/** "Hatırlananlar": the remember notices of this playthrough, newest first. */
export function renderMemories(items: readonly { scene: string; text: string }[]): string {
  if (items.length === 0) {
    return `<p class="empty">Henüz hatırlanan bir şey yok. Önemli kararların burada birikecek.</p>`;
  }
  return `<section class="sheet-section"><ul class="entries">${[...items]
    .reverse()
    .map((m) => `<li><b>${esc(m.text)}</b>${esc(m.scene)}</li>`)
    .join("")}</ul></section>`;
}

export type TextSpeed = "slow" | "normal" | "fast" | "instant";

export interface PlayerSettings extends AudioSettings {
  speed: TextSpeed;
  /** Lines move on by themselves once read (and heard); a tap still moves them sooner. */
  auto: boolean;
}

function seg<T extends string>(name: string, value: T, options: [T, string][]): string {
  return `<span class="seg" role="group">${options
    .map(([v, label]) => `<button type="button" data-set="${name}" data-value="${v}" aria-pressed="${v === value}">${label}</button>`)
    .join("")}</span>`;
}

export function renderSettings(s: PlayerSettings): string {
  return `<section class="sheet-section"><ul class="settings">
    <li><span>Ses</span>${seg("sound", s.sound ? "on" : "off", [["on", "Açık"], ["off", "Kapalı"]])}</li>
    <li><label for="music-level">Müzik düzeyi</label><input id="music-level" type="range" min="0" max="1" step="0.05" value="${s.music}" data-set="music" /></li>
    <li><span>Seslendirme</span>${seg<VoiceMode>("voice", s.voice, [["off", "Kapalı"], ["lines", "Yalnız konuşmalar"], ["all", "Anlatım dahil"]])}</li>
    <li><span>Metin hızı</span>${seg<TextSpeed>("speed", s.speed, [["slow", "Yavaş"], ["normal", "Orta"], ["fast", "Hızlı"], ["instant", "Anında"]])}</li>
    <li><span>Otomatik ilerleme</span>${seg("auto", s.auto ? "on" : "off", [["on", "Açık"], ["off", "Kapalı"]])}</li>
  </ul></section>
  <section class="sheet-section"><h4>Kısayollar</h4><ul class="entries">
    <li>Boşluk ya da Enter: devam · A: otomatik ilerleme · 1–5: seçenek · Z: geri al · K: kodeks · H: harita · Esc: kapat</li>
  </ul></section>`;
}
