import * as THREE from "three";
import type { PropKind, StageSet } from "@oyun/schema";
import { mix, rng } from "../logic/hash";
import { box, cone, cyl, dodeca, ico, merge, part, sphere } from "./geo";

/**
 * Every PropKind built from primitives. Local origin is the ground centre,
 * the front faces +z (towards the camera). `glow` parts are unlit (windows,
 * bulbs, flames, screens).
 */

export interface PropStyle {
  color?: string;
  night: boolean;
  indoor: boolean;
  /** Bulb / flame tint, taken from the set's key light. */
  lamp: string;
  seed: number;
}

interface Built {
  body: THREE.BufferGeometry[];
  glow: THREE.BufferGeometry[];
}

const WOOD = "#6b4a32";
const DARK_WOOD = "#3e2a1d";
const STONE = "#8a857d";
const METAL = "#33363b";

function windowGlow(s: PropStyle): string {
  return s.night ? "#ffd08a" : "#9fb4c6";
}

export function buildProp(kind: PropKind, s: PropStyle): Built {
  const b: THREE.BufferGeometry[] = [];
  const g: THREE.BufferGeometry[] = [];
  const r = rng(s.seed);
  const c = (fallback: string) => s.color ?? fallback;

  switch (kind) {
    case "tree": {
      const leaf = c("#3f6b3a");
      b.push(part(cyl(0.12, 0.18, 1.6, 6), WOOD, { at: [0, 0.8, 0] }));
      b.push(part(ico(1.15), leaf, { at: [0, 2.35, 0] }));
      b.push(part(ico(0.75), mix(leaf, "#c8d78a", 0.18), { at: [0.45, 2.95, 0.2] }));
      b.push(part(ico(0.6), mix(leaf, "#000000", 0.2), { at: [-0.5, 2.0, -0.3] }));
      break;
    }
    case "pine": {
      const leaf = c("#2f4f3a");
      b.push(part(cyl(0.1, 0.15, 1, 6), WOOD, { at: [0, 0.5, 0] }));
      b.push(part(cone(1.25, 1.7), leaf, { at: [0, 1.6, 0] }));
      b.push(part(cone(0.95, 1.45), mix(leaf, "#9fbf8a", 0.1), { at: [0, 2.45, 0] }));
      b.push(part(cone(0.62, 1.2), mix(leaf, "#9fbf8a", 0.2), { at: [0, 3.2, 0] }));
      break;
    }
    case "bush":
      b.push(part(ico(0.62), c("#46703f"), { at: [0, 0.38, 0], scale: [1.2, 0.75, 1] }));
      b.push(part(ico(0.4), mix(c("#46703f"), "#c8d78a", 0.15), { at: [0.45, 0.3, 0.1] }));
      break;
    case "rock":
      b.push(part(dodeca(0.7), c("#7b7771"), { at: [0, 0.3, 0], scale: [1.3, 0.75, 1], rot: [0.3, r() * 3, 0.2] }));
      break;
    case "mountain": {
      const rockC = c(s.night ? "#2a2f3a" : "#5b6170");
      b.push(part(cone(16, 18, 6), rockC, { at: [0, 9, 0] }));
      b.push(part(cone(9, 12, 5), mix(rockC, "#000000", 0.15), { at: [9, 6, 3] }));
      b.push(part(cone(4.6, 5.2, 6), mix(rockC, "#eef2f5", s.night ? 0.35 : 0.75), { at: [0, 15.5, 0] }));
      break;
    }
    case "cliff": {
      const rockC = c("#5f5a54");
      b.push(part(box(7, 11, 5), rockC, { at: [0, 5.5, 0], rot: [0, 0.2, 0] }));
      b.push(part(dodeca(3.2), mix(rockC, "#000000", 0.15), { at: [1, 10.5, 0.5] }));
      b.push(part(dodeca(2.4), mix(rockC, "#ffffff", 0.08), { at: [-2.6, 3, 2] }));
      break;
    }
    case "house": {
      const wall = c("#b9a58a");
      b.push(part(box(4, 2.8, 4), wall, { at: [0, 1.4, 0] }));
      b.push(part(cone(3.3, 1.8, 4), "#7a3b2c", { at: [0, 3.7, 0], rot: [0, Math.PI / 4, 0] }));
      b.push(part(box(0.8, 1.6, 0.1), DARK_WOOD, { at: [-0.8, 0.8, 2.01] }));
      g.push(part(box(0.75, 0.65, 0.06), windowGlow(s), { at: [0.9, 1.6, 2.02] }));
      break;
    }
    case "building": {
      const wall = c(s.night ? "#22262e" : "#5d6470");
      const floors = 8;
      b.push(part(box(4, floors * 1.15 + 0.6, 4), wall, { at: [0, (floors * 1.15 + 0.6) / 2, 0] }));
      b.push(part(box(4.2, 0.3, 4.2), mix(wall, "#000000", 0.3), { at: [0, floors * 1.15 + 0.7, 0] }));
      for (let f = 0; f < floors; f++) {
        for (const x of [-1.2, 0, 1.2]) {
          if (r() < (s.night ? 0.45 : 0.1)) continue;
          g.push(part(box(0.55, 0.5, 0.05), r() < 0.25 ? "#ffe9c4" : windowGlow(s), { at: [x, 1 + f * 1.15, 2.02] }));
        }
      }
      break;
    }
    case "tower": {
      const wall = c("#8f877a");
      b.push(part(cyl(1.2, 1.55, 14, 9), wall, { at: [0, 7, 0] }));
      b.push(part(cyl(1.6, 1.6, 0.4, 9), mix(wall, "#000000", 0.2), { at: [0, 12.6, 0] }));
      b.push(part(cone(1.6, 3.2, 9), "#4a4848", { at: [0, 16.4, 0] }));
      g.push(part(box(0.4, 0.7, 0.06), windowGlow(s), { at: [0, 11.5, 1.31] }));
      g.push(part(box(0.4, 0.7, 0.06), windowGlow(s), { at: [0, 7.5, 1.4] }));
      break;
    }
    case "ruin": {
      const st = c(STONE);
      b.push(part(box(1.5, 3.2, 0.5), st, { at: [-0.9, 1.6, 0] }));
      b.push(part(box(1.3, 1.7, 0.5), mix(st, "#000000", 0.1), { at: [0.5, 0.85, 0] }));
      b.push(part(cyl(0.3, 0.3, 2.5, 7), mix(st, "#ffffff", 0.1), { at: [1.4, 0.3, 1.3], rot: [0, 0.4, Math.PI / 2] }));
      b.push(part(dodeca(0.35), st, { at: [-0.2, 0.2, 0.9] }));
      break;
    }
    case "wall":
      b.push(part(box(4, 2.5, 0.3), c("#7d776e"), { at: [0, 1.25, 0] }));
      b.push(part(box(4.1, 0.15, 0.4), mix(c("#7d776e"), "#000000", 0.25), { at: [0, 2.55, 0] }));
      break;
    case "fence": {
      const col = c("#cfcac0");
      for (const x of [-1.5, -0.5, 0.5, 1.5]) b.push(part(box(0.07, 1.1, 0.07), col, { at: [x, 0.55, 0] }));
      b.push(part(box(3.15, 0.07, 0.08), col, { at: [0, 1.05, 0] }));
      b.push(part(box(3.15, 0.04, 0.05), mix(col, "#000000", 0.2), { at: [0, 0.55, 0] }));
      break;
    }
    case "door":
      b.push(part(box(1.35, 2.35, 0.14), "#2a2826", { at: [0, 1.17, 0] }));
      b.push(part(box(1.05, 2.1, 0.1), c("#4b3a2c"), { at: [0, 1.05, 0.06] }));
      b.push(part(box(0.08, 0.08, 0.08), "#c9a54a", { at: [0.38, 1.0, 0.14] }));
      break;
    case "window":
      b.push(part(box(1.45, 1.6, 0.12), c("#d8d4cc"), { at: [0, 1.75, 0] }));
      b.push(part(box(0.06, 1.42, 0.14), c("#d8d4cc"), { at: [0, 1.75, 0.01] }));
      g.push(part(box(1.25, 1.4, 0.04), s.night ? "#1b2840" : "#b9cfe0", { at: [0, 1.75, 0.05] }));
      break;
    case "arch": {
      const st = c(STONE);
      b.push(part(box(0.6, 3, 0.6), st, { at: [-1.5, 1.5, 0] }));
      b.push(part(box(0.6, 3, 0.6), st, { at: [1.5, 1.5, 0] }));
      b.push(part(new THREE.TorusGeometry(1.5, 0.3, 5, 10, Math.PI), st, { at: [0, 3, 0] }));
      break;
    }
    case "column": {
      const st = c("#c9c2b5");
      b.push(part(cyl(0.3, 0.34, 4, 10), st, { at: [0, 2.1, 0] }));
      b.push(part(box(0.9, 0.25, 0.9), mix(st, "#000000", 0.1), { at: [0, 0.12, 0] }));
      b.push(part(box(0.9, 0.25, 0.9), mix(st, "#000000", 0.1), { at: [0, 4.2, 0] }));
      break;
    }
    case "lamp":
      if (s.indoor) {
        // Ceiling tube: drawn from the ceiling height, set by the placement.
        b.push(part(box(1.3, 0.06, 0.26), "#2b2c2e", { at: [0, 0.03, 0] }));
        g.push(part(box(1.2, 0.04, 0.18), s.lamp, { at: [0, -0.02, 0] }));
      } else {
        b.push(part(cyl(0.06, 0.09, 3.6, 6), c(METAL), { at: [0, 1.8, 0] }));
        b.push(part(box(0.62, 0.06, 0.06), c(METAL), { at: [0.3, 3.56, 0] }));
        b.push(part(box(0.32, 0.12, 0.22), c(METAL), { at: [0.58, 3.5, 0] }));
        g.push(part(box(0.26, 0.06, 0.18), s.lamp, { at: [0.58, 3.42, 0] }));
      }
      break;
    case "bench": {
      const wood = c(WOOD);
      b.push(part(box(1.8, 0.08, 0.5), wood, { at: [0, 0.45, 0] }));
      b.push(part(box(1.8, 0.4, 0.06), wood, { at: [0, 0.78, -0.23], rot: [-0.12, 0, 0] }));
      for (const x of [-0.8, 0.8]) b.push(part(box(0.07, 0.45, 0.45), METAL, { at: [x, 0.22, 0] }));
      break;
    }
    case "table": {
      const wood = c(WOOD);
      b.push(part(box(1.4, 0.07, 0.8), wood, { at: [0, 0.75, 0] }));
      for (const x of [-0.62, 0.62]) for (const z of [-0.32, 0.32]) b.push(part(box(0.06, 0.75, 0.06), mix(wood, "#000000", 0.3), { at: [x, 0.375, z] }));
      break;
    }
    case "chair": {
      const seat = c("#3f6b55");
      b.push(part(box(0.5, 0.08, 0.5), seat, { at: [0, 0.46, 0] }));
      b.push(part(box(0.5, 0.55, 0.08), seat, { at: [0, 0.78, -0.22] }));
      for (const x of [-0.21, 0.21]) for (const z of [-0.21, 0.21]) b.push(part(box(0.04, 0.46, 0.04), METAL, { at: [x, 0.23, z] }));
      break;
    }
    case "bed":
      b.push(part(box(1.6, 0.35, 2.1), WOOD, { at: [0, 0.18, 0] }));
      b.push(part(box(1.5, 0.2, 2.0), "#d8d2c4", { at: [0, 0.45, 0] }));
      b.push(part(box(0.9, 0.12, 0.4), "#eeeae2", { at: [0, 0.61, -0.72] }));
      b.push(part(box(1.53, 0.06, 1.2), c("#4d5f7a"), { at: [0, 0.57, 0.38] }));
      b.push(part(box(1.6, 0.9, 0.1), DARK_WOOD, { at: [0, 0.45, -1.05] }));
      break;
    case "shelf": {
      const wood = c(DARK_WOOD);
      b.push(part(box(1.6, 2.2, 0.05), mix(wood, "#000000", 0.2), { at: [0, 1.1, -0.18] }));
      for (const x of [-0.78, 0.78]) b.push(part(box(0.05, 2.2, 0.4), wood, { at: [x, 1.1, 0] }));
      const books = ["#7a2e2e", "#2e4a6a", "#6a5a2e", "#3a5a3a", "#c9b48a", "#4a3a5a"];
      for (const y of [0.1, 0.7, 1.3, 1.9]) {
        b.push(part(box(1.56, 0.04, 0.4), wood, { at: [0, y, 0] }));
        if (y > 1.95) continue;
        let x = -0.7;
        while (x < 0.65) {
          const w = 0.06 + r() * 0.08;
          const h = 0.3 + r() * 0.18;
          if (r() > 0.15) b.push(part(box(w, h, 0.28), books[Math.floor(r() * books.length)]!, { at: [x + w / 2, y + 0.02 + h / 2, 0.02] }));
          x += w + 0.01;
        }
      }
      break;
    }
    case "crate": {
      const wood = c("#8a6a44");
      b.push(part(box(0.9, 0.9, 0.9), wood, { at: [0, 0.45, 0] }));
      for (const y of [0.18, 0.72]) b.push(part(box(0.93, 0.1, 0.93), mix(wood, "#000000", 0.3), { at: [0, y, 0] }));
      break;
    }
    case "barrel": {
      const wood = c("#6e4a2f");
      b.push(part(cyl(0.4, 0.4, 1.1, 10), wood, { at: [0, 0.55, 0] }));
      for (const y of [0.22, 0.88]) b.push(part(cyl(0.42, 0.42, 0.06, 10), METAL, { at: [0, y, 0] }));
      break;
    }
    case "statue": {
      const st = c("#a7a399");
      b.push(part(box(1.1, 1.2, 1.1), mix(st, "#000000", 0.2), { at: [0, 0.6, 0] }));
      b.push(part(cyl(0.24, 0.36, 1.4, 7), st, { at: [0, 1.9, 0] }));
      b.push(part(ico(0.22), st, { at: [0, 2.8, 0] }));
      b.push(part(box(0.12, 0.9, 0.12), st, { at: [0.34, 2.45, 0], rot: [0, 0, -0.5] }));
      break;
    }
    case "car": {
      const paint = c(["#7a2f2a", "#2f4a6a", "#d8d4c8", "#2a2a2c", "#c9a03a"][Math.floor(r() * 5)]!);
      b.push(part(box(1.8, 0.6, 4), paint, { at: [0, 0.55, 0] }));
      b.push(part(box(1.6, 0.55, 2.1), mix(paint, "#000000", 0.35), { at: [0, 1.1, -0.2] }));
      for (const x of [-0.88, 0.88]) for (const z of [-1.3, 1.3]) b.push(part(cyl(0.33, 0.33, 0.25, 10), "#151515", { at: [x, 0.33, z], rot: [0, 0, Math.PI / 2] }));
      for (const x of [-0.6, 0.6]) {
        g.push(part(box(0.32, 0.14, 0.05), "#fff3c4", { at: [x, 0.62, 2.01] }));
        g.push(part(box(0.32, 0.12, 0.05), "#ff3b30", { at: [x, 0.65, -2.01] }));
      }
      break;
    }
    case "boat": {
      const hull = c("#e7e4dc");
      b.push(part(box(3.2, 1.4, 11), hull, { at: [0, 0.3, 0] }));
      b.push(part(box(2.26, 1.4, 2.26), hull, { at: [0, 0.3, 5.5], rot: [0, Math.PI / 4, 0] }));
      b.push(part(box(3.25, 0.25, 11.2), "#1f2328", { at: [0, -0.35, 0] }));
      b.push(part(box(2.8, 1.25, 7.5), mix(hull, "#000000", 0.06), { at: [0, 1.6, -0.4] }));
      b.push(part(box(2.9, 0.1, 7.7), "#3a3d42", { at: [0, 2.28, -0.4] }));
      b.push(part(cyl(0.38, 0.45, 1.7, 8), "#191a1c", { at: [0, 3.1, -1.2] }));
      b.push(part(cyl(0.46, 0.46, 0.25, 8), "#b8392b", { at: [0, 3.6, -1.2] }));
      for (let z = -3.4; z <= 2.6; z += 1.1) {
        for (const x of [-1.41, 1.41]) g.push(part(box(0.05, 0.42, 0.62), windowGlow(s), { at: [x, 1.7, z] }));
      }
      break;
    }
    case "balloon": {
      const cloth = c(["#c2452d", "#d9a33a", "#3a6fa8", "#7a3f8a"][Math.floor(r() * 4)]!);
      b.push(part(sphere(2, 10, 8), cloth, { at: [0, 6, 0], scale: [1, 1.15, 1] }));
      b.push(part(cone(0.9, 1.4, 10), mix(cloth, "#000000", 0.2), { at: [0, 4.1, 0], rot: [Math.PI, 0, 0] }));
      b.push(part(box(0.8, 0.6, 0.8), WOOD, { at: [0, 3.0, 0] }));
      if (s.night) g.push(part(cone(0.18, 0.4, 6), "#ffb347", { at: [0, 3.55, 0] }));
      break;
    }
    case "tent": {
      const cloth = c("#c98a3a");
      b.push(part(cone(1.7, 1.9, 4), cloth, { at: [0, 0.95, 0], rot: [0, Math.PI / 4, 0] }));
      b.push(part(box(0.6, 0.9, 0.05), mix(cloth, "#000000", 0.5), { at: [0, 0.45, 1.18] }));
      break;
    }
    case "fire":
      for (let i = 0; i < 3; i++) b.push(part(cyl(0.07, 0.07, 1, 6), DARK_WOOD, { at: [0, 0.1, 0], rot: [0, (i * Math.PI) / 3, Math.PI / 2] }));
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        b.push(part(dodeca(0.14), "#5d5a55", { at: [Math.cos(a) * 0.6, 0.08, Math.sin(a) * 0.6] }));
      }
      g.push(part(cone(0.36, 0.95, 6), "#ff8a2a", { at: [0, 0.55, 0] }));
      g.push(part(cone(0.2, 0.6, 6), "#ffe08a", { at: [0, 0.42, 0.02] }));
      break;
    case "pier": {
      const wood = c("#5b4634");
      b.push(part(box(3, 0.22, 10), wood, { at: [0, 0.11, 0] }));
      for (let z = -4.5; z <= 4.5; z += 1.5) {
        b.push(part(cyl(0.12, 0.12, 2.4, 6), mix(wood, "#000000", 0.35), { at: [-1.45, -0.9, z] }));
        b.push(part(cyl(0.12, 0.12, 2.4, 6), mix(wood, "#000000", 0.35), { at: [1.45, -0.9, z] }));
      }
      b.push(part(cyl(0.18, 0.2, 0.7, 7), "#2a2b2d", { at: [1.2, 0.5, -4.5] }));
      break;
    }
    case "bridge": {
      const st = c("#6b6f78");
      b.push(part(box(34, 0.6, 4), st, { at: [0, 7, 0] }));
      for (const x of [-10, 0, 10]) b.push(part(box(1.4, 7, 2), mix(st, "#000000", 0.2), { at: [x, 3.5, 0] }));
      b.push(part(box(34, 0.8, 0.15), mix(st, "#ffffff", 0.15), { at: [0, 7.7, 1.9] }));
      if (s.night) for (let x = -15; x <= 15; x += 3) g.push(part(box(0.25, 0.2, 0.2), s.lamp, { at: [x, 8.2, 1.9] }));
      break;
    }
    case "well":
      b.push(part(cyl(0.72, 0.78, 0.8, 10), c(STONE), { at: [0, 0.4, 0] }));
      for (const x of [-0.65, 0.65]) b.push(part(box(0.08, 1.7, 0.08), WOOD, { at: [x, 1.2, 0] }));
      b.push(part(cone(1.05, 0.65, 4), DARK_WOOD, { at: [0, 2.3, 0], rot: [0, Math.PI / 4, 0] }));
      break;
    case "screen":
      b.push(part(box(0.12, 1.0, 0.12), METAL, { at: [0, 0.5, 0] }));
      b.push(part(box(1.45, 0.88, 0.08), "#141518", { at: [0, 1.4, 0] }));
      g.push(part(box(1.32, 0.76, 0.02), c("#7fb6ff"), { at: [0, 1.4, 0.05] }));
      break;
    case "desk": {
      const wood = c("#5a4636");
      b.push(part(box(1.6, 0.06, 0.8), wood, { at: [0, 0.75, 0] }));
      for (const x of [-0.77, 0.77]) b.push(part(box(0.06, 0.75, 0.78), mix(wood, "#000000", 0.25), { at: [x, 0.375, 0] }));
      b.push(part(box(0.08, 0.2, 0.08), METAL, { at: [0, 0.86, -0.2] }));
      b.push(part(box(0.62, 0.42, 0.05), "#141518", { at: [0, 1.15, -0.22] }));
      g.push(part(box(0.56, 0.36, 0.02), "#9cc6ff", { at: [0, 1.15, -0.19] }));
      b.push(part(box(0.4, 0.02, 0.14), "#2a2b2e", { at: [0, 0.79, 0.12] }));
      break;
    }
  }
  return { body: b, glow: g };
}

// ---------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------

export interface Spot {
  x: number;
  z: number;
  y: number;
  rotY: number;
  scale: number;
}

const SPACING: Partial<Record<PropKind, number>> = {
  bench: 2.4, chair: 0.75, lamp: 4.5, fence: 3.15, window: 2.3, desk: 2.2, shelf: 1.7, column: 3, wall: 4.1, crate: 1.1,
};

/** Room size for indoor sets (back wall at -ROOM.depth). */
export const ROOM = { halfWidth: 8, depth: 6.5, height: 3.4 };

export function placements(
  kind: PropKind,
  count: number,
  place: StageSet["props"][number]["place"],
  set: StageSet,
  seed: number,
): Spot[] {
  const r = rng(seed);
  const out: Spot[] = [];
  const indoor = set.kind === "indoor";
  const jitterScale = () => 0.85 + r() * 0.3;

  // Indoor fixtures that belong on walls or the ceiling.
  if (indoor && kind === "lamp") {
    const rows = Math.min(count, 6);
    for (let i = 0; i < rows; i++) {
      out.push({ x: (i % 2 === 0 ? -1 : 1) * 1.6, z: 2 - Math.floor(i / 2) * 3, y: ROOM.height - 0.04, rotY: 0, scale: 1 });
    }
    return out;
  }
  if (indoor && (kind === "window" || kind === "door")) {
    const n = Math.min(count, kind === "door" ? 2 : 5);
    const spacing = kind === "door" ? 5 : 2.6;
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * spacing + (kind === "door" ? 4.5 : 0);
      out.push({ x, z: -ROOM.depth + 0.08, y: kind === "window" ? -0.2 : 0, rotY: 0, scale: 1 });
    }
    return out;
  }

  switch (place) {
    case "near": {
      for (let i = 0; i < count; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        const big = kind === "pier" || kind === "boat" || kind === "car" || kind === "bed";
        const x = side * (big ? 4.5 + r() * 1.5 : 2.1 + r() * 1.8 + Math.floor(i / 2) * 0.9);
        const z = big ? -2 - r() * 2 : -1.6 + r() * 2.2;
        const rotY = kind === "pier" ? 0 : kind === "boat" ? Math.PI / 2 : (r() - 0.5) * 1.2;
        out.push({ x, z, y: 0, rotY, scale: jitterScale() });
      }
      break;
    }
    case "around": {
      for (let i = 0; i < count; i++) {
        let x = 0;
        let z = 0;
        for (let tries = 0; tries < 12; tries++) {
          const a = r() * Math.PI * 2;
          const rad = (indoor ? 3.5 : 6) + r() * (indoor ? 2.5 : 9);
          x = Math.cos(a) * rad;
          z = Math.sin(a) * rad;
          // Keep the camera side clear.
          if (!(z > 1.5 && Math.abs(x) < 7)) break;
        }
        if (indoor) {
          x = Math.max(-ROOM.halfWidth + 1, Math.min(ROOM.halfWidth - 1, x));
          z = Math.max(-ROOM.depth + 1, Math.min(3, z));
        }
        out.push({ x, z, y: 0, rotY: r() * Math.PI * 2, scale: jitterScale() });
      }
      break;
    }
    case "far": {
      for (let i = 0; i < count; i++) {
        if (kind === "mountain" || kind === "cliff") {
          out.push({ x: (r() - 0.5) * 140, z: -60 - r() * 40, y: -1, rotY: r() * 6, scale: 1 + r() * 0.8 });
        } else if (kind === "boat") {
          out.push({ x: (r() - 0.5) * 10, z: -13 - r() * 6 - i * 8, y: 0, rotY: Math.PI / 2 + (r() - 0.5) * 0.3, scale: 1.1 });
        } else if (kind === "building") {
          out.push({ x: (i / Math.max(1, count - 1) - 0.5) * 150 + (r() - 0.5) * 8, z: -75 - r() * 40, y: -1.5, rotY: (r() - 0.5) * 0.4, scale: 0.8 + r() * 1.3 });
        } else if (indoor) {
          out.push({ x: (r() - 0.5) * 2 * (ROOM.halfWidth - 1.5), z: -ROOM.depth + 0.9, y: 0, rotY: 0, scale: 1 });
        } else {
          out.push({ x: (r() - 0.5) * 60, z: -20 - r() * 22, y: 0, rotY: r() * 6, scale: jitterScale() * (kind === "tower" || kind === "bridge" ? 1.2 : 1) });
        }
      }
      break;
    }
    case "line": {
      const spacing = SPACING[kind] ?? 2.2;
      const n = count;
      const z = indoor ? (kind === "chair" || kind === "desk" ? -2.4 : -ROOM.depth + 0.6) : set.terrain === "deck" ? -4.5 : -3.8;
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * spacing;
        out.push({ x, z: z - (kind === "chair" && n > 6 ? (i % 2) * 0 : 0), y: 0, rotY: kind === "lamp" ? Math.PI / 2 : 0, scale: 1 });
      }
      // Rows of chairs: wrap into two rows when wider than the room.
      if (kind === "chair" && n > 8) {
        for (let i = 0; i < out.length; i++) {
          const row = Math.floor(i / 8);
          out[i]!.x = ((i % 8) - 3.5) * spacing * 1.4;
          out[i]!.z = z - row * 1.4;
        }
      }
      break;
    }
  }
  return out;
}
