import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Low-poly building blocks. Every part is baked into a non-indexed geometry
 * with a per-vertex colour, so a whole prop merges into one geometry and many
 * copies of it draw as one InstancedMesh.
 */

export interface Part {
  geo: THREE.BufferGeometry;
}

const tmpColor = new THREE.Color();
const euler = new THREE.Euler();
const quat = new THREE.Quaternion();
const matrix = new THREE.Matrix4();

export interface Placement {
  at?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

export function part(source: THREE.BufferGeometry, color: string, place: Placement = {}): THREE.BufferGeometry {
  let geo = source.index ? source.toNonIndexed() : source.clone();
  geo.deleteAttribute("uv");
  const [x, y, z] = place.at ?? [0, 0, 0];
  const [rx, ry, rz] = place.rot ?? [0, 0, 0];
  const [sx, sy, sz] = place.scale ?? [1, 1, 1];
  matrix.compose(new THREE.Vector3(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
  geo.applyMatrix4(matrix);
  tmpColor.set(color); // hex is sRGB; Color stores the linear working value
  const count = geo.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

export const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
export const cyl = (top: number, bottom: number, h: number, seg = 7) => new THREE.CylinderGeometry(top, bottom, h, seg);
export const cone = (r: number, h: number, seg = 7) => new THREE.ConeGeometry(r, h, seg);
export const ico = (r: number, detail = 0) => new THREE.IcosahedronGeometry(r, detail);
export const dodeca = (r: number) => new THREE.DodecahedronGeometry(r, 0);
export const sphere = (r: number, w = 8, h = 6) => new THREE.SphereGeometry(r, w, h);

/** A soft round sprite texture used for blob shadows, glows and particles. */
export function radialTexture(inner = "rgba(255,255,255,1)", outer = "rgba(255,255,255,0)", size = 64): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let shadowTex: THREE.CanvasTexture | null = null;
export function blobShadowTexture(): THREE.CanvasTexture {
  shadowTex ??= radialTexture("rgba(0,0,0,0.55)", "rgba(0,0,0,0)");
  return shadowTex;
}

let glowTex: THREE.CanvasTexture | null = null;
export function glowTexture(): THREE.CanvasTexture {
  glowTex ??= radialTexture("rgba(255,255,255,1)", "rgba(255,255,255,0)");
  return glowTex;
}
