/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { buildIndex, EXIT_ID, Session } from "@oyun/engine";
import type { GameIndex, StepResult, View } from "@oyun/engine";
import type { Beat, Character, Game, GameNode, Location, Shot, StageSet, Transition } from "@oyun/schema";
import { shotForBeat } from "@oyun/schema/shots";
import { gotoTargets } from "@oyun/schema/walk";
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
import { Picture, type PictureRequest } from "./stage/picture";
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
  snap: $<HTMLImageElement>("#snap"),
  veil: $("#veil"),
  slate: $(".slate"),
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
let picture: Picture;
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
  // The drawn stage rests while a picture covers it.
  picture = new Picture(ui.still, { reducedMotion, onCover: (covered) => (stage.paused = covered) });
  picture.sound = settings.sound;

  // Title card over the cover location (or the cover image).
  const startNode = game.nodes.find((n) => n.id === game.start);
  const coverLoc = game.meta.coverLocation ?? startNode?.location ?? game.world.locations[0]!.id;
  showLocation(coverLoc);
  stage.setCast([]);
  stage.setShot({ framing: "wide", motion: "subtle" }, true);
  stage.orbit = true;
  const coverUrl = assetUrl(game.meta.cover);
  if (coverUrl) void picture.show({ image: coverUrl }, 1100);
  if (startNode) preloadEntry([startNode]);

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

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/** Between two shots of one scene: soft enough not to snap, quick enough for a conversation. */
const SHOT_FADE = 480;
/** Into a line's lip-synced clip, which starts from the picture of the same shot. */
const LIP_FADE = 260;

/** A shot's still and clip, when they were produced. */
function shotPicture(shot: Shot | undefined): PictureRequest | undefined {
  const image = shot?.asset && game.assets?.[shot.asset]?.kind === "image" ? assetUrl(shot.asset) : undefined;
  if (!image) return undefined;
  const video = shot?.video && game.assets?.[shot.video]?.kind === "video" ? assetUrl(shot.video) : undefined;
  return { image, video };
}

/** The clip of a line's speaker saying it, when it was produced and the voice will be heard. */
function lipPicture(shot: Shot | undefined, beat: Beat | null | undefined): PictureRequest | undefined {
  const still = shotPicture(shot);
  if (!still || reducedMotion || beat?.type !== "line" || !beat.lipsync || beat.lipsync.shot !== shot?.id) return undefined;
  if (!beat.voice || !settings.sound || settings.voice === "off") return undefined;
  const video = game.assets?.[beat.lipsync.video]?.kind === "video" ? assetUrl(beat.lipsync.video) : undefined;
  return video ? { image: still.image, video, lip: true } : undefined;
}

/**
 * The picture for a node whose own shots have none: another scene's picture of the same place,
 * wide before close. In a game with pictures the drawn stage would look like an empty scene.
 */
function placePicture(location: string | undefined): PictureRequest | undefined {
  const shots = game.nodes.flatMap((n) => (location && n.location === location ? (n.visual?.shots ?? []) : [])).filter((s) => shotPicture(s));
  const best = shots.find((s) => s.framing === "wide") ?? shots[0];
  return best ? { image: shotPicture(best)!.image } : undefined;
}

/** Loads the opening picture of the scenes that may come next. */
function preloadEntry(nodes: readonly GameNode[]): void {
  picture.preload(
    nodes.slice(0, 4).flatMap((n) => {
      const shots = n.visual?.shots ?? [];
      const id = n.beats[0] ? shotForBeat(shots, n.beats[0], shots[0]?.id) : shots[0]?.id;
      return shotPicture(shots.find((s) => s.id === id)) ?? [];
    }),
  );
}

function nextNodes(node: GameNode): GameNode[] {
  if (node.type !== "scene") return [];
  const i = node.interaction;
  const exits =
    i.type === "choice" ? i.options.map((o) => o.next)
    : i.type === "freeText" ? i.intents.map((o) => o.next)
    : i.type === "explore" ? [i.exit.next]
    : [i.next];
  return [...new Set(exits.flatMap(gotoTargets))].flatMap((id) => index.nodes.get(id) ?? []);
}

/** Decides cast and framing per beat from the node's visual plan, or by itself when there is none. */
class Director {
  private shots: Shot[];
  private shot: Shot | undefined;
  private planned: boolean;
  private speakers: string[];
  private lastFraming: Framing = "wide";
  private motion: Motion;
  /** Shots shown so far in this node. */
  private used = new Set<string>();
  /** Shots whose clip has played: coming back to one holds its last frame, it does not start over. */
  private played = new Set<string>();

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

  /** Loads the pictures of the beats coming up, their lip-synced clips and voices included. */
  ahead(beats: readonly Beat[]): void {
    let current = this.shot?.id;
    const wanted: PictureRequest[] = [];
    for (const beat of beats.slice(0, 4)) {
      current = shotForBeat(this.shots, beat, current);
      const shot = this.shots.find((s) => s.id === current);
      const request = lipPicture(shot, beat) ?? shotPicture(shot);
      if (request) wanted.push(request);
      if (beat.voice && assetUrl(beat.voice)) audio.prepare(beat.voice);
    }
    picture.preload(wanted);
  }

  /** The scene's first picture: the opening beat's shot, so it does not change as the scene begins. */
  enter(beat: Beat | null, fade: number): Promise<void> {
    return this.apply(beat, 0, { instant: true, fade, enter: true });
  }

  /** Resolves when the beat's picture is up, so that words never run ahead of it. */
  apply(beat: Beat | null, beatIndex: number, { instant = false, fade = SHOT_FADE, enter = false } = {}): Promise<void> {
    const before = this.shot?.id;
    if (beat) this.shot = this.shots.find((s) => s.id === shotForBeat(this.shots, beat, before)) ?? this.shot;
    if (this.shot) this.used.add(this.shot.id);
    const cast = this.cast();
    stage.setCast(cast.map((id) => ({ id, look: resolveLook(characters.get(id)!) })));
    const ready = this.present(beat, this.shot?.id !== before, fade, enter);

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
    return ready;
  }

  private present(beat: Beat | null, moved: boolean, fade: number, enter: boolean): Promise<void> {
    const lip = lipPicture(this.shot, beat);
    if (lip) {
      // As the scene opens the line has not begun yet: its shot's still waits for it.
      if (enter) return picture.show({ image: lip.image }, fade);
      return picture.show(lip, moved ? fade : LIP_FADE);
    }
    const own = shotPicture(this.shot);
    if (own) {
      const id = this.shot!.id;
      // After a lip-synced line the shot holds that clip's last frame until the next shot.
      if (!enter && !moved && (picture.speaking || this.played.has(id) || picture.shows(own))) return Promise.resolve();
      const speaks = beat?.type === "line" && this.shot!.characters?.includes(beat.speaker);
      const hold = this.played.has(id) && !speaks;
      this.played.add(id);
      return picture.show({ ...own, hold }, fade);
    }
    // No picture of its own: the one on screen stays, a new scene opens on one of its place.
    if (!enter && picture.on) return Promise.resolve();
    const other = shotPicture(this.shots.find((s) => shotPicture(s))) ?? placePicture(this.node.location);
    if (other) return picture.show(other, fade);
    picture.hide(fade);
    return Promise.resolve();
  }
}

let director: Director | null = null;

/** Place and hour of the scene on screen: a change between scenes asks for a longer transition. */
let shown = "";

/** Puts a scene on screen, opening on `beat`'s shot. Resolves when its picture is up. */
function setupNode(node: GameNode, beat: Beat | null, fade: number): Promise<void> {
  const loc = node.location ?? (currentLocation || game.world.locations[0]!.id);
  if (sceneKey(node) !== shown) {
    shown = sceneKey(node);
    ui.slate.classList.remove("is-new");
    void ui.slate.offsetWidth;
    ui.slate.classList.add("is-new");
  }
  showLocation(loc);
  const tension = node.type === "scene" ? node.tension : 2;
  app.style.setProperty("--tension", String(tension));
  ui.time.textContent = node.type === "scene" ? [node.time, `Perde ${["I", "II", "III"][node.act - 1]}`].filter(Boolean).join(" · ") : "Son";
  director = new Director(node);
  const ready = director.enter(beat, fade);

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
  return ready;
}

function sceneKey(node: GameNode): string {
  return `${node.location ?? currentLocation}|${node.type === "scene" ? (node.time ?? "") : ""}`;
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

/** Between two scenes in one place, in one place at another hour (or elsewhere), and a planned dissolve. */
const SCENE_FADE = { same: 600, moved: 1000, dissolve: 1300 };

/** Crossfades to the next scene: pictures fade over each other, the drawn stage fades out of a copy of itself. */
async function crossfade(ms: number, swap: (fade: number) => Promise<void>): Promise<void> {
  let copied = false;
  if (!picture.on) {
    try {
      ui.snap.src = stage.capture();
      ui.snap.style.setProperty("--pic-fade", `${ms}ms`);
      ui.snap.classList.remove("is-fading");
      ui.snap.classList.add("is-on");
      copied = true;
    } catch {
      /* capture can fail on some GPUs: fall back to a cut */
    }
  }
  await swap(ms);
  if (copied) {
    await wait(60);
    ui.snap.classList.add("is-fading");
    ui.snap.classList.remove("is-on");
  }
  await wait(ms * 0.6);
}

/**
 * From one scene to the next. `swap` puts the next scene on screen, its picture fading in over
 * the given time, and resolves when that picture is up. A plain "cut" (the default between
 * scenes) is a short crossfade: scenes follow each other instead of snapping. Only "shock" is hard.
 */
async function transition(kind: Transition | "fade", moved: boolean, swap: (fade: number) => Promise<void>): Promise<void> {
  ui.line.classList.add("is-leaving");
  app.classList.remove("is-flashback");
  switch (kind) {
    case "cut":
      await crossfade(moved ? SCENE_FADE.moved : SCENE_FADE.same, swap);
      break;
    case "fade":
      await veil(1, 450);
      await swap(0);
      await wait(120);
      void veil(0, 800);
      break;
    case "dissolve":
      await crossfade(SCENE_FADE.dissolve, swap);
      break;
    case "flashback":
      await veil(reducedMotion ? 0.5 : 0.9, 260, true);
      await swap(0);
      app.classList.add("is-flashback");
      void veil(0, 1100, true);
      await wait(300);
      break;
    case "shock":
      await swap(0);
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
    if (beat.voice && assetUrl(beat.voice)) audio.prepare(beat.voice);
    const pictured = director?.apply(beat, opts.outcome ? 1 + k : k);
    director?.ahead(beats.slice(k + 1).map((b) => b.beat));
    await pictured;
    guard(g);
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
  // Back after a rewind or a checkpoint the scene opens on its last beat, otherwise on its first.
  const opening = (opts.recap ? v.beats[v.beats.length - 1] : v.beats[0]) ?? null;
  await transition(kind, shown !== "" && sceneKey(node) !== shown, (fade) => setupNode(node, opening, fade));
  guard(g);
  ui.line.classList.remove("is-leaving");

  if (opts.recap && v.beats.length > 0) {
    // Back after a rewind or a checkpoint: show where we are, skip the reading.
    const last = v.beats[v.beats.length - 1]!;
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
  preloadEntry(nextNodes(node));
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
    backdrop = picture.capture() ?? stage.capture();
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
  picture.sound = settings.sound;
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
