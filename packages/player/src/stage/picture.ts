/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

/** One picture on screen: a shot's still, or the clip made from it (the still is its first frame). */
export interface PictureRequest {
  image: string;
  video?: string;
  /** A lip-synced clip: always silent (the voice file speaks) and started together with the voice. */
  lip?: boolean;
  /** Shown before in this scene: hold the clip's last frame instead of playing it again. */
  hold?: boolean;
}

interface Layer {
  key: string;
  el: HTMLDivElement;
  img: HTMLImageElement;
  video?: HTMLVideoElement;
  lip: boolean;
  /** False when the image could not be loaded. */
  image: Promise<boolean>;
  /** Resolves once the clip can play (or never will). */
  clip: Promise<void>;
  /** Share of the clip's volume while it fades in or out. */
  level: number;
}

/** A shot's clip may carry its own ambient sound (steps, wind): quietly, under voice and music. */
const CLIP_VOLUME = 0.35;
/** Waiting longer than this for a picture would hold the story up: the words go on, the picture follows. */
const PATIENCE_MS = 1500;
/** Layers kept ready: the ones on screen, the shots coming up and the ones just left. */
const KEEP = 9;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const keyOf = (r: PictureRequest) => `${r.image}|${r.video ?? ""}`;

/**
 * The game's pictures, one above the other. A new one is loaded and decoded before it is shown,
 * then faded in over the picture on screen, so a change never passes through black, through a
 * half-loaded clip or through the drawn stage underneath.
 */
export class Picture {
  private layers = new Map<string, Layer>();
  private top: Layer | undefined;
  private token = 0;
  private covered = false;
  private soundOn = true;

  constructor(
    private root: HTMLElement,
    private opts: { reducedMotion: boolean; onCover(covered: boolean): void },
  ) {}

  /** A picture is (or is about to be) on screen. */
  get on(): boolean {
    return !!this.top;
  }

  /** This very still or clip is on screen. */
  shows(request: PictureRequest): boolean {
    return this.top?.key === keyOf(this.plain(request));
  }

  /** The clip on screen speaks a line. */
  get speaking(): boolean {
    return !!this.top?.lip;
  }

  set sound(on: boolean) {
    this.soundOn = on;
    for (const layer of this.layers.values()) this.level(layer, layer.level);
  }

  /** Loads pictures that are likely next, so that their turn comes without a wait. */
  preload(requests: readonly PictureRequest[]): void {
    for (const r of requests) this.layer(this.plain(r));
    this.evict();
  }

  /**
   * Fades to a picture over `fade` ms. Resolves when it is up (or when waiting for it would hold
   * the story up; it then still comes in as soon as it has loaded).
   */
  async show(request: PictureRequest, fade: number): Promise<void> {
    const r = this.plain(request);
    const token = ++this.token;
    const layer = this.layer(r);
    const swap = (async () => {
      if (!(await layer.image)) return;
      if (r.lip) await Promise.race([layer.clip, pause(PATIENCE_MS)]);
      if (token !== this.token) return;
      this.mount(layer, r, this.opts.reducedMotion ? 0 : fade);
    })();
    await Promise.race([swap, pause(r.lip ? PATIENCE_MS * 2 : PATIENCE_MS)]);
  }

  /** Back to the drawn stage. */
  hide(fade: number): void {
    this.token++;
    if (!this.top) return;
    this.top = undefined;
    this.cover(false);
    this.root.style.setProperty("--pic-fade", `${fade}ms`);
    this.root.classList.remove("is-on");
    const token = this.token;
    setTimeout(() => {
      if (token === this.token || !this.top) this.clear();
    }, fade + 60);
  }

  /** The picture on screen as a data URL, for the final card. */
  capture(): string | undefined {
    const layer = this.top;
    if (!layer) return undefined;
    const live = layer.video && layer.el.classList.contains("is-live") ? layer.video : undefined;
    const width = live ? live.videoWidth : layer.img.naturalWidth;
    const height = live ? live.videoHeight : layer.img.naturalHeight;
    if (!width || !height) return undefined;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(live ?? layer.img, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.85);
  }

  /** Reduced motion: keep the still, skip the clip. */
  private plain(r: PictureRequest): PictureRequest {
    return r.video && this.opts.reducedMotion ? { image: r.image } : r;
  }

  private layer(r: PictureRequest): Layer {
    const key = keyOf(r);
    const known = this.layers.get(key);
    if (known) {
      // Most recently wanted last: eviction takes from the front.
      this.layers.delete(key);
      this.layers.set(key, known);
      return known;
    }
    const el = document.createElement("div");
    el.className = r.video ? "pic is-clip" : "pic";
    const img = document.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.src = r.image;
    el.append(img);
    const image = img.decode().then(
      () => true,
      () => img.complete && img.naturalWidth > 0,
    );
    const layer: Layer = { key, el, img, lip: !!r.lip, image, clip: Promise.resolve(), level: 1 };
    if (r.video) {
      const video = document.createElement("video");
      video.playsInline = true;
      video.muted = true;
      video.preload = "auto";
      layer.clip = new Promise<void>((resolve) => {
        video.addEventListener("canplay", () => resolve(), { once: true });
        video.addEventListener("error", () => resolve(), { once: true });
      });
      video.src = r.video;
      el.append(video);
      layer.video = video;
    }
    el.style.setProperty("--kb-x", `${30 + Math.random() * 40}%`);
    el.style.setProperty("--kb-y", `${30 + Math.random() * 40}%`);
    this.layers.set(key, layer);
    return layer;
  }

  private mount(layer: Layer, r: PictureRequest, fade: number): void {
    const before = this.top;
    this.top = layer;
    const fresh = !this.root.classList.contains("is-on");
    this.root.style.setProperty("--pic-fade", `${fade}ms`);
    if (before && before !== layer && layer.el.parentNode === this.root && !fresh && fade > 0) {
      // Back to the picture still lying under the last one: uncover it.
      layer.el.style.opacity = "1";
      before.el.style.transition = `opacity ${fade}ms ease-in-out`;
      before.el.style.opacity = "0";
    } else if (before !== layer) {
      const { el } = layer;
      // The first picture comes in with the whole frame; later ones fade in over the last one.
      el.style.transition = "none";
      el.style.opacity = fresh || fade === 0 ? "1" : "0";
      this.root.append(el);
      void el.offsetWidth;
      if (!fresh && fade > 0) {
        el.style.transition = `opacity ${fade}ms ease-in-out`;
        el.style.opacity = "1";
      }
    }
    if (fade === 0) {
      this.root.style.setProperty("--pic-fade", "0ms");
      void this.root.offsetWidth;
    }
    this.root.classList.add("is-on");
    this.play(layer, r, fade);
    if (before && before !== layer) this.ramp(before, 0, fade);
    const done = () => {
      // Whatever lies under this picture is out of sight now; a newer one above it stays.
      if (this.top === layer) for (const el of [...this.root.children]) if (el !== layer.el) this.drop(el);
      if (this.top) this.cover(true);
      this.evict();
    };
    if (fade === 0) done();
    else setTimeout(done, fade + 60);
  }

  private play(layer: Layer, r: PictureRequest, fade: number): void {
    const { video, el } = layer;
    if (!video) return;
    const live = () => el.classList.add("is-live");
    if (r.hold) {
      const end = () => {
        if (!video.ended && Number.isFinite(video.duration)) video.currentTime = Math.max(0, video.duration - 0.05);
        live();
      };
      if (video.readyState >= 1) end();
      else video.addEventListener("loadedmetadata", end, { once: true });
      return;
    }
    // The still stays until the clip's first frame is really drawn; they are the same picture.
    el.classList.remove("is-live");
    if (video.currentTime > 0) video.currentTime = 0;
    if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(live);
    else (video as HTMLVideoElement).addEventListener("playing", live, { once: true });
    this.level(layer, 0);
    this.ramp(layer, 1, Math.max(fade, 200));
    void video.play().catch(() => {
      // Sound refused before any tap: play muted rather than not at all.
      if (video.muted) return;
      video.muted = true;
      void video.play().catch(() => {
        /* autoplay refused: the still stays */
      });
    });
  }

  private level(layer: Layer, level: number): void {
    layer.level = level;
    if (!layer.video) return;
    layer.video.muted = layer.lip || !this.soundOn;
    layer.video.volume = CLIP_VOLUME * level;
  }

  private ramp(layer: Layer, to: number, ms: number): void {
    if (!layer.video) return;
    const from = layer.level;
    const start = performance.now();
    const step = () => {
      // Shown again (or left again) meanwhile: the newer ramp decides.
      if ((to === 0) === (this.top === layer)) return;
      const t = ms > 0 ? Math.min(1, (performance.now() - start) / ms) : 1;
      this.level(layer, from + (to - from) * t);
      if (t < 1) setTimeout(step, 40);
    };
    step();
  }

  private cover(covered: boolean): void {
    if (covered === this.covered) return;
    this.covered = covered;
    this.opts.onCover(covered);
  }

  private drop(el: Element): void {
    el.querySelector("video")?.pause();
    el.remove();
  }

  private clear(): void {
    for (const el of [...this.root.children]) this.drop(el);
  }

  private evict(): void {
    for (const [key, layer] of this.layers) {
      if (this.layers.size <= KEEP) return;
      if (layer.el.isConnected) continue;
      this.layers.delete(key);
      if (layer.video) {
        layer.video.removeAttribute("src");
        layer.video.load();
      }
    }
  }
}
