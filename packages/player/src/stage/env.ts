import * as THREE from "three";
import type { StageSet } from "@oyun/schema";
import { luminance, mix, rng } from "../logic/hash";
import { box, glowTexture, merge, part } from "./geo";
import { buildProp, placements, ROOM } from "./props";

/** One location's stage: sky, ground, water, props, lights and weather. */

export interface SetBuild {
  group: THREE.Group;
  fog: THREE.FogExp2;
  set: StageSet;
  /** Moving parts, updated each frame. */
  update(t: number, dt: number, camera: THREE.Camera): void;
  /** A point worth framing for "detail" shots (first near prop), if any. */
  detail?: THREE.Vector3;
  /** Ground under the cast rocks gently (ships). */
  rocking: boolean;
  /** Indoor rooms keep the camera inside. */
  indoor: boolean;
  dispose(): void;
}

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 top;
uniform vec3 bottom;
uniform vec3 haze;
varying vec3 vDir;
void main() {
  float h = vDir.y;
  vec3 c = mix(bottom, top, smoothstep(0.0, 0.55, h));
  c = mix(haze, c, smoothstep(-0.02, 0.18, h));
  // a little banding-free grain
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  c += (n - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

function terrainColor(set: StageSet, seed: number): string {
  switch (set.terrain) {
    case "grass": return "#4a6a3a";
    case "sand": return "#c7ad80";
    case "snow": return "#e4e9ee";
    case "rock": return "#6b6760";
    case "dirt": return "#6b543d";
    case "street": return "#2a2c30";
    case "floor": return ["#5a4636", "#4b4f48", "#3e4a40", "#5b5147"][seed % 4]!;
    case "deck": return "#7a5c40";
    case "water": return "#1c3442";
  }
}

export function buildSet(set: StageSet, seed: number, quality: number): SetBuild {
  const group = new THREE.Group();
  const r = rng(seed);
  const indoor = set.kind === "indoor";
  const night = luminance(set.sky.top) < 0.12;
  const wet = set.weather === "rain";
  const updaters: ((t: number, dt: number, camera: THREE.Camera) => void)[] = [];
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  const fog = new THREE.FogExp2(set.fog.color, 0.003 + set.fog.density * (indoor ? 0.03 : 0.045));

  // Sky dome (outdoor) follows the camera so it is always at infinity.
  if (!indoor) {
    const skyMat = track(
      new THREE.ShaderMaterial({
        uniforms: {
          top: { value: new THREE.Color(set.sky.top) },
          bottom: { value: new THREE.Color(set.sky.bottom) },
          haze: { value: new THREE.Color(set.fog.color) },
        },
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        fog: false,
      }),
    );
    const sky = new THREE.Mesh(track(new THREE.SphereGeometry(400, 24, 12)), skyMat);
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    group.add(sky);
    updaters.push((_t, _dt, cam) => sky.position.copy(cam.position));

    if (night && set.weather !== "rain" && set.weather !== "mist") {
      const moon = new THREE.Sprite(
        track(new THREE.SpriteMaterial({ map: glowTexture(), color: "#e9eefb", fog: false, depthWrite: false, transparent: true })),
      );
      moon.scale.setScalar(26);
      moon.renderOrder = -9;
      const dir = new THREE.Vector3(r() < 0.5 ? -0.45 : 0.45, 0.32, -1).normalize().multiplyScalar(380);
      group.add(moon);
      updaters.push((_t, _dt, cam) => moon.position.copy(cam.position).add(dir));
    }
  }

  // Lights.
  const hemi = new THREE.HemisphereLight(mix(set.sky.top, set.ambient, 0.5), mix(set.ambient, "#000000", 0.5), indoor ? 1.0 : 1.1);
  group.add(hemi);
  group.add(new THREE.AmbientLight(set.ambient, 0.55));
  const key = new THREE.DirectionalLight(set.light.color, set.light.intensity * 1.6);
  const dirs: Record<StageSet["light"]["from"], [number, number, number]> = {
    above: [2, 10, 3],
    left: [-9, 5, 3],
    right: [9, 5, 3],
    behind: [0, 6, -10],
    front: [0, 4, 10],
    low: [-10, 1.4, -5],
  };
  key.position.set(...dirs[set.light.from]);
  group.add(key);
  group.add(key.target);
  // A cool rim from behind keeps figures readable against dark backgrounds.
  const rim = new THREE.DirectionalLight(mix(set.sky.bottom, "#ffffff", 0.4), 0.6);
  rim.position.set(-3, 4, -8);
  group.add(rim);
  // Soft fill from the camera side so faces never go black.
  const fill = new THREE.DirectionalLight(mix(set.ambient, "#ffffff", 0.55), indoor ? 0.5 : 0.75);
  fill.position.set(2, 2.5, 10);
  group.add(fill);

  // Ground.
  const seaside =
    !indoor &&
    (set.terrain === "water" || set.terrain === "deck" || set.props.some((p) => p.kind === "boat" || p.kind === "pier"));
  const groundColor = terrainColor(set, seed);

  if (indoor) {
    const floorMat = track(new THREE.MeshStandardMaterial({ color: groundColor, roughness: 0.75, flatShading: true }));
    const floor = new THREE.Mesh(track(new THREE.BoxGeometry(ROOM.halfWidth * 2, 0.1, 22)), floorMat);
    floor.position.set(0, -0.05, -ROOM.depth + 11);
    group.add(floor);
    const wallMat = track(new THREE.MeshStandardMaterial({ color: set.sky.bottom, roughness: 0.95, side: THREE.DoubleSide }));
    const ceilMat = track(new THREE.MeshStandardMaterial({ color: set.sky.top, roughness: 1, side: THREE.DoubleSide }));
    const back = new THREE.Mesh(track(new THREE.PlaneGeometry(ROOM.halfWidth * 2, ROOM.height)), wallMat);
    back.position.set(0, ROOM.height / 2, -ROOM.depth);
    group.add(back);
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(track(new THREE.PlaneGeometry(22, ROOM.height)), wallMat);
      wall.rotation.y = (side * -Math.PI) / 2;
      wall.position.set(side * ROOM.halfWidth, ROOM.height / 2, -ROOM.depth + 11);
      group.add(wall);
    }
    const ceil = new THREE.Mesh(track(new THREE.PlaneGeometry(ROOM.halfWidth * 2, 22)), ceilMat);
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(0, ROOM.height, -ROOM.depth + 11);
    group.add(ceil);
    const trim = merge([
      part(box(ROOM.halfWidth * 2, 0.12, 0.04), mix(set.sky.bottom, "#000000", 0.45), { at: [0, 0.06, -ROOM.depth + 0.02] }),
      part(box(0.04, 0.12, 22), mix(set.sky.bottom, "#000000", 0.45), { at: [-ROOM.halfWidth + 0.02, 0.06, -ROOM.depth + 11] }),
      part(box(0.04, 0.12, 22), mix(set.sky.bottom, "#000000", 0.45), { at: [ROOM.halfWidth - 0.02, 0.06, -ROOM.depth + 11] }),
      part(box(ROOM.halfWidth * 2, 0.9, 0.03), mix(set.sky.bottom, "#000000", 0.2), { at: [0, 0.45, -ROOM.depth + 0.03] }),
    ])!;
    group.add(new THREE.Mesh(track(trim), track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }))));
  } else if (set.terrain === "deck") {
    const plankParts: THREE.BufferGeometry[] = [part(box(9, 0.4, 26), groundColor, { at: [0, -0.2, 2] })];
    for (let x = -4.25; x <= 4.25; x += 0.5) plankParts.push(part(box(0.03, 0.01, 26), mix(groundColor, "#000000", 0.35), { at: [x, 0.002, 2] }));
    for (const x of [-4.45, 4.45]) {
      for (let z = -10; z <= 14; z += 1.6) plankParts.push(part(box(0.06, 1.1, 0.06), "#d9d6cf", { at: [x, 0.55, z] }));
      plankParts.push(part(box(0.1, 0.08, 26), "#e3e0d8", { at: [x, 1.1, 2] }));
    }
    const deck = new THREE.Mesh(track(merge(plankParts)!), track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: wet ? 0.35 : 0.8, flatShading: true })));
    group.add(deck);
    // The ship's stern rail closes the view; the sea and the far shore lie beyond it.
  } else if (set.terrain !== "water") {
    const depth = seaside ? 50 : 160;
    const geo = track(new THREE.PlaneGeometry(160, depth, 40, Math.round(depth / 4)));
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, seaside ? -8 + depth / 2 : 0);
    const amp = { grass: 0.35, sand: 0.5, snow: 0.4, rock: 0.8, dirt: 0.2, street: 0, floor: 0, deck: 0, water: 0 }[set.terrain];
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const base = new THREE.Color(groundColor);
    const tmp = new THREE.Color();
    const ph = r() * 10;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const d = Math.hypot(x, z * 0.8);
      const flat = THREE.MathUtils.smoothstep(d, 6, 16);
      const n = Math.sin(x * 0.21 + ph) * Math.cos(z * 0.17 - ph) + Math.sin(x * 0.07 + z * 0.05) * 1.6;
      pos.setY(i, n * amp * flat + (d > 40 ? (d - 40) * 0.04 * amp : 0));
      const v = (Math.sin(x * 1.7 + z * 2.3 + ph) * 0.5 + 0.5) * 0.12 - 0.06;
      tmp.copy(base).offsetHSL(0, 0, v);
      colors.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const streetLike = set.terrain === "street";
    const groundMat = track(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        flatShading: !streetLike,
        roughness: streetLike ? (wet || night ? 0.32 : 0.85) : 0.95,
        metalness: streetLike && wet ? 0.25 : 0,
      }),
    );
    group.add(new THREE.Mesh(geo, groundMat));
    if (streetLike) {
      // Kerb and a few lane marks give asphalt a sense of scale.
      const marks: THREE.BufferGeometry[] = [];
      for (let x = -40; x <= 40; x += 5) marks.push(part(box(2.2, 0.01, 0.14), "#bdb7a6", { at: [x, 0.006, 6] }));
      marks.push(part(box(160, 0.18, 0.5), "#5c5a55", { at: [0, 0.09, 3.6] }));
      group.add(new THREE.Mesh(track(merge(marks)!), track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }))));
    }
    if (seaside) {
      const quay = new THREE.Mesh(track(new THREE.BoxGeometry(160, 2, 0.8)), track(new THREE.MeshStandardMaterial({ color: "#4d4b47", flatShading: true })));
      quay.position.set(0, -0.9, -8.4);
      group.add(quay);
    }
  } else {
    const raft = merge([
      part(box(4, 0.25, 3), "#5b4634", { at: [0, -0.12, 0] }),
      part(box(4.1, 0.1, 0.15), "#3e2a1d", { at: [0, 0.02, 1.45] }),
    ])!;
    group.add(new THREE.Mesh(track(raft), track(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }))));
  }

  // Sea: a coarse grid animated on the CPU, flat shaded for the low-poly glint.
  if (seaside) {
    const seaGeo = track(new THREE.PlaneGeometry(260, 260, quality > 0.7 ? 72 : 48, quality > 0.7 ? 72 : 48));
    seaGeo.rotateX(-Math.PI / 2);
    const seaY = set.terrain === "deck" ? -2.6 : set.terrain === "water" ? -0.35 : -1.6;
    seaGeo.translate(0, seaY, -80);
    const seaColor = night ? mix(set.fog.color, "#04101a", 0.55) : mix(set.sky.bottom, "#1e4a62", 0.65);
    const seaMat = track(new THREE.MeshStandardMaterial({ color: seaColor, roughness: 0.22, metalness: 0.45, flatShading: true }));
    const sea = new THREE.Mesh(seaGeo, seaMat);
    group.add(sea);
    const pos = seaGeo.getAttribute("position") as THREE.BufferAttribute;
    const baseX = Float32Array.from({ length: pos.count }, (_, i) => pos.getX(i));
    const baseZ = Float32Array.from({ length: pos.count }, (_, i) => pos.getZ(i));
    updaters.push((t) => {
      for (let i = 0; i < pos.count; i++) {
        const x = baseX[i]!;
        const z = baseZ[i]!;
        pos.setY(i, seaY + Math.sin(x * 0.18 + t * 0.9) * 0.22 + Math.sin(z * 0.23 - t * 1.2) * 0.18 + Math.sin((x + z) * 0.5 + t * 1.7) * 0.06);
      }
      pos.needsUpdate = true;
    });
  }

  // Props, one instanced mesh per entry (plus one for its glowing parts).
  const bodyMat = track(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85 }));
  const glowMat = track(new THREE.MeshBasicMaterial({ vertexColors: true }));
  const lampColor = mix(set.light.color, "#ffd9a0", 0.4);
  let detail: THREE.Vector3 | undefined;
  const lightSpots: THREE.Vector3[] = [];
  const flames: THREE.InstancedMesh[] = [];
  const dummy = new THREE.Object3D();
  set.props.forEach((prop, i) => {
    const built = buildProp(prop.kind, {
      color: prop.color,
      night,
      indoor,
      lamp: lampColor,
      seed: seed + i * 977,
    });
    const spots = placements(prop.kind, prop.count, prop.place, set, seed + i * 131);
    const bodyGeo = merge(built.body);
    const glowGeo = merge(built.glow);
    const make = (geo: THREE.BufferGeometry | null, material: THREE.Material) => {
      if (!geo) return null;
      track(geo);
      const inst = new THREE.InstancedMesh(geo, material, spots.length);
      spots.forEach((s, k) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.setScalar(s.scale);
        dummy.updateMatrix();
        inst.setMatrixAt(k, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      group.add(inst);
      return inst;
    };
    make(bodyGeo, bodyMat);
    const glow = make(glowGeo, glowMat);
    if (prop.kind === "fire" && glow) flames.push(glow);
    if (prop.place === "near" && !detail && spots[0]) detail = new THREE.Vector3(spots[0].x, 0.9, spots[0].z);
    if ((prop.kind === "lamp" || prop.kind === "fire") && glow) {
      for (const s of spots) {
        const y = prop.kind === "fire" ? 0.6 : indoor ? s.y - 0.2 : 3.4 * s.scale;
        const x = prop.kind === "lamp" && !indoor ? s.x + Math.cos(s.rotY) * 0.58 * s.scale : s.x;
        const z = prop.kind === "lamp" && !indoor ? s.z - Math.sin(s.rotY) * 0.58 * s.scale : s.z;
        lightSpots.push(new THREE.Vector3(x, y, z));
      }
    }
  });

  // Halos for bulbs and flames, and up to two real point lights near the cast.
  if (lightSpots.length > 0) {
    const halo = new THREE.Points(
      track(new THREE.BufferGeometry().setFromPoints(lightSpots)),
      track(
        new THREE.PointsMaterial({
          map: glowTexture(),
          color: lampColor,
          size: indoor ? 1.6 : 2.6,
          transparent: true,
          opacity: night || indoor ? 0.55 : 0.2,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ),
    );
    group.add(halo);
    const nearest = [...lightSpots].sort((a, b) => a.length() - b.length()).slice(0, quality > 0.7 ? 2 : 1);
    for (const p of nearest) {
      const light = new THREE.PointLight(lampColor, indoor ? 6 : night ? 22 : 6, indoor ? 9 : 14, 1.6);
      light.position.copy(p);
      group.add(light);
      if (flames.length > 0) updaters.push((t) => (light.intensity = 14 + Math.sin(t * 13) * 3 + Math.sin(t * 7.3) * 2));
      else if (indoor) {
        // Tired tubes: now and then a short stutter.
        const base = light.intensity;
        updaters.push((t) => {
          const n = Math.sin(t * 23) * Math.sin(t * 3.7) * Math.sin(t * 0.61);
          const f = n > 0.55 ? 0.3 : 1;
          light.intensity = base * f;
          glowMat.color.setScalar(f);
        });
      }
    }
  }
  if (flames.length > 0) {
    updaters.push((t) => {
      for (const f of flames) f.scale.y = 1 + Math.sin(t * 11) * 0.08 + Math.sin(t * 17.3) * 0.05;
    });
  }

  // Weather.
  const weather = buildWeather(set, quality, r);
  if (weather) {
    group.add(weather.object);
    disposables.push(weather);
    updaters.push(weather.update);
  }

  return {
    group,
    fog,
    set,
    detail,
    rocking: set.terrain === "deck" || set.terrain === "water",
    indoor,
    update(t, dt, camera) {
      for (const u of updaters) u(t, dt, camera);
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Weather
// ---------------------------------------------------------------------------

interface Weather {
  object: THREE.Object3D;
  update(t: number, dt: number, camera: THREE.Camera): void;
  dispose(): void;
}

function buildWeather(set: StageSet, quality: number, r: () => number): Weather | null {
  const w = set.weather;
  if (w === "none") return null;
  const q = Math.max(0.4, quality);

  if (w === "rain") {
    const n = Math.round(1100 * q);
    const pos = new Float32Array(n * 6);
    const box = { x: 30, y: 14, z: 30 };
    for (let i = 0; i < n; i++) {
      const x = (r() - 0.5) * box.x;
      const y = r() * box.y;
      const z = (r() - 0.5) * box.z;
      pos.set([x, y, z, x + 0.04, y + 0.42, z], i * 6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.LineBasicMaterial({ color: mix(set.fog.color, "#d7e2ee", 0.7), transparent: true, opacity: 0.38, depthWrite: false });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    const attr = geo.getAttribute("position") as THREE.BufferAttribute;
    return {
      object: lines,
      update(_t, dt, camera) {
        lines.position.set(camera.position.x, 0, camera.position.z - 8);
        const fall = 15 * dt;
        const arr = attr.array as Float32Array;
        for (let i = 0; i < n; i++) {
          const o = i * 6;
          arr[o + 1]! -= fall;
          arr[o + 4]! -= fall;
          arr[o] -= fall * 0.08;
          arr[o + 3] -= fall * 0.08;
          if (arr[o + 1]! < 0) {
            const x = (Math.random() - 0.5) * box.x;
            arr[o] = x;
            arr[o + 3] = x + 0.04;
            arr[o + 1] = box.y;
            arr[o + 4] = box.y + 0.42;
          }
        }
        attr.needsUpdate = true;
      },
      dispose() {
        geo.dispose();
        mat.dispose();
      },
    };
  }

  if (w === "stars") {
    const n = Math.round(900 * q);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const y = 0.08 + r() * 0.92;
      const rad = Math.sqrt(1 - y * y);
      pos.set([Math.cos(a) * rad * 380, y * 380, Math.sin(a) * rad * 380], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: "#dfe7ff", size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85, depthWrite: false });
    const points = new THREE.Points(geo, mat);
    points.renderOrder = -9;
    points.frustumCulled = false;
    return {
      object: points,
      update(t, _dt, camera) {
        points.position.copy(camera.position);
        mat.opacity = 0.75 + Math.sin(t * 0.7) * 0.1;
      },
      dispose() {
        geo.dispose();
        mat.dispose();
      },
    };
  }

  if (w === "mist") {
    const group = new THREE.Group();
    const mat = new THREE.SpriteMaterial({ map: glowTexture(), color: mix(set.fog.color, "#ffffff", 0.35), transparent: true, opacity: 0.13, depthWrite: false });
    const sprites: THREE.Sprite[] = [];
    for (let i = 0; i < 12; i++) {
      const s = new THREE.Sprite(mat);
      s.scale.set(16, 5, 1);
      s.position.set((r() - 0.5) * 40, 0.8 + r() * 1.5, -r() * 25 + 4);
      sprites.push(s);
      group.add(s);
    }
    return {
      object: group,
      update(_t, dt) {
        for (const s of sprites) {
          s.position.x += dt * 0.35;
          if (s.position.x > 22) s.position.x = -22;
        }
      },
      dispose() {
        mat.dispose();
      },
    };
  }

  // Point-sprite weather: snow, dust, embers, fireflies.
  const cfg = {
    snow: { n: 800, color: "#ffffff", size: 0.09, additive: false, opacity: 0.85 },
    dust: { n: 360, color: "#d9c7a4", size: 0.05, additive: false, opacity: 0.5 },
    embers: { n: 180, color: "#ff8a3a", size: 0.07, additive: true, opacity: 0.9 },
    fireflies: { n: 70, color: "#d6ff7a", size: 0.12, additive: true, opacity: 0.9 },
  }[w];
  const n = Math.round(cfg.n * q);
  const pos = new Float32Array(n * 3);
  const vel = new Float32Array(n * 3);
  const span = { x: 24, y: w === "fireflies" ? 2.4 : 10, z: 24 };
  for (let i = 0; i < n; i++) {
    pos.set([(r() - 0.5) * span.x, (w === "fireflies" ? 0.3 : 0) + r() * span.y, (r() - 0.5) * span.z], i * 3);
    vel.set([(r() - 0.5) * 0.3, w === "snow" ? -0.6 - r() * 0.5 : w === "embers" ? 0.5 + r() * 0.8 : (r() - 0.5) * 0.1, (r() - 0.5) * 0.3], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    map: glowTexture(),
    color: cfg.color,
    size: cfg.size * 2.2,
    transparent: true,
    opacity: cfg.opacity,
    depthWrite: false,
    blending: cfg.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  const attr = geo.getAttribute("position") as THREE.BufferAttribute;
  return {
    object: points,
    update(t, dt) {
      const arr = attr.array as Float32Array;
      for (let i = 0; i < n; i++) {
        const o = i * 3;
        arr[o] += (vel[o]! + Math.sin(t * 0.8 + i) * 0.15) * dt;
        arr[o + 1] += vel[o + 1]! * dt;
        arr[o + 2] += (vel[o + 2]! + Math.cos(t * 0.6 + i) * 0.12) * dt;
        if (w === "fireflies") arr[o + 1] = 0.3 + ((arr[o + 1]! - 0.3 + span.y) % span.y);
        if (arr[o + 1]! < 0) arr[o + 1] = span.y;
        if (arr[o + 1]! > span.y + 1) arr[o + 1] = 0;
        if (Math.abs(arr[o]!) > span.x / 2) arr[o] = -arr[o]! * 0.98;
        if (Math.abs(arr[o + 2]!) > span.z / 2) arr[o + 2] = -arr[o + 2]! * 0.98;
      }
      attr.needsUpdate = true;
      if (w === "fireflies" || w === "embers") mat.opacity = cfg.opacity * (0.7 + Math.sin(t * 3) * 0.3);
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}


