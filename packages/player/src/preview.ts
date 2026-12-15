/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import type { Beat, Game, GameNode } from "@oyun/schema";
import { resolveSet } from "./logic/defaults";
import { lineMeasure, paginate } from "./ui/caption";
import { applyTheme, boxesHtml, freeHeadHtml, PLAIN_BOX, type BoxItem } from "./ui/theme";

/**
 * One still frame of the game's interface, for the build's screenshots and the
 * interface judge: onizleme.html?an=altyazi|secim|yazma[&dugum=<id>].
 * It draws the real texts of the game and reports what does not fit in
 * body[data-sorunlar] (JSON); body[data-hazir] says the frame is ready.
 */

type Moment = "altyazi" | "secim" | "yazma";

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const app = $("#app");
const issues: string[] = [];
/** The build writes its candidate beside game.json, so a built game is never overwritten for a preview. */
const asked = new URLSearchParams(location.search).get("oyun");
const source = asked && /^[\w.-]+\.json$/.test(asked) ? asked : "game.json";

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const moment = (params.get("an") ?? "secim") as Moment;
  const game = (await (await fetch(`./${source}`, { cache: "no-cache" })).json()) as Game;
  const url = (id: string) => {
    const asset = game.assets?.[id];
    return asset ? new URL(asset.src, new URL(`./${source}`, location.href)).href : undefined;
  };
  applyTheme(app, game.meta.ui, url);
  app.dataset.auto = "1";

  const scenes = game.nodes.filter((n): n is Extract<GameNode, { type: "scene" }> => n.type === "scene");
  const wanted = params.get("dugum");
  let node: GameNode | undefined = wanted ? game.nodes.find((n) => n.id === wanted) : undefined;
  if (!node) {
    if (moment === "secim") node = [...scenes].sort((a, b) => weight(b) - weight(a))[0];
    else if (moment === "yazma") node = scenes.find((n) => n.interaction.type === "freeText");
    else node = [...game.nodes].sort((a, b) => longest(b).text.length - longest(a).text.length)[0];
  }
  if (!node) {
    document.body.dataset.yok = "1";
    return finish();
  }

  backdrop(game, node, url);
  const loc = game.world.locations.find((l) => l.id === node!.location);
  $(".slate-place").textContent = loc?.name ?? "";
  $(".slate-time").textContent = node.type === "scene" ? [node.time, `Perde ${["I", "II", "III"][node.act - 1]}`].filter(Boolean).join(" · ") : "Son";
  app.dataset.align = node.visual?.shots[0]?.captionAlign ?? "orta";

  if (moment === "altyazi" || node.type !== "scene") caption(game, longest(node));
  else ask(game, node, moment);
  await finish();
}

/** How hard a scene's choice is to lay out: more options, longer texts. */
function weight(n: Extract<GameNode, { type: "scene" }>): number {
  const items = items_(n);
  return items.length * 1000 + items.reduce((s, i) => s + i.text.length, 0);
}

function items_(n: Extract<GameNode, { type: "scene" }>): BoxItem[] {
  const i = n.interaction;
  if (i.type === "choice") return i.options.map((o) => ({ id: o.id, text: o.text }));
  if (i.type === "explore") return [...i.spots.map((s) => ({ id: s.id, text: s.label, spot: true })), { id: "exit", text: i.exit.text, exit: true }];
  if (i.type === "continue") return [{ id: "continue", text: i.text ?? "Devam", exit: true }];
  return [];
}

function longest(n: GameNode): Beat {
  return [...n.beats].sort((a, b) => b.text.length - a.text.length)[0] ?? { type: "narration", text: n.title };
}

function backdrop(game: Game, node: GameNode, url: (id: string) => string | undefined): void {
  const el = $("#backdrop");
  const asset = node.visual?.shots.find((s) => s.asset && game.assets?.[s.asset]?.kind === "image")?.asset;
  const src = asset ? url(asset) : undefined;
  if (src) {
    el.innerHTML = `<img alt="" src="${src}">`;
    return;
  }
  const loc = game.world.locations.find((l) => l.id === node.location) ?? game.world.locations[0]!;
  const set = resolveSet(loc);
  el.style.background = `radial-gradient(ellipse 80% 40% at 50% 62%, ${set.light.color}33, transparent 70%), linear-gradient(to bottom, ${set.sky.top}, ${set.sky.bottom} 58%, ${set.fog.color} 60%, #000 100%)`;
}

function caption(game: Game, beat: Beat): void {
  const line = $(".line");
  const dialogue = beat.type === "line";
  const speaker = $(".speaker");
  speaker.hidden = !dialogue;
  if (dialogue) {
    $(".speaker-name").textContent = game.world.characters.find((c) => c.id === beat.speaker)?.name ?? beat.speaker;
    $(".speaker-mood").textContent = beat.emotion ?? "";
  }
  line.className = `line${dialogue ? " is-dialogue" : ""}`;
  const measure = lineMeasure(line, innerWidth <= 640 ? 3 : 2);
  const pages = paginate(beat.text, measure.fits);
  measure.done();
  line.textContent = pages[0] ?? "";
  $(".dots").innerHTML = pages.length > 1 ? pages.map((_, i) => `<span class="${i === 0 ? "on" : ""}"></span>`).join("") : "";
  if (pages.some((p) => p.split(/\s+/).length === 1 && p.length > 24)) issues.push("Altyazıda bir sözcük tek başına satıra sığmıyor.");
}

function ask(game: Game, node: Extract<GameNode, { type: "scene" }>, moment: Moment): void {
  const box = game.meta.ui?.box ?? { ...PLAIN_BOX, accent: "var(--accent)" };
  const i = node.interaction;
  const prompt = "prompt" in i ? i.prompt : undefined;
  app.classList.add("is-asking");
  app.classList.toggle("has-ask", Boolean(prompt));
  const askEl = $(".ask");
  askEl.hidden = !prompt;
  askEl.textContent = prompt ?? "";
  if (!prompt) caption(game, longest(node));
  if (i.type === "choice" && i.timer) $(".timer").hidden = false;
  if (moment === "yazma" || i.type === "freeText") {
    const form = $<HTMLFormElement>(".free");
    $(".free .box-head").innerHTML = freeHeadHtml(box);
    $<HTMLInputElement>("#free-input").placeholder = i.type === "freeText" ? (i.placeholder ?? "Kendi cümlenle yaz…") : "";
    form.hidden = false;
    return;
  }
  const opts = $<HTMLOListElement>(".opts");
  const items = items_(node);
  opts.innerHTML = boxesHtml(items, box);
  opts.style.setProperty("--n", String(items.length <= 3 ? items.length : items.length === 4 ? 2 : 3));
  opts.hidden = false;
  opts.querySelector(".box")?.classList.add("is-active");
}

/** What a person would notice: options off the screen, words spilling out of a box, a font that never came. */
async function measure(game: Game): Promise<void> {
  const reel = $(".reel");
  const top = reel.getBoundingClientRect().top / innerHeight;
  if (reel.scrollHeight > reel.clientHeight + 2) issues.push("Seçenekler ekrana sığmıyor; oyuncunun kaydırması gerekiyor.");
  // A phone may give most of the screen to the options; a wide screen should keep the scene.
  else if (app.classList.contains("is-asking") && top < (innerWidth <= 640 ? 0.06 : 0.2)) issues.push(`Seçim alanı ekranın %${Math.round((1 - top) * 100)}'ini kaplıyor; sahne görünmüyor.`);
  for (const t of document.querySelectorAll<HTMLElement>(".box-text, .box-key")) {
    if (t.scrollWidth > t.clientWidth + 1) issues.push(`Kutudaki yazı taşıyor: "${t.textContent?.slice(0, 40)}"`);
  }
  for (const b of document.querySelectorAll<HTMLElement>(".box")) {
    const key = b.querySelector<HTMLElement>(".box-key");
    if (key && key.offsetWidth > b.clientWidth * 0.6) issues.push(`Köşe etiketi kutuya göre çok uzun: "${key.textContent}"`);
  }
  const fonts = game.meta.ui?.fonts;
  if (fonts && game.meta.ui?.faces?.length) {
    for (const f of new Set([fonts.text.family, fonts.label.family, fonts.box.family])) {
      // Faces load when first used: ask for each one, then see whether it came.
      await document.fonts.load(`16px "${f}"`, "ğışİ").catch(() => []);
      if (!document.fonts.check(`16px "${f}"`, "ğışİ")) issues.push(`"${f}" yazı tipi yüklenmedi; yedek yazı tipi görünüyor.`);
    }
  }
}

async function finish(): Promise<void> {
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  try {
    const game = (await (await fetch(`./${source}`, { cache: "force-cache" })).json()) as Game;
    await measure(game);
  } catch {
    /* the frame still shows */
  }
  document.body.dataset.sorunlar = JSON.stringify([...new Set(issues)]);
  document.body.dataset.hazir = "1";
}

main().catch((error) => {
  document.body.dataset.sorunlar = JSON.stringify([`Önizleme açılamadı: ${error instanceof Error ? error.message : String(error)}`]);
  document.body.dataset.hazir = "1";
});
