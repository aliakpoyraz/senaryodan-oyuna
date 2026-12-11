import * as THREE from "three";
import type { Look, Shot, StageSet } from "@oyun/schema";
import { hashStr } from "../logic/hash";
import { buildSet, type SetBuild } from "./env";
import { Figure } from "./figure";

export type Framing = NonNullable<Shot["framing"]>;
export type Motion = NonNullable<Shot["motion"]>;

export interface CastMember {
  id: string;
  look: Look;
}

export interface ShotSpec {
  framing: Framing;
  motion: Motion;
  /** Character the close framings centre on. */
  focus?: string;
}

/**
 * The real-time stage: one renderer, one camera, a cache of built sets and
 * figures. Cheap enough for phones: capped pixel ratio, no shadow maps, no
 * post-processing (grain and vignette are CSS).
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 900);
  private sets = new Map<string, SetBuild>();
  private current: SetBuild | null = null;
  private currentId = "";
  private figures = new Map<string, Figure>();
  private cast: Figure[] = [];
  private shot: ShotSpec = { framing: "wide", motion: "subtle" };
  private desired = { pos: new THREE.Vector3(0, 2.4, 9), look: new THREE.Vector3(0, 1.2, -2), fov: 48 };
  private cam = { pos: new THREE.Vector3(0, 2.4, 9), look: new THREE.Vector3(0, 1.2, -2), fov: 48 };
  private glide = 2.2;
  private shakeLeft = 0;
  private shakeAmp = 0;
  private punch = 0;
  private last = performance.now();
  private insets = { top: 0, bottom: 0 };
  private offsetY = 0;
  private elapsed = 0;
  private frameTimes: number[] = [];
  private pixelRatio: number;
  private visible = true;
  paused = false;
  /** Slow orbit for the title screen. */
  orbit = false;
  readonly quality: number;

  constructor(
    private canvas: HTMLCanvasElement,
    private reducedMotion: boolean,
  ) {
    const coarse = matchMedia("(pointer: coarse)").matches;
    this.quality = coarse || Math.min(innerWidth, innerHeight) < 600 ? 0.55 : 1;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality > 0.7, powerPreference: "high-performance" });
    this.pixelRatio = Math.min(devicePixelRatio || 1, this.quality > 0.7 ? 2 : 1.6);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.resize();
    addEventListener("resize", () => this.resize());
    document.addEventListener("visibilitychange", () => (this.visible = !document.hidden));
    this.renderer.setAnimationLoop(() => this.frame());
  }

  resize(): void {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, 0, this.offsetY, w, h);
    if (this.current) this.aim();
  }

  /**
   * Heights of the letterbox bars covering the canvas: the picture is shifted
   * so the framing centres in the visible strip between them.
   */
  setInsets(top: number, bottom: number): void {
    this.insets = { top, bottom };
  }

  private applyOffset(dt: number): void {
    const target = (this.insets.bottom - this.insets.top) / 2;
    const next = dt > 0 ? this.offsetY + (target - this.offsetY) * (1 - Math.exp(-dt * 4)) : target;
    if (Math.abs(next - this.offsetY) < 0.25 && this.camera.view) return;
    this.offsetY = next;
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    this.camera.setViewOffset(w, h, 0, this.offsetY, w, h);
  }

  get set(): StageSet | null {
    return this.current?.set ?? null;
  }

  setLocation(id: string, set: StageSet): void {
    if (id === this.currentId && this.current) return;
    let build = this.sets.get(id);
    if (!build) {
      build = buildSet(set, hashStr(id), this.quality);
      this.sets.set(id, build);
    }
    if (this.current) this.scene.remove(this.current.group);
    this.current = build;
    this.currentId = id;
    this.scene.add(build.group);
    this.scene.fog = build.fog;
    this.scene.background = new THREE.Color(set.fog.color);
    this.renderer.toneMappingExposure = set.kind === "indoor" ? 1.0 : 1.08;
  }

  setCast(members: CastMember[]): void {
    for (const f of this.cast) this.scene.remove(f.root);
    this.cast = members.map((m) => {
      let f = this.figures.get(m.id);
      if (!f) {
        f = new Figure(m.id, m.look, hashStr(m.id));
        this.figures.set(m.id, f);
      }
      return f;
    });
    const n = this.cast.length;
    const spacing = n > 3 ? 0.85 : 1.05;
    this.cast.forEach((f, i) => {
      const x = (i - (n - 1) / 2) * spacing;
      f.root.position.set(x, 0, -Math.abs(x) * 0.35);
      // Pairs turn towards each other; larger groups open up to the camera.
      f.facing = n === 2 ? (i === 0 ? 0.55 : -0.55) : n === 1 ? 0.25 : -x * 0.25;
      f.root.rotation.y = f.facing;
      this.scene.add(f.root);
    });
    this.aim();
  }

  setSpeaker(id: string | null): void {
    for (const f of this.cast) f.speaking = f.id === id;
  }

  setShot(spec: ShotSpec, instant = false): void {
    this.shot = { ...spec, motion: this.reducedMotion ? "static" : spec.motion };
    this.aim();
    if (instant) {
      this.cam.pos.copy(this.desired.pos);
      this.cam.look.copy(this.desired.look);
      this.cam.fov = this.desired.fov;
    }
  }

  private aim(): void {
    const { framing, focus } = this.shot;
    const cast = this.cast;
    const center = new THREE.Vector3();
    for (const f of cast) center.add(f.root.position);
    if (cast.length) center.divideScalar(cast.length);
    const indoor = this.current?.indoor ?? false;
    const focusFig = cast.find((f) => f.id === focus) ?? cast[0];
    const d = this.desired;

    if (cast.length === 0 && framing !== "wide" && framing !== "detail") {
      d.pos.set(0.4, 1.7, indoor ? 4.5 : 5.5);
      d.look.set(0, 1.5, -6);
      d.fov = 46;
      return;
    }
    switch (framing) {
      case "wide":
        d.pos.set(center.x + 0.8, indoor ? 2.2 : 2.6, indoor ? 7.2 : 9.5);
        d.look.set(center.x, 1.2, -2);
        d.fov = indoor ? 52 : 46;
        break;
      case "medium":
        d.pos.set(center.x + 0.7, 1.62, cast.length > 2 ? 5 : 4.1);
        d.look.set(center.x, 1.22, 0);
        d.fov = 40;
        break;
      case "close": {
        const p = focusFig!.root.position;
        const side = p.x >= center.x ? 1 : -1;
        d.pos.set(p.x - side * 0.45, focusFig!.eyeY + 0.03, p.z + 1.6);
        d.look.set(p.x, focusFig!.eyeY - 0.06, p.z);
        d.fov = 30;
        break;
      }
      case "detail": {
        const target = this.current?.detail;
        if (target) {
          d.pos.set(target.x * 0.6 + 0.6, 1.25, target.z + 2.6);
          d.look.copy(target);
        } else {
          d.pos.set(center.x + 0.9, 1.05, 1.7);
          d.look.set(center.x + 0.2, 0.95, 0);
        }
        d.fov = 30;
        break;
      }
      case "pov":
        d.pos.set(center.x, 1.6, 2.4);
        d.look.set(center.x, focusFig ? focusFig.eyeY - 0.05 : 1.5, 0);
        d.fov = 54;
        break;
    }
    this.fitAspect();
  }

  /** Portrait screens see a narrow slice: step back so the framing still holds. */
  private fitAspect(): void {
    const aspect = this.camera.aspect;
    if (aspect >= 1.2) return;
    const k = Math.min(2.1, 1 + (1.2 - aspect) * 1.25);
    const d = this.desired;
    const back = d.pos.clone().sub(d.look);
    d.pos.copy(d.look).add(back.multiplyScalar(k));
    if (this.current?.indoor) d.pos.z = Math.min(d.pos.z, 10);
  }

  shake(amount = 1): void {
    if (this.reducedMotion) return;
    this.shakeLeft = 0.55;
    this.shakeAmp = 0.07 * amount;
  }

  /** A short zoom punch for the "pulse" effect. */
  pulse(): void {
    this.punch = this.reducedMotion ? 0 : 1;
  }

  /** The current frame as an image, for cross-dissolves. */
  capture(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/jpeg", 0.82);
  }

  private frame(): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (!this.visible || this.paused || !this.current) return;
    this.elapsed += dt;
    const t = this.elapsed;
    this.adapt(dt);
    this.applyOffset(dt);

    const k = 1 - Math.exp(-dt * this.glide);
    this.cam.pos.lerp(this.desired.pos, k);
    this.cam.look.lerp(this.desired.look, k);
    this.cam.fov += (this.desired.fov - this.cam.fov) * k;

    const pos = this.camera.position.copy(this.cam.pos);
    const look = this.cam.look.clone();
    const motion = this.shot.motion;
    if (this.orbit && !this.reducedMotion) {
      const a = t * 0.035;
      const r = Math.hypot(this.cam.pos.x - look.x, this.cam.pos.z - look.z);
      pos.x = look.x + Math.sin(a) * r * 0.35;
      pos.z = look.z + Math.cos(a * 0.7) * r;
    } else if (motion !== "static") {
      const amp = motion === "full" ? 1 : 0.4;
      pos.x += Math.sin(t * 0.13) * 0.35 * amp;
      pos.y += Math.sin(t * 0.17) * 0.06 * amp;
      pos.z += Math.sin(t * 0.09) * 0.25 * amp;
      if (motion === "full") {
        pos.x += Math.sin(t * 1.9) * 0.012 + Math.sin(t * 3.1) * 0.006;
        pos.y += Math.sin(t * 2.3) * 0.01;
        look.x += Math.sin(t * 1.3) * 0.02;
      }
    }
    if (this.shakeLeft > 0) {
      this.shakeLeft -= dt;
      const s = this.shakeAmp * Math.max(0, this.shakeLeft / 0.55);
      pos.x += (Math.random() - 0.5) * s;
      pos.y += (Math.random() - 0.5) * s;
    }
    this.camera.lookAt(look);
    if (this.current.rocking && !this.reducedMotion) this.camera.rotation.z += Math.sin(t * 0.55) * 0.012;
    let fov = this.cam.fov;
    if (this.punch > 0) {
      fov -= Math.sin(this.punch * Math.PI) * 3;
      this.punch = Math.max(0, this.punch - dt * 1.6);
    }
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    const calm = this.reducedMotion;
    for (const f of this.cast) f.update(t, calm);
    this.current.update(t, dt, this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  /** Drop the pixel ratio when frames run long (older phones). */
  private adapt(dt: number): void {
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 90) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    if (avg > 1 / 38 && this.pixelRatio > 1) {
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.25);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.resize();
    }
  }
}
