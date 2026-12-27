/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { buildIndex, EXIT_ID, Session } from "@oyun/engine";
import type { GameIndex, StepResult, View } from "@oyun/engine";
import type { Beat, Character, Game, GameNode, Location, Shot, StageSet, Transition } from "@oyun/schema";
import { AudioDirector } from "./audio/audio";
import {
  deriveMusicKind,
  deriveSfxKind,
  deriveSoundscape,
  deriveVoice,
  isVoiceOnly,
  resolveLook,
  resolveSet,
  type VoiceSettings,
} from "./logic/defaults";
import { luminance, mix } from "./logic/hash";
import { spotShot } from "./logic/shots";
import { interpretLocal } from "./logic/intent";
import { fallbackProfile, fallbackSummary, kitSummary, type Summary, type SummaryRequest, type SummaryStep } from "./logic/summary";
import { Stage, type Framing, type Motion } from "./stage/stage";
import { depths, renderMap } from "./ui/map";
import { drawCard, saveCard } from "./ui/card";
import { esc, renderCodex, renderMemories, renderSettings, type PlayerSettings, type TextSpeed } from "./ui/panels";
import { holdMs, lineMeasure, paginate, reveal, type RevealMode } from "./ui/caption";
import { applyTheme, boxesHtml, freeHeadHtml, PLAIN_BOX, type BoxItem } from "./ui/theme";

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

function $<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T {
  return root.querySelector(sel) as T;
}
const app = $("#app");
const ui = {
  canvas: $<HTMLCanvasElement>("#stage"),
  still: $("#still"),
  stillImg: $<HTMLImageElement>("#still img"),
  stillVideo: $<HTMLVideoElement>("#still video"),
  snap: $<HTMLImageElement>("#snap"),
  veil: $("#veil"),
  place: $(".slate-place"),
  time: $(".slate-time"),
  tools: $(".tools"),
  codexDot: $(".tool-dot"),
  autoTool: $<HTMLButtonElement>('[data-tool="auto"]'),
  reel: $(".reel"),
  timer: $(".timer"),
  timerFill: $(".timer i"),
  speaker: $(".speaker"),
  speakerName: $(".speaker-name"),
  speakerMood: $(".speaker-mood"),
  line: $(".line"),
  live: $(".reel .sr-only"),
  ask: $(".ask"),
  opts: $<HTMLOListElement>(".opts"),
  free: $<HTMLFormElement>(".free"),
  freeHead: $(".free .box-head"),
  freeInput: $<HTMLInputElement>("#free-input"),
  dots: $(".foot .dots"),
  hold: $(".foot .hold"),
  toast: $("#toast"),
  title: $("#title"),
  personal: $<HTMLFormElement>(".title-personal"),
  final: $("#final"),
  finalInner: $(".final-inner"),
  sheet: $("#sheet"),
  sheetBody: $(".sheet-body"),
  error: $("#error"),
};

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Settings and save
// ---------------------------------------------------------------------------

const SETTINGS_KEY = "oynatici:ayarlar";
const settings: PlayerSettings = { sound: true, music: 0.7, voice: "all", speed: "normal", auto: true };
try {
  Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}"));
} catch {
  /* private mode */
}
function saveSettings(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

interface SaveData {
  choices: string[];
  typed: Record<string, string>;
  seen: string[];
  edges: string[];
  /** Start-screen values the playthrough began with. */
  slots?: Record<string, string>;
  /** Step position to the free text the interpreter accepted there. */
  said?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Game state
// ---------------------------------------------------------------------------

let game: Game;
let index: GameIndex;
let session: Session;
let stage: Stage;
let audio: AudioDirector;
let saveKey = "";
const characters = new Map<string, Character>();
const voices = new Map<string, VoiceSettings>();
const locations = new Map<string, Location>();
const sets = new Map<string, StageSet>();
let mapDepth = new Map<string, number>();
let seen: string[] = [];
let edges: string[] = [];
let typed: Record<string, string> = {};
let codexSeen = new Set<string>();
let codexFresh = new Set<string>();
let currentLocation = "";
const NARRATOR: VoiceSettings = { pitch: 1, rate: 1.02 };

class Cancelled extends Error {}
let generation = 0;
const waiters = new Set<{ reject(e: Error): void }>();
function cancelAll(): void {
  generation++;
  for (const w of waiters) w.reject(new Cancelled());
  waiters.clear();
  audio?.stopVoice();
  clearTimer();
}
function guard(g: number): void {
  if (g !== generation) throw new Cancelled();
}

function assetUrl(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const asset = game.assets?.[id];
  if (!asset) return undefined;
  return new URL(asset.src, new URL("./game.json", location.href)).href;
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function boot(): Promise<void> {
  let res: Response;
  try {
    res = await fetch("./game.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    game = (await res.json()) as Game;
    index = buildIndex(game);
  } catch (error) {
    fail(`game.json okunamadı: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  document.title = game.meta.title;
  saveKey = `oynatici:${game.meta.id}:kayit`;
  applyTheme(app, game.meta.ui, (id) => assetUrl(id));
  syncAuto();
  game.world.characters.forEach((c, i) => {
    characters.set(c.id, c);
    voices.set(c.id, deriveVoice(c, i));
  });
  for (const loc of game.world.locations) {
    locations.set(loc.id, loc);
    const times = game.nodes.flatMap((n) => (n.location === loc.id && n.type === "scene" && n.time ? [n.time] : []));
    sets.set(loc.id, resolveSet(loc, { times }));
  }
  mapDepth = depths(game);

  stage = new Stage(ui.canvas, reducedMotion);
  // The subject rises a little as the subtitles (and later the options) take the bottom.
  const insets = () => stage.setInsets(0, Math.min(ui.reel.offsetHeight, innerHeight * 0.6) * 0.5);
  new ResizeObserver(insets).observe(ui.reel);
  audio = new AudioDirector((id) => assetUrl(id));
  audio.settings = { sound: settings.sound, music: settings.music, voice: settings.voice };

  // Title card over the cover location (or the cover image).
  const startNode = game.nodes.find((n) => n.id === game.start);
  const coverLoc = game.meta.coverLocation ?? startNode?.location ?? game.world.locations[0]!.id;
  showLocation(coverLoc);
  stage.setCast([]);
  stage.setShot({ framing: "wide", motion: "subtle" }, true);
  stage.orbit = true;
  const coverUrl = assetUrl(game.meta.cover);
  if (coverUrl) showStill(coverUrl);

  $(".title-genre").textContent = [game.meta.genre, game.meta.estimatedMinutes ? `yaklaşık ${game.meta.estimatedMinutes} dakika` : ""]
    .filter(Boolean)
    .join(" · ");
  $("#title-name").textContent = game.meta.title;
  $(".title-tagline").textContent = game.meta.tagline;
  const saved = loadSave();
  const resume = $<HTMLButtonElement>('[data-act="resume"]');
  resume.hidden = !saved || saved.choices.length === 0;
  renderPersonal();
  app.dataset.screen = "title";

  $('[data-act="start"]').addEventListener("click", () => begin(null));
  ui.personal.addEventListener("submit", (e) => {
    e.preventDefault();
    begin(null);
  });
  resume.addEventListener("click", () => begin(saved));
  bindInput();
}

// Start-screen questions for the game's personal slots; the last answers are offered again.
function personalKey(): string {
  return `oynatici:${game.meta.id}:kisisel`;
}

function renderPersonal(): void {
  const slots = game.personal?.slots ?? [];
  ui.personal.hidden = slots.length === 0;
  if (slots.length === 0) return;
  let last: Record<string, string> = {};
  try {
    last = JSON.parse(localStorage.getItem(personalKey()) ?? "{}") as Record<string, string>;
  } catch {
    /* private mode */
  }
  ui.personal.innerHTML = `${slots
    .map(
      (slot) => `<p class="title-field"><label for="slot-${esc(slot.id)}">${esc(slot.prompt)}</label><input id="slot-${esc(slot.id)}" name="${esc(slot.id)}" maxlength="${slot.maxLength}" placeholder="${esc(slot.default)}" value="${esc(last[slot.id] ?? "")}" autocomplete="off" enterkeyhint="go" /></p>`,
    )
    .join("")}<button type="submit" hidden></button>`;
}

function readPersonal(): Record<string, string> {
  const values: Record<string, string> = {};
  for (const input of ui.personal.querySelectorAll<HTMLInputElement>("input[name]")) values[input.name] = input.value.trim();
  try {
    localStorage.setItem(personalKey(), JSON.stringify(values));
  } catch {
    /* ignore */
  }
  return values;
}

function fail(message: string): void {
  ui.error.textContent = message;
  ui.error.hidden = false;
  app.dataset.screen = "error";
}

function loadSave(): SaveData | null {
  try {
    const raw = localStorage.getItem(saveKey);
    return raw ? (JSON.parse(raw) as SaveData) : null;
  } catch {
    return null;
  }
}

function persist(): void {
  try {
    const said: Record<string, string> = {};
    session.log().forEach((step, i) => {
      if (step.said !== undefined) said[String(i)] = step.said;
    });
    localStorage.setItem(saveKey, JSON.stringify({ choices: session.choices(), typed, seen, edges, slots: { ...session.slots }, said } satisfies SaveData));
  } catch {
    /* ignore */
  }
}

function begin(saved: SaveData | null): void {
  audio.unlock();
  stage.orbit = false;
  hideStill();
  const slots = saved?.slots ?? readPersonal();
  session = new Session(index, slots);
  seen = [];
  edges = [];
  typed = {};
  codexSeen = new Set(session.codex().map((e) => e.id));
  codexFresh = new Set();
  if (saved) {
    try {
      saved.choices.forEach((entry, i) => {
        const choice = entry.slice(entry.indexOf(":") + 1);
        session.choose(choice, saved.said?.[String(i)]);
      });
      seen = saved.seen ?? [];
      edges = saved.edges ?? [];
      typed = saved.typed ?? {};
      codexSeen = new Set(session.codex().map((e) => e.id));
    } catch {
      session = new Session(index, slots);
    }
  }
  ui.title.hidden = true;
  app.dataset.screen = "play";
  void run(saved && saved.choices.length > 0 ? "fade" : "fade", { recap: Boolean(saved && saved.choices.length > 0) });
}

// ---------------------------------------------------------------------------
// Scene setup
// ---------------------------------------------------------------------------

function showLocation(id: string): void {
  const loc = locations.get(id);
  const set = sets.get(id);
  if (!loc || !set) return;
  currentLocation = id;
  stage.setLocation(id, set);
  // Without a theme the UI accent follows the key light, kept readable on ink.
  if (!game.meta.ui) {
    let accent = set.light.color;
    if (luminance(accent) < 0.55) accent = mix(accent, "#ece6da", 0.45);
    if (luminance(accent) > 0.92) accent = mix(accent, "#f0b35a", 0.5);
    app.style.setProperty("--accent", accent);
  }
  app.style.setProperty("--scene", set.fog.color);
  ui.place.textContent = loc.name;
}

/** What `#still` shows now; a shot's clip replaces its still when there is one. */
let stillSrc: string | undefined;

/** A shot's clip may carry its own ambient sound (steps, wind): quietly, under voice and music. */
const CLIP_VOLUME = 0.35;
/** Lip-synced clips stay silent: the line's voice file is what speaks. */
let stillSilent = false;

function clipSound(): void {
  ui.stillVideo.muted = stillSilent || !settings.sound;
  ui.stillVideo.volume = CLIP_VOLUME;
}

function showStill(url: string, video?: string, { silent = false } = {}): void {
  // Reduced motion: keep the still, skip the clip.
  const clip = video && !reducedMotion ? video : undefined;
  stillSrc = clip ?? url;
  ui.still.classList.toggle("is-video", !!clip);
  // A clip plays once and then holds its last frame (no loop, no drift: moving a video layer shimmers).
  if (clip) {
    stillSilent = silent;
    clipSound();
    ui.stillVideo.poster = url;
    if (ui.stillVideo.getAttribute("src") !== clip) ui.stillVideo.src = clip;
    ui.stillVideo.currentTime = 0;
    void ui.stillVideo.play().catch(() => {
      // Sound refused before any tap: play muted rather than not at all.
      if (ui.stillVideo.muted) return;
      ui.stillVideo.muted = true;
      void ui.stillVideo.play().catch(() => {
        /* autoplay refused: the poster still shows */
      });
    });
  } else {
    ui.stillVideo.pause();
  }
  ui.stillImg.src = url;
  ui.still.style.setProperty("--kb-x", `${30 + Math.random() * 40}%`);
  ui.still.style.setProperty("--kb-y", `${30 + Math.random() * 40}%`);
  ui.still.classList.remove("is-on");
  void ui.still.offsetWidth;
  ui.still.classList.add("is-on");
  setTimeout(() => {
    if (ui.still.classList.contains("is-on")) stage.paused = true;
  }, 1200);
}

function hideStill(): void {
  ui.still.classList.remove("is-on");
  ui.stillVideo.pause();
  stillSrc = undefined;
  stage.paused = false;
}

/** Decides cast and framing per beat from the node's visual plan, or by itself when there is none. */
class Director {
  private shots: Shot[];
  private shot: Shot | undefined;
  private planned: boolean;
  private speakers: string[];
  private lastFraming: Framing = "wide";
  private motion: Motion;
  /** A lip-synced clip is (or was last) on screen in the current shot. */
  private lipShown = false;
  /** Shots shown so far in this node. */
  private used = new Set<string>();

  constructor(private node: GameNode) {
    this.shots = node.visual?.shots ?? [];
    this.shot = this.shots[0];
    this.planned = this.shots.some((s) => (s.characters?.length ?? 0) > 0);
    const visible = session.view().beats;
    this.speakers = [...new Set(visible.flatMap((b) => (b.type === "line" ? [b.speaker] : [])))].filter((id) => {
      const c = characters.get(id);
      return c && !isVoiceOnly(c);
    });
    const tension = node.type === "scene" ? node.tension : 2;
    this.motion = tension >= 4 ? "full" : "subtle";
  }

  private cast(): string[] {
    const ids = this.planned ? (this.shot?.characters ?? []) : this.speakers;
    return ids.filter((id) => characters.has(id));
  }

  /** The shot for an examined spot whose beats name none (see spotShot). */
  shotFor(id: string, label: string): string | undefined {
    return spotShot(this.shots, this.shot?.id, this.used, id, label);
  }

  apply(beat: Beat | null, beatIndex: number, instant: boolean): void {
    let cut = false;
    if (beat?.shot) {
      const next = this.shots.find((s) => s.id === beat.shot);
      if (next && next !== this.shot) {
        this.shot = next;
        cut = true;
      }
    }
    if (this.shot) this.used.add(this.shot.id);
    const cast = this.cast();
    stage.setCast(cast.map((id) => ({ id, look: resolveLook(characters.get(id)!) })));
    const imageUrl = this.shot?.asset && game.assets?.[this.shot.asset]?.kind === "image" ? assetUrl(this.shot.asset) : undefined;
    const videoUrl = this.shot?.video && game.assets?.[this.shot.video]?.kind === "video" ? assetUrl(this.shot.video) : undefined;
    // A line spoken in its own lip-synced clip: shown only in the shot it was made from, with the voice on.
    const lip = beat?.type === "line" ? beat.lipsync : undefined;
    const lipUrl =
      lip && lip.shot === this.shot?.id && beat?.voice && settings.sound && settings.voice !== "off" && game.assets?.[lip.video]?.kind === "video"
        ? assetUrl(lip.video)
        : undefined;
    if (imageUrl && lipUrl && !reducedMotion) {
      showStill(imageUrl, lipUrl, { silent: true });
      this.lipShown = true;
    } else if (imageUrl) {
      const wanted = videoUrl && !reducedMotion ? videoUrl : imageUrl;
      // After a lip-synced line the shot holds that clip's last frame until the next cut.
      const holdLip = this.lipShown && !cut && ui.still.classList.contains("is-on");
      if (!holdLip && (stillSrc !== wanted || !ui.still.classList.contains("is-on"))) {
        showStill(imageUrl, videoUrl);
        this.lipShown = false;
      }
    } else hideStill();

    const speaker = beat?.type === "line" ? beat.speaker : undefined;
    let framing: Framing;
    if (this.shot?.framing) framing = this.shot.framing;
    else if (beatIndex === 0 && !speaker) framing = "wide";
    else if (speaker && cast.includes(speaker)) framing = this.lastFraming === "close" ? "medium" : "close";
    else if (cast.length === 0) framing = this.lastFraming === "wide" ? "medium" : "wide";
    else framing = this.lastFraming === "close" ? "medium" : this.lastFraming;
    if (!this.shot?.framing && speaker && cast.includes(speaker) && framing === "medium" && cast.length === 1) framing = "close";
    this.lastFraming = framing;
    app.dataset.align = this.shot?.captionAlign ?? "orta";
    stage.setShot({ framing, motion: this.shot?.motion ?? this.motion, focus: speaker ?? cast[0] }, instant);
    stage.setSpeaker(speaker ?? null);
  }
}

let director: Director | null = null;

function setupNode(node: GameNode): void {
  const loc = node.location ?? (currentLocation || game.world.locations[0]!.id);
  showLocation(loc);
  const tension = node.type === "scene" ? node.tension : 2;
  app.style.setProperty("--tension", String(tension));
  ui.time.textContent = node.type === "scene" ? [node.time, `Perde ${["I", "II", "III"][node.act - 1]}`].filter(Boolean).join(" · ") : "Son";
  director = new Director(node);
  director.apply(null, 0, true);

  // Sound for the node.
  const location = locations.get(loc);
  const set = sets.get(loc);
  if (location && set) {
    const ambienceAsset = node.audio?.ambience;
    audio.setAmbience(ambienceAsset ? `a:${ambienceAsset}` : `loc:${loc}`, deriveSoundscape(location, set), ambienceAsset && assetUrl(ambienceAsset) ? ambienceAsset : undefined);
  }
  const music = node.audio?.music;
  const ending = node.type === "ending" ? node.ending : undefined;
  const kind = music?.kind ?? deriveMusicKind(music?.mood, tension, ending);
  audio.setMusic(kind, music?.intensity ?? tension, music?.asset && assetUrl(music.asset) ? music.asset : undefined);

  // Map bookkeeping.
  const path = session.nodePath();
  if (!seen.includes(node.id)) seen.push(node.id);
  const prev = path[path.length - 2];
  if (prev && prev !== node.id) {
    const e = `${prev}>${node.id}`;
    if (!edges.includes(e)) edges.push(e);
  }
  // Codex: newly unlocked entries get a dot.
  for (const entry of session.codex()) {
    if (!codexSeen.has(entry.id)) {
      codexSeen.add(entry.id);
      codexFresh.add(entry.id);
    }
  }
  ui.codexDot.hidden = codexFresh.size === 0;
  updateTools();
  persist();
}

function updateTools(): void {
  const rewind = $<HTMLButtonElement>('[data-tool="rewind"]');
  rewind.disabled = !session?.canRewind;
}

// ---------------------------------------------------------------------------
// Transitions and effects
// ---------------------------------------------------------------------------

function veil(opacity: number, ms: number, white = false): Promise<void> {
  ui.veil.classList.toggle("is-white", white);
  ui.veil.style.transitionDuration = `${ms}ms`;
  ui.veil.style.opacity = String(opacity);
  return wait(ms);
}

async function transition(kind: Transition | "fade", swap: () => void): Promise<void> {
  app.classList.remove("is-flashback");
  switch (kind) {
    case "cut":
      swap();
      break;
    case "fade":
      await veil(1, 450);
      swap();
      await wait(120);
      void veil(0, 800);
      break;
    case "dissolve": {
      try {
        ui.snap.src = stage.capture();
        ui.snap.classList.remove("is-fading");
        ui.snap.classList.add("is-on");
      } catch {
        /* capture can fail on some GPUs: fall back to a cut */
      }
      swap();
      await wait(60);
      ui.snap.classList.add("is-fading");
      ui.snap.classList.remove("is-on");
      await wait(500);
      break;
    }
    case "flashback":
      await veil(reducedMotion ? 0.5 : 0.9, 260, true);
      swap();
      app.classList.add("is-flashback");
      void veil(0, 1100, true);
      await wait(300);
      break;
    case "shock":
      swap();
      ui.veil.classList.add("is-white");
      ui.veil.style.transitionDuration = "0ms";
      ui.veil.style.opacity = reducedMotion ? "0.5" : "1";
      void ui.veil.offsetWidth;
      stage.shake(1.8);
      audio.sfx("impact");
      if (!reducedMotion) flashClass("fx-shock", 500);
      void veil(0, 520, true);
      await wait(200);
      break;
  }
}

function flashClass(cls: string, ms: number): void {
  app.classList.remove(cls);
  void app.offsetWidth;
  app.classList.add(cls);
  setTimeout(() => app.classList.remove(cls), ms);
}

function beatFx(fx: Beat["fx"]): void {
  switch (fx) {
    case "shake":
      stage.shake(1);
      if (!reducedMotion) flashClass("fx-shake", 450);
      break;
    case "flash":
      ui.veil.classList.add("is-white");
      ui.veil.style.transitionDuration = "0ms";
      ui.veil.style.opacity = reducedMotion ? "0.35" : "0.9";
      void ui.veil.offsetWidth;
      void veil(0, 380, true);
      break;
    case "pulse":
      stage.pulse();
      flashClass("fx-pulse", 900);
      break;
    case "glitch":
      if (!reducedMotion) flashClass("fx-glitch", 600);
      break;
    case undefined:
      break;
  }
}

let toastTimer = 0;
function toast(text: string): void {
  ui.toast.textContent = text;
  ui.toast.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ui.toast.classList.remove("is-on"), 4200);
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

const SPEED: Record<TextSpeed, number> = { slow: 26, normal: 48, fast: 110, instant: Infinity };
/** Reading time scales with the text speed the player chose. */
const HOLD: Record<TextSpeed, number> = { slow: 1.35, normal: 1, fast: 0.75, instant: 0.75 };
const phone = matchMedia("(max-width: 640px)");
let typing: { finish(): void } | null = null;

function clearInteraction(): void {
  ui.opts.hidden = true;
  ui.opts.innerHTML = "";
  ui.opts.classList.remove("has-pick");
  ui.free.hidden = true;
  ui.ask.hidden = true;
  ui.timer.hidden = true;
  app.classList.remove("is-asking", "has-ask");
}

function setDots(page: number, pages: number): void {
  ui.dots.innerHTML = pages > 1 ? Array.from({ length: pages }, (_, i) => `<span class="${i === page ? "on" : ""}"></span>`).join("") : "";
}

/**
 * One beat as subtitles: cut into pages that fit two lines (three on a phone),
 * each revealed the theme's way, then held for reading (and, on the last page,
 * for the voice) or waited on for a tap.
 */
async function showBeat(g: number, beat: Beat, outcome: boolean, voice: Promise<void>): Promise<void> {
  const dialogue = beat.type === "line";
  ui.speaker.hidden = !dialogue;
  if (dialogue) {
    const who = characters.get(beat.speaker);
    ui.speakerName.textContent = who?.name ?? beat.speaker;
    const remote = who && isVoiceOnly(who) ? "telefonda" : "";
    ui.speakerMood.textContent = [beat.emotion, remote].filter(Boolean).join(" · ");
  }
  ui.line.className = `line${dialogue ? " is-dialogue" : ""}${outcome ? " is-outcome" : ""}`;
  ui.live.textContent = dialogue ? `${characters.get(beat.speaker)?.name ?? beat.speaker}: ${beat.text}` : beat.text;
  const measure = lineMeasure(ui.line, phone.matches ? 3 : 2);
  const pages = paginate(beat.text, measure.fits);
  measure.done();
  const mode = (app.dataset.reveal ?? "harf") as RevealMode;
  for (let p = 0; p < pages.length; p++) {
    guard(g);
    setDots(p, pages.length);
    const shown = reveal(ui.line, pages[p]!, mode, reducedMotion ? Infinity : SPEED[settings.speed]);
    typing = shown;
    await shown.done;
    typing = null;
    guard(g);
    if (mode === "harf") addCaret();
    await hold(g, pages[p]!, p === pages.length - 1 ? voice : undefined);
  }
  setDots(0, 0);
}

function addCaret(): void {
  const caret = document.createElement("span");
  caret.className = "caret";
  caret.setAttribute("aria-hidden", "true");
  caret.textContent = "▍";
  ui.line.append(caret);
}

/** Resolves on the next tap / click / space. */
function waitAdvance(g: number): Promise<void> {
  guard(g);
  app.classList.add("is-waiting");
  return new Promise<void>((resolve, reject) => {
    const w = {
      resolve: () => {
        waiters.delete(w);
        app.classList.remove("is-waiting");
        resolve();
      },
      reject: (e: Error) => {
        app.classList.remove("is-waiting");
        reject(e);
      },
    };
    waiters.add(w);
    advanceWaiter = w;
  });
}
let advanceWaiter: { resolve(): void } | null = null;

function advance(): void {
  if (typing) {
    typing.finish();
    return;
  }
  const w = advanceWaiter;
  advanceWaiter = null;
  w?.resolve();
}

// ---------------------------------------------------------------------------
// Auto advance: a page moves on by itself once read; a tap moves it sooner.
// ---------------------------------------------------------------------------

interface Holding {
  waiter: { resolve(): void } | null;
  text: string;
  voice?: Promise<void>;
  token: number;
}
let holding: Holding | null = null;
let holdTokens = 0;

function hold(g: number, text: string, voice?: Promise<void>): Promise<void> {
  const tap = waitAdvance(g);
  const h: Holding = { waiter: advanceWaiter, text, voice, token: 0 };
  holding = h;
  if (settings.auto) armHold(h);
  return tap.finally(() => {
    if (holding === h) holding = null;
    ui.hold.classList.remove("run");
  });
}

function armHold(h: Holding): void {
  const token = ++holdTokens;
  h.token = token;
  const ms = holdMs(h.text, HOLD[settings.speed]);
  ui.hold.style.setProperty("--hold", `${ms}ms`);
  ui.hold.classList.remove("run");
  void ui.hold.offsetWidth;
  ui.hold.classList.add("run");
  let timeUp = false;
  let voiceDone = !h.voice;
  const go = () => {
    if (holding !== h || h.token !== token || !settings.auto || !timeUp || !voiceDone) return;
    // A panel open or the tab hidden: wait, the player is not reading.
    if (!ui.sheet.hidden || document.hidden) {
      setTimeout(go, 400);
      return;
    }
    if (advanceWaiter === h.waiter) advance();
  };
  setTimeout(() => {
    timeUp = true;
    go();
  }, ms);
  void h.voice?.then(() => {
    voiceDone = true;
    go();
  });
}

function syncAuto(): void {
  app.dataset.auto = settings.auto ? "1" : "0";
  ui.autoTool.setAttribute("aria-pressed", String(settings.auto));
  ui.autoTool.title = settings.auto ? "Otomatik ilerleme açık (A)" : "Otomatik ilerleme kapalı (A)";
}

function setAuto(on: boolean): void {
  settings.auto = on;
  saveSettings();
  syncAuto();
  if (!holding) return;
  holding.token = -1;
  ui.hold.classList.remove("run");
  if (on) armHold(holding);
}

interface IndexedBeat {
  beat: Beat;
  index: number;
}

async function playBeats(g: number, node: GameNode, beats: IndexedBeat[], opts: { outcome?: boolean } = {}): Promise<void> {
  const sfx = opts.outcome ? [] : (node.audio?.sfx ?? []);
  if (beats.length === 0) {
    for (const s of sfx) audio.sfx(s.kind ?? deriveSfxKind(s.description), s.asset && assetUrl(s.asset) ? s.asset : undefined);
  }
  for (let k = 0; k < beats.length; k++) {
    guard(g);
    const { beat, index: i } = beats[k]!;
    director?.apply(beat, opts.outcome ? 1 + k : k, false);
    for (const s of sfx) {
      if ((s.atBeat ?? 0) === i || (k === beats.length - 1 && (s.atBeat ?? 0) > i && !beats.some((b) => b.index === s.atBeat))) {
        audio.sfx(s.kind ?? deriveSfxKind(s.description), s.asset && assetUrl(s.asset) ? s.asset : undefined);
      }
    }
    beatFx(beat.fx);
    const speaker = beat.type === "line" ? beat.speaker : null;
    const voice = speaker ? (voices.get(speaker) ?? NARRATOR) : NARRATOR;
    const spoken = audio.speak(beat.text, speaker, voice, beat.voice && assetUrl(beat.voice) ? beat.voice : undefined);
    await showBeat(g, beat, Boolean(opts.outcome), spoken);
    audio.stopVoice();
  }
  stage.setSpeaker(null);
}

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

async function run(kind: Transition | "fade", opts: { recap?: boolean } = {}): Promise<void> {
  cancelAll();
  const g = generation;
  try {
    await playNode(g, kind, opts);
  } catch (error) {
    if (!(error instanceof Cancelled)) {
      console.error(error);
      fail(`Oynatıcı hatası: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

async function playNode(g: number, kind: Transition | "fade", opts: { recap?: boolean } = {}): Promise<void> {
  const v = session.view();
  const node = v.node;
  clearInteraction();
  ui.speaker.hidden = true;
  await transition(kind, () => setupNode(node));
  guard(g);

  if (opts.recap && v.beats.length > 0) {
    // Back after a rewind or a checkpoint: show where we are, skip the reading.
    const last = v.beats[v.beats.length - 1]!;
    director?.apply(last, v.beats.length - 1, true);
    ui.speaker.hidden = last.type !== "line";
    if (last.type === "line") ui.speakerName.textContent = characters.get(last.speaker)?.name ?? last.speaker;
    ui.line.className = `line${last.type === "line" ? " is-dialogue" : ""}`;
    ui.line.textContent = last.text;
    stage.setSpeaker(null);
  } else {
    ui.line.textContent = "";
    await playBeats(g, node, v.beats.map((beat, k) => ({ beat, index: v.beatIndexes[k]! })));
  }
  guard(g);

  if (v.mode === "ending") return ending(g, v);
  await interact(g, v);
}

async function interact(g: number, v: View): Promise<void> {
  guard(g);
  const pick = await ask(g, v);
  guard(g);
  const node = v.node;
  let result: StepResult;
  try {
    result = session.choose(pick.id, pick.said);
  } catch (error) {
    // Should not happen: the engine only offered legal choices.
    console.error(error);
    return interact(g, session.view());
  }
  if (pick.typed) typed[`${session.choices().length - 1}|${node.id}|${pick.id}`] = pick.typed;
  updateTools();
  persist();
  clearInteraction();

  let outcome = result.outcome;
  // An examined spot whose beats switch to no shot: pick one for it, so the picture changes
  // with every spot instead of the scene looking stuck (see Director.shotFor).
  if (outcome.length > 0 && !outcome.some((b) => b.shot) && director && pick.id !== EXIT_ID) {
    const i = "interaction" in node ? node.interaction : undefined;
    const spot = i?.type === "explore" ? i.spots.find((s) => s.id === pick.id) : undefined;
    const shot = spot ? director.shotFor(spot.id, spot.label) : undefined;
    if (shot) outcome = [{ ...outcome[0]!, shot }, ...outcome.slice(1)];
  }
  if (outcome.length > 0) await playBeats(g, node, outcome.map((beat, index) => ({ beat, index })), { outcome: true });
  guard(g);
  if (result.remember) toast(result.remember);

  if (result.to === result.from && result.transition === undefined) {
    // Examined a spot: stay, offer what is left.
    return interact(g, session.view());
  }
  await playNode(g, result.transition ?? "cut");
}

// ---------------------------------------------------------------------------
// Interactions
// ---------------------------------------------------------------------------

interface Pick {
  id: string;
  typed?: string;
  /** The typed text, only when the interpreter accepted it: it may be quoted back later. */
  said?: string;
}

let timerRaf = 0;
function clearTimer(): void {
  cancelAnimationFrame(timerRaf);
  timerRaf = 0;
  ui.timer.hidden = true;
  ui.timer.classList.remove("is-late");
}

function ask(g: number, v: View): Promise<Pick> {
  return new Promise<Pick>((resolve, reject) => {
    const w = { reject };
    waiters.add(w);
    let settled = false;
    const done = (p: Pick) => {
      if (settled) return;
      settled = true;
      waiters.delete(w);
      clearTimer();
      resolve(p);
    };

    showAsk(v.prompt);

    if (v.mode === "freeText") {
      ui.freeHead.innerHTML = freeHeadHtml(themeBox());
      ui.free.hidden = false;
      ui.freeInput.value = "";
      ui.freeInput.placeholder = v.freeText?.placeholder ?? "Kendi cümlenle yaz…";
      ui.freeInput.disabled = false;
      ui.free.classList.remove("is-busy");
      setTimeout(() => ui.freeInput.focus({ preventScroll: true }), 50);
      ui.free.onsubmit = async (e) => {
        e.preventDefault();
        const text = ui.freeInput.value.trim();
        if (!text || ui.free.classList.contains("is-busy")) return;
        ui.free.classList.add("is-busy");
        ui.freeInput.disabled = true;
        const { intent, accepted } = await interpret(v, text);
        if (g !== generation) return;
        done({ id: intent, typed: text, said: accepted ? text : undefined });
      };
      return;
    }

    const listed = v.choices.filter((c) => !c.hidden);
    renderBoxes(
      listed.map((c) => ({
        id: c.id,
        text: c.text,
        exit: c.kind === "exit",
        spot: c.kind === "spot",
        locked: c.locked,
        hint: c.locked ? c.lockedHint : undefined,
      })),
    );
    choiceHandler = (id: string) => {
      const btn = ui.opts.querySelector<HTMLButtonElement>(`[data-choice="${CSS.escape(id)}"]`);
      if (!btn || btn.disabled) return;
      clearTimer();
      btn.classList.add("is-picked", "is-active");
      ui.opts.classList.add("has-pick");
      audio.sfx("click");
      choiceHandler = null;
      // Let the other boxes fall away before the outcome starts.
      setTimeout(() => done({ id }), reducedMotion ? 0 : 420);
    };

    if (v.timer) {
      const { seconds, onTimeout } = v.timer;
      ui.timer.hidden = false;
      let left = seconds * 1000;
      let last = performance.now();
      let warned = false;
      const tick = (now: number) => {
        const dt = now - last;
        last = now;
        if (ui.sheet.hidden && !document.hidden) left -= dt;
        const t = Math.max(0, left / (seconds * 1000));
        ui.timerFill.style.transform = `scaleX(${t})`;
        if (left < 3500 && !warned) {
          warned = true;
          ui.timer.classList.add("is-late");
          audio.sfx("heartbeat");
        }
        if (left <= 0) {
          choiceHandler = null;
          done({ id: onTimeout });
          return;
        }
        timerRaf = requestAnimationFrame(tick);
      };
      timerRaf = requestAnimationFrame(tick);
    }
  });
}

let choiceHandler: ((id: string) => void) | null = null;

/** The game's box recipe, or the plain box following the scene's accent. */
function themeBox() {
  return game.meta.ui?.box ?? { ...PLAIN_BOX, accent: "var(--accent)" };
}

/** The question takes the subtitle's place; without one the last line stays as the question. */
function showAsk(prompt: string | undefined): void {
  app.classList.add("is-asking");
  app.classList.toggle("has-ask", Boolean(prompt));
  ui.ask.hidden = !prompt;
  ui.ask.textContent = prompt ?? "";
}

function renderBoxes(items: BoxItem[]): void {
  ui.opts.innerHTML = boxesHtml(items, themeBox());
  const n = items.length;
  ui.opts.style.setProperty("--n", String(n <= 3 ? n : n === 4 ? 2 : 3));
  ui.opts.classList.remove("has-pick");
  ui.opts.hidden = false;
  for (const b of ui.opts.querySelectorAll<HTMLButtonElement>(".box")) {
    const on = () => {
      if (b.disabled || ui.opts.classList.contains("has-pick")) return;
      for (const x of ui.opts.querySelectorAll(".box")) x.classList.toggle("is-active", x === b);
    };
    b.addEventListener("pointerenter", on);
    b.addEventListener("focus", on);
  }
}

/**
 * Free text is matched in the browser against the examples and rejects written at build time;
 * no agent runs during play. `accepted` (the text may be quoted back) only for a clear match of
 * a text fit to show again; a refused text goes to the node's fallback and is never quoted.
 */
async function interpret(v: View, text: string): Promise<{ intent: string; accepted: boolean }> {
  const node = v.node;
  if (node.type !== "scene" || node.interaction.type !== "freeText") return { intent: v.freeText!.fallback, accepted: false };
  const inter = node.interaction;
  const intents = inter.intents.map((i) => ({ id: i.id, description: i.description, examples: i.examples ?? [], keywords: i.keywords ?? [] }));
  const local = interpretLocal(text, intents, inter.rejects ?? []);
  return local.intent ? { intent: local.intent, accepted: local.accepted } : { intent: inter.fallback, accepted: false };
}

// ---------------------------------------------------------------------------
// Endings
// ---------------------------------------------------------------------------

async function ending(g: number, v: View): Promise<void> {
  if (v.ending?.kind === "mid") {
    const back = v.ending.returnTo ? index.nodes.get(v.ending.returnTo) : undefined;
    showAsk("Bu bir son değil");
    renderBoxes([{ id: "back", text: back ? `Geri dön: ${back.title}` : "Geri dön", exit: true }]);
    await new Promise<void>((resolve, reject) => {
      const w = { reject };
      waiters.add(w);
      choiceHandler = () => {
        choiceHandler = null;
        waiters.delete(w);
        resolve();
      };
    });
    guard(g);
    if (session.returnToCheckpoint()) {
      updateTools();
      await playNode(g, "flashback", { recap: true });
    }
    return;
  }

  // Main ending: the last line waits for a tap, then the final card.
  await waitAdvanceIfNeeded(g);
  showFinal();
}

async function waitAdvanceIfNeeded(g: number): Promise<void> {
  if (session.view().beats.length === 0) await wait(1200);
  guard(g);
}

function choiceLabel(nodeId: string, choiceId: string, position: number): string {
  const node = index.nodes.get(nodeId);
  if (!node || node.type !== "scene") return choiceId;
  const i = node.interaction;
  switch (i.type) {
    case "choice":
      return session.fill(i.options.find((o) => o.id === choiceId)?.text ?? choiceId);
    case "freeText": {
      const t = typed[`${position}|${nodeId}|${choiceId}`];
      return t ?? i.intents.find((o) => o.id === choiceId)?.description ?? choiceId;
    }
    case "explore":
      return session.fill(choiceId === "exit" ? i.exit.text : `İncele: ${i.spots.find((s) => s.id === choiceId)?.label ?? choiceId}`);
    case "continue":
      return session.fill(i.text ?? "Devam");
  }
}

/**
 * What the summarizer reads. Free text appears only as the interpreter accepted
 * it (else as the intent's description), so a refused text never reaches the
 * summary or the share card.
 */
function summaryRequest(): SummaryRequest {
  const node = session.view().node;
  const title = (id: string) => index.nodes.get(id)?.title ?? id;
  const log = session.log();
  const path: SummaryStep[] = log.map((step, position) => {
    const at = index.nodes.get(step.node);
    const free = at?.type === "scene" && at.interaction.type === "freeText" ? at.interaction : undefined;
    const choice = free ? (step.said ?? free.intents.find((i) => i.id === step.choice)?.description ?? step.choice) : choiceLabel(step.node, step.choice, position);
    return { node: step.node, title: title(step.node), choice };
  });
  path.push({ node: node.id, title: node.title, choice: null });
  return {
    title: game.meta.title,
    path,
    ending: { id: node.id, title: node.title },
    variables: game.state.variables.map((v) => ({ id: v.id, label: v.label, value: session.state.vars[v.id] ?? v.initial, min: v.min, max: v.max })),
    said: log.flatMap((step) => (step.said !== undefined ? [{ node: step.node, title: title(step.node), text: step.said }] : [])),
    personal: (game.personal?.slots ?? []).map((slot) => ({ id: slot.id, label: slot.label, value: session.slots[slot.id] ?? slot.default })),
  };
}

function showFinal(): void {
  const v = session.view();
  const node = v.node;
  const epilogues = session.epilogues();
  const req = summaryRequest();
  const beats = v.beats
    .map((b) => `<p class="${b.type === "line" ? "is-dialogue" : ""}">${esc(b.text)}</p>`)
    .join("");
  const route = req.path
    .filter((p) => p.choice)
    .map((p) => `<li><div>${esc(p.title)}<br><span>${esc(p.choice!)}</span></div></li>`)
    .join("");
  ui.finalInner.innerHTML = `
    <p class="eyebrow">Son · ${esc(game.meta.title)}</p>
    <h2 id="final-title">${esc(node.title)}</h2>
    <div class="final-beats">${beats}</div>
    ${
      epilogues.length > 0
        ? `<h3>Sonrası</h3><ul class="epilogues">${epilogues
            .map((e) => `<li><b>${esc(e.title)}</b>${esc(e.text)}</li>`)
            .join("")}</ul>`
        : ""
    }
    <h3>Senin hikâyen</h3>
    <div class="profile is-loading" aria-live="polite"><p class="profile-title">Profilin çıkarılıyor…</p><ul class="profile-lines"></ul></div>
    <p class="summary is-loading">Özet yazılıyor…</p>
    <h3>İzlediğin yol</h3>
    <ol class="route">${route}</ol>
    <div class="final-actions">
      <button type="button" class="cta" data-act="again">Baştan oyna</button>
      <button type="button" class="cta cta-quiet" data-act="card" disabled>Kartı indir</button>
      <button type="button" class="cta cta-quiet" data-act="undo">Son kararı geri al</button>
    </div>`;
  ui.final.hidden = false;
  app.dataset.screen = "final";
  requestAnimationFrame(() => ui.final.classList.add("is-on"));
  stage.orbit = true;
  audio.setMusic(deriveMusicKind(node.audio?.music?.mood, 1, "main"), 1);
  $('[data-act="again"]', ui.finalInner).addEventListener("click", () => {
    closeFinal();
    try {
      localStorage.removeItem(saveKey);
    } catch {
      /* ignore */
    }
    session = new Session(index, session.slots);
    seen = [];
    edges = [];
    typed = {};
    void run("fade");
  });
  $('[data-act="undo"]', ui.finalInner).addEventListener("click", () => {
    closeFinal();
    rewind();
  });
  ($("h2", ui.finalInner) as HTMLElement).setAttribute("tabindex", "-1");
  ($("h2", ui.finalInner) as HTMLElement).focus({ preventScroll: true });

  const summaryEl = $(".summary", ui.finalInner);
  const profileEl = $(".profile", ui.finalInner);
  const cardBtn = $<HTMLButtonElement>('[data-act="card"]', ui.finalInner);
  // Grab the stage now, before the final card's own frames move on.
  let backdrop: string | undefined;
  try {
    backdrop = stage.capture();
  } catch {
    /* no backdrop on the card */
  }
  void summarize(req).then((summary) => {
    summaryEl.textContent = summary.text;
    summaryEl.classList.remove("is-loading");
    $(".profile-title", profileEl).textContent = summary.profil.baslik;
    $(".profile-lines", profileEl).innerHTML = summary.profil.cizgiler.map((line) => `<li>${esc(line)}</li>`).join("");
    profileEl.classList.remove("is-loading");
    cardBtn.disabled = false;
    cardBtn.onclick = async () => {
      cardBtn.disabled = true;
      try {
        const canvas = await drawCard({
          gameTitle: game.meta.title,
          endingTitle: node.title,
          profile: summary.profil,
          summary: summary.text,
          personal: req.personal?.map((p) => ({ label: p.label, value: p.value })) ?? [],
          accent: getComputedStyle(app).getPropertyValue("--accent").trim() || "#f0b35a",
          backdrop,
        });
        await saveCard(canvas, `${game.meta.id}-${node.id}.png`, game.meta.title);
      } catch (error) {
        console.error(error);
        toast("Kart kaydedilemedi");
      } finally {
        cardBtn.disabled = false;
      }
    };
  });
}

function closeFinal(): void {
  app.dataset.screen = "play";
  ui.final.classList.remove("is-on");
  ui.final.hidden = true;
  stage.orbit = false;
}

/** Summary and profile from the build-time kit (`game.summary`), or plain templates without one. */
async function summarize(req: SummaryRequest): Promise<Summary> {
  if (game.summary) return kitSummary(req, game.summary, (text) => session.fill(text));
  return { text: fallbackSummary(req), profil: fallbackProfile(req) };
}

// ---------------------------------------------------------------------------
// Tools: rewind, sheet
// ---------------------------------------------------------------------------

function rewind(): void {
  if (!session?.canRewind) return;
  closeSheet();
  if (!ui.final.hidden) closeFinal();
  session.rewind(1);
  updateTools();
  persist();
  toast("Bir adım geri sarıldı");
  void run("fade", { recap: true });
}

let sheetTab: "codex" | "memory" | "map" | "settings" = "codex";
function openSheet(tab: typeof sheetTab): void {
  sheetTab = tab;
  ui.sheet.hidden = false;
  renderSheet();
  requestAnimationFrame(() => ui.sheet.classList.add("is-on"));
  if (tab === "codex") {
    codexFresh.clear();
    ui.codexDot.hidden = true;
  }
  $<HTMLButtonElement>(`.sheet-tabs [data-tab="${tab}"]`).focus({ preventScroll: true });
}

function closeSheet(): void {
  if (ui.sheet.hidden) return;
  ui.sheet.classList.remove("is-on");
  setTimeout(() => (ui.sheet.hidden = true), reducedMotion ? 0 : 300);
}

function renderSheet(): void {
  for (const b of ui.sheet.querySelectorAll<HTMLButtonElement>(".sheet-tabs button")) {
    b.setAttribute("aria-selected", String(b.dataset.tab === sheetTab));
  }
  if (sheetTab === "codex") {
    ui.sheetBody.innerHTML = renderCodex(game, session.codex(), codexFresh, session.state.vars, session.state.flags);
  } else if (sheetTab === "memory") {
    ui.sheetBody.innerHTML = renderMemories(session.remembered().map((m) => ({ scene: index.nodes.get(m.node)?.title ?? m.node, text: m.text })));
  } else if (sheetTab === "map") {
    const width = Math.min(720, ui.sheetBody.clientWidth - 32 || 340);
    ui.sheetBody.innerHTML = renderMap({ game, depth: mapDepth, seen, edges, path: session.nodePath(), current: session.state.node }, width);
  } else {
    ui.sheetBody.innerHTML = renderSettings(settings);
  }
}

function applySetting(name: string, value: string): void {
  if (name === "sound") settings.sound = value === "on";
  else if (name === "music") settings.music = Number(value);
  else if (name === "voice") settings.voice = value as PlayerSettings["voice"];
  else if (name === "speed") settings.speed = value as TextSpeed;
  else if (name === "auto") setAuto(value === "on");
  audio.settings = { sound: settings.sound, music: settings.music, voice: settings.voice };
  audio.applySettings();
  clipSound();
  saveSettings();
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

function bindInput(): void {
  app.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const choice = target.closest<HTMLButtonElement>("[data-choice]");
    if (choice) {
      choiceHandler?.(choice.dataset.choice!);
      return;
    }
    const tool = target.closest<HTMLButtonElement>("[data-tool]");
    if (tool) {
      const t = tool.dataset.tool!;
      if (t === "auto") setAuto(!settings.auto);
      else if (t === "rewind") rewind();
      else if (!ui.sheet.hidden && sheetTab === t) closeSheet();
      else openSheet(t as typeof sheetTab);
      return;
    }
    if (target.closest("#sheet")) {
      const tab = target.closest<HTMLButtonElement>("[data-tab]");
      if (tab) {
        sheetTab = tab.dataset.tab as typeof sheetTab;
        renderSheet();
        return;
      }
      const set = target.closest<HTMLButtonElement>("button[data-set]");
      if (set) {
        applySetting(set.dataset.set!, set.dataset.value!);
        renderSheet();
        return;
      }
      if (target.closest(".sheet-close") || target === ui.sheet) closeSheet();
      return;
    }
    if (target.closest("button, input, form, #title, #final, a")) return;
    if (app.dataset.screen === "play") advance();
  });
  ui.sheet.addEventListener("input", (e) => {
    const input = e.target as HTMLInputElement;
    if (input.dataset.set) applySetting(input.dataset.set, input.value);
  });

  addEventListener("keydown", (e) => {
    if (app.dataset.screen !== "play") return;
    const inField = (e.target as HTMLElement).closest("input, textarea");
    if (e.key === "Escape") {
      closeSheet();
      return;
    }
    if (inField) return;
    if (!ui.sheet.hidden) return;
    if (e.key === " " || e.key === "Enter") {
      if ((e.target as HTMLElement).closest("button")) return;
      e.preventDefault();
      advance();
    } else if (/^[1-9]$/.test(e.key) && !ui.opts.hidden) {
      const buttons = [...ui.opts.querySelectorAll<HTMLButtonElement>("[data-choice]")].filter((b) => !b.classList.contains("is-exit"));
      const btn = buttons[Number(e.key) - 1];
      if (btn) choiceHandler?.(btn.dataset.choice!);
    } else if (e.key === "z" || e.key === "Z" || e.key === "Backspace") {
      rewind();
    } else if (e.key === "a" || e.key === "A") {
      setAuto(!settings.auto);
    } else if (e.key === "k" || e.key === "K") {
      openSheet("codex");
    } else if (e.key === "h" || e.key === "H") {
      openSheet("map");
    }
  });
}

void boot();
