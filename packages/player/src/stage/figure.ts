import * as THREE from "three";
import type { Look } from "@oyun/schema";
import { mix } from "../logic/hash";
import { blobShadowTexture } from "./geo";

/**
 * A stylised low-poly figure from a Look: a few primitives, flat shaded.
 * Animated in place (breathing, idle sway, nodding while speaking).
 */

const materials = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: string): THREE.MeshStandardMaterial {
  let m = materials.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.82, metalness: 0.02 });
    materials.set(color, m);
  }
  return m;
}

function mesh(geo: THREE.BufferGeometry, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat(color));
  m.position.set(x, y, z);
  return m;
}

export class Figure {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly head = new THREE.Group();
  private torso: THREE.Object3D;
  private armL: THREE.Object3D;
  private armR: THREE.Object3D;
  private phase: number;
  speaking = false;
  /** Height of the eyes above the ground, for close framing. */
  readonly eyeY: number;
  facing = 0;

  constructor(
    readonly id: string,
    look: Look,
    seed: number,
  ) {
    this.phase = (seed % 1000) / 160;
    const h = look.height === "tall" ? 1.08 : look.height === "short" ? 0.9 : 1;
    const w = look.build === "broad" ? 1.2 : look.build === "slim" ? 0.86 : 1;
    const dark = mix(look.bottom, "#000000", 0.45);

    // Legs and shoes.
    for (const side of [-1, 1]) {
      const leg = mesh(new THREE.CylinderGeometry(0.07 * w, 0.06 * w, 0.8, 6), look.bottom, side * 0.1 * w, 0.42, 0);
      this.body.add(leg);
      this.body.add(mesh(new THREE.BoxGeometry(0.12, 0.08, 0.24), "#1c1b1a", side * 0.1 * w, 0.04, 0.04));
    }

    // Torso.
    const torso = mesh(new THREE.CapsuleGeometry(0.19, 0.4, 2, 8), look.top, 0, 1.12, 0);
    torso.scale.set(w, 1, 0.72 * w);
    this.torso = torso;
    this.body.add(torso);
    this.body.add(mesh(new THREE.CylinderGeometry(0.17 * w, 0.17 * w, 0.12, 8), dark, 0, 0.84, 0));
    if (look.accessory === "coat") {
      const coat = mesh(new THREE.CylinderGeometry(0.22 * w, 0.31 * w, 0.95, 8), look.top, 0, 0.95, 0);
      coat.scale.z = 0.8;
      this.body.add(coat);
      this.body.add(mesh(new THREE.BoxGeometry(0.06, 0.8, 0.02), mix(look.top, "#000000", 0.35), 0, 0.98, 0.215 * w));
    }

    // Arms.
    const arm = (side: number) => {
      const g = new THREE.Group();
      g.position.set(side * 0.27 * w, 1.36, 0);
      const sleeve = mesh(new THREE.CapsuleGeometry(0.055 * w, 0.46, 2, 6), look.top, 0, -0.26, 0);
      g.add(sleeve);
      g.add(mesh(new THREE.IcosahedronGeometry(0.055, 0), look.skin, 0, -0.55, 0.01));
      g.rotation.z = side * 0.08;
      this.body.add(g);
      return g;
    };
    this.armL = arm(-1);
    this.armR = arm(1);

    // Neck and head.
    this.body.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 6), look.skin, 0, 1.47, 0));
    this.head.position.set(0, 1.62, 0);
    const skull = mesh(new THREE.IcosahedronGeometry(0.135, 1), look.skin);
    skull.scale.set(0.94, 1.1, 1);
    this.head.add(skull);
    for (const side of [-1, 1]) {
      this.head.add(mesh(new THREE.BoxGeometry(0.026, 0.02, 0.01), "#17130f", side * 0.046, 0.015, 0.125));
    }
    this.head.add(mesh(new THREE.BoxGeometry(0.02, 0.04, 0.03), mix(look.skin, "#000000", 0.12), 0, -0.02, 0.135));
    this.addHair(look);
    this.addAccessory(look, w);
    this.body.add(this.head);

    this.body.scale.setScalar(h);
    this.eyeY = 1.635 * h;
    this.root.add(this.body);

    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9 * w, 0.9 * w),
      new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.012;
    shadow.renderOrder = 1;
    this.root.add(shadow);
  }

  private addHair(look: Look): void {
    const cap = (scale = 1) => {
      const m = mesh(new THREE.SphereGeometry(0.145 * scale, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), look.hair, 0, 0.02, -0.01);
      m.scale.set(0.98, 1.1, 1.04);
      m.rotation.x = -0.5; // pushed back: the forehead and eyes stay clear
      m.position.z = -0.03;
      return m;
    };
    switch (look.hairStyle) {
      case "short":
        this.head.add(cap());
        break;
      case "long": {
        this.head.add(cap());
        const back = mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.36, 7), look.hair, 0, -0.14, -0.06);
        back.scale.z = 0.7;
        this.head.add(back);
        break;
      }
      case "bun":
        this.head.add(cap());
        this.head.add(mesh(new THREE.IcosahedronGeometry(0.065, 0), look.hair, 0, 0.11, -0.12));
        break;
      case "curly": {
        const curls = mesh(new THREE.IcosahedronGeometry(0.17, 0), look.hair, 0, 0.05, -0.03);
        curls.scale.set(1, 0.85, 1);
        this.head.add(curls);
        break;
      }
      case "bald":
        this.head.add(mesh(new THREE.BoxGeometry(0.26, 0.05, 0.12), look.hair, 0, -0.01, -0.07));
        break;
      case "hat": {
        const hatC = mix(look.accent, "#000000", 0.45);
        this.head.add(mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.02, 12), hatC, 0, 0.1, 0));
        this.head.add(mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.15, 10), hatC, 0, 0.18, 0));
        break;
      }
      case "hood": {
        const hood = mesh(new THREE.SphereGeometry(0.18, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.62), look.top, 0, 0.0, -0.03);
        hood.rotation.x = -0.25;
        this.head.add(hood);
        break;
      }
    }
  }

  private addAccessory(look: Look, w: number): void {
    switch (look.accessory) {
      case "glasses":
        for (const side of [-1, 1]) this.head.add(mesh(new THREE.BoxGeometry(0.07, 0.04, 0.01), "#101012", side * 0.048, 0.017, 0.132));
        this.head.add(mesh(new THREE.BoxGeometry(0.03, 0.01, 0.01), "#101012", 0, 0.025, 0.134));
        break;
      case "scarf": {
        const ring = mesh(new THREE.TorusGeometry(0.095, 0.045, 5, 10), look.accent, 0, 1.43, 0);
        ring.rotation.x = Math.PI / 2;
        this.body.add(ring);
        const tail = mesh(new THREE.BoxGeometry(0.08, 0.3, 0.035), look.accent, 0.06, 1.27, 0.14 * w);
        tail.rotation.z = 0.12;
        this.body.add(tail);
        break;
      }
      case "bag": {
        this.body.add(mesh(new THREE.BoxGeometry(0.26, 0.21, 0.09), look.accent, 0.27 * w, 0.92, 0.06));
        const strap = mesh(new THREE.BoxGeometry(0.025, 0.72, 0.02), mix(look.accent, "#000000", 0.3), 0.02, 1.2, 0.15 * w);
        strap.rotation.z = 0.62;
        this.body.add(strap);
        break;
      }
      case "cap": {
        const capC = mix(look.accent, "#000000", 0.3);
        this.head.add(mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.07, 10), capC, 0, 0.1, -0.01));
        this.head.add(mesh(new THREE.BoxGeometry(0.2, 0.015, 0.1), capC, 0, 0.075, 0.14));
        break;
      }
      case "beard": {
        const beard = mesh(new THREE.IcosahedronGeometry(0.095, 0), look.hair, 0, -0.08, 0.06);
        beard.scale.set(1.05, 0.85, 0.75);
        this.head.add(beard);
        break;
      }
      case "cane":
        this.body.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.86, 5), "#2a1d14", 0.36 * w, 0.43, 0.05));
        break;
      case "coat":
      case "none":
        break;
    }
  }

  update(t: number, calm: boolean): void {
    const p = t + this.phase;
    const breath = Math.sin(p * 1.6) * (calm ? 0.004 : 0.01);
    this.torso.scale.y = 1 + breath;
    this.head.position.y = 1.62 + breath * 0.6;
    if (!calm) {
      this.body.rotation.z = Math.sin(p * 0.5) * 0.012;
      this.armL.rotation.x = Math.sin(p * 0.7) * 0.03;
      this.armR.rotation.x = -Math.sin(p * 0.65) * 0.03;
    }
    if (this.speaking) {
      this.head.rotation.x = Math.sin(p * 7.5) * 0.035 + 0.02;
      this.head.rotation.y = Math.sin(p * 1.3) * 0.08;
      if (!calm) this.armR.rotation.x = -0.15 - Math.sin(p * 2.2) * 0.12;
    } else {
      this.head.rotation.x *= 0.9;
      this.head.rotation.y = Math.sin(p * 0.37) * 0.05;
    }
    this.root.rotation.y += (this.facing - this.root.rotation.y) * 0.06;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}
