import type { MusicKind, SfxKind, Soundscape } from "@oyun/schema";
import type { VoiceSettings } from "../logic/defaults";
import { hashStr } from "../logic/hash";

/**
 * Everything audible, synthesised with Web Audio: ambience layers per
 * soundscape, generative music, one-shot effects. Audio files from the game
 * (ambience, music, sfx, beat voice) replace the synthesised version.
 * Voice lines use the browser's speech synthesis in Turkish.
 */

export type VoiceMode = "off" | "lines" | "all";

export interface AudioSettings {
  sound: boolean;
  music: number;
  voice: VoiceMode;
}

type Stop = () => void;

interface Layer {
  gain: GainNode;
  stop: Stop;
}

const MUSIC: Record<Exclude<MusicKind, "none">, {
  root: number;
  scale: number[];
  bpm: number;
  prog: number[];
  pad: OscillatorType;
  lead: "pluck" | "bell" | "soft";
  bass: "pulse" | "long" | "drive" | "none";
  perc: boolean;
  bright: number;
}> = {
  calm: { root: 57, scale: [0, 2, 4, 7, 9], bpm: 64, prog: [0, 3, 1, 2], pad: "triangle", lead: "soft", bass: "long", perc: false, bright: 1400 },
  tense: { root: 50, scale: [0, 1, 3, 5, 7, 8, 10], bpm: 96, prog: [0, 0, 5, 1], pad: "sawtooth", lead: "pluck", bass: "pulse", perc: false, bright: 900 },
  dark: { root: 45, scale: [0, 1, 3, 5, 6, 8, 10], bpm: 58, prog: [0, 1, 0, 4], pad: "sawtooth", lead: "bell", bass: "long", perc: false, bright: 600 },
  sad: { root: 53, scale: [0, 2, 3, 5, 7, 8, 10], bpm: 58, prog: [0, 5, 2, 6], pad: "sine", lead: "soft", bass: "long", perc: false, bright: 1200 },
  hopeful: { root: 55, scale: [0, 2, 4, 6, 7, 9, 11], bpm: 84, prog: [0, 4, 5, 3], pad: "triangle", lead: "pluck", bass: "long", perc: false, bright: 2200 },
  mystery: { root: 52, scale: [0, 2, 4, 6, 8, 10], bpm: 70, prog: [0, 1, 3, 2], pad: "triangle", lead: "bell", bass: "long", perc: false, bright: 1100 },
  action: { root: 50, scale: [0, 2, 3, 5, 7, 8, 10], bpm: 132, prog: [0, 5, 3, 4], pad: "sawtooth", lead: "pluck", bass: "drive", perc: true, bright: 1800 },
  wonder: { root: 60, scale: [0, 2, 4, 7, 9, 11], bpm: 76, prog: [0, 3, 4, 2], pad: "triangle", lead: "bell", bass: "long", perc: false, bright: 2600 },
};

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class AudioDirector {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private ambBus!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private voiceBus!: GainNode;
  private reverb!: ConvolverNode;
  private delay!: DelayNode;
  private noise: Record<"white" | "pink" | "brown", AudioBuffer> | null = null;
  private ambience: { key: string; layers: Layer[] } | null = null;
  private music: { key: string; gain: GainNode; stop: Stop; setIntensity(n: number): void } | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private voices: SpeechSynthesisVoice[] = [];
  private speaking: { cancel(): void } | null = null;
  settings: AudioSettings = { sound: true, music: 0.7, voice: "all" };

  constructor(private assetUrl: (id: string) => string | undefined) {
    if ("speechSynthesis" in window) {
      const load = () => (this.voices = speechSynthesis.getVoices());
      load();
      speechSynthesis.addEventListener?.("voiceschanged", load);
    }
  }

  /** Must run inside a user gesture (iOS). */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor();
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 3;
      this.master = ctx.createGain();
      this.master.connect(comp).connect(ctx.destination);
      this.ambBus = this.bus(0.9);
      this.musicBus = this.bus(0.6 * this.settings.music);
      this.sfxBus = this.bus(0.9);
      this.voiceBus = this.bus(1);
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this.impulse(2.8);
      const wet = ctx.createGain();
      wet.gain.value = 0.35;
      this.reverb.connect(wet).connect(this.master);
      this.delay = ctx.createDelay(1);
      this.delay.delayTime.value = 0.36;
      const fb = ctx.createGain();
      fb.gain.value = 0.38;
      this.delay.connect(fb).connect(this.delay);
      const dWet = ctx.createGain();
      dWet.gain.value = 0.3;
      this.delay.connect(dWet).connect(this.master);
      this.noise = { white: this.noiseBuf("white"), pink: this.noiseBuf("pink"), brown: this.noiseBuf("brown") };
      this.applySettings();
    }
    void this.ctx.resume();
    if ("speechSynthesis" in window) {
      // iOS only allows speech after one utterance started from a gesture.
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      speechSynthesis.speak(u);
    }
  }

  applySettings(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.settings.sound ? 0.9 : 0, t, 0.08);
    this.musicBus.gain.setTargetAtTime(0.6 * this.settings.music, t, 0.2);
    if (!this.settings.sound || this.settings.voice === "off") this.stopVoice();
  }

  private bus(level: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.value = level;
    g.connect(this.master);
    return g;
  }

  private noiseBuf(kind: "white" | "pink" | "brown"): AudioBuffer {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === "white") d[i] = w * 0.5;
      else if (kind === "pink") {
        b0 = 0.99765 * b0 + w * 0.099;
        b1 = 0.963 * b1 + w * 0.2965;
        b2 = 0.57 * b2 + w * 1.0527;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.12;
      } else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.2;
      }
    }
    return buf;
  }

  private impulse(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return buf;
  }

  private src(kind: "white" | "pink" | "brown"): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise![kind];
    s.loop = true;
    s.start(this.ctx!.currentTime, Math.random() * 2.5);
    return s;
  }

  private filter(type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
    const f = this.ctx!.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  private lfo(target: AudioParam, rate: number, depth: number, type: OscillatorType = "sine"): OscillatorNode {
    const o = this.ctx!.createOscillator();
    o.type = type;
    o.frequency.value = rate;
    const g = this.ctx!.createGain();
    g.gain.value = depth;
    o.connect(g).connect(target);
    o.start();
    return o;
  }

  private gain(v: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.value = v;
    return g;
  }

  // -------------------------------------------------------------------------
  // Asset files
  // -------------------------------------------------------------------------

  private loadBuffer(id: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(id);
    if (!p) {
      const url = this.assetUrl(id);
      p = url && this.ctx
        ? fetch(url)
            .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
            .then((b) => this.ctx!.decodeAudioData(b))
            .catch(() => null)
        : Promise.resolve(null);
      this.buffers.set(id, p);
    }
    return p;
  }

  private playBuffer(buf: AudioBuffer, out: AudioNode, loop: boolean): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = buf;
    s.loop = loop;
    s.connect(out);
    s.start();
    return s;
  }

  // -------------------------------------------------------------------------
  // Ambience
  // -------------------------------------------------------------------------

  setAmbience(key: string, scapes: readonly Soundscape[], asset?: string): void {
    if (!this.ctx || this.ambience?.key === key) return;
    const ctx = this.ctx;
    const old = this.ambience;
    if (old) {
      for (const l of old.layers) {
        l.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.8);
        setTimeout(l.stop, 4000);
      }
    }
    const layers: Layer[] = [];
    const fadeIn = (g: GainNode, level: number) => {
      g.gain.value = 0;
      g.gain.setTargetAtTime(level, ctx.currentTime, 0.9);
    };
    if (asset) {
      const g = this.gain(0);
      g.connect(this.ambBus);
      let src: AudioBufferSourceNode | null = null;
      let stopped = false;
      void this.loadBuffer(asset).then((buf) => {
        if (stopped) return;
        if (buf) {
          src = this.playBuffer(buf, g, true);
          fadeIn(g, 0.8);
        } else {
          // File missing: fall back to the synthesised layers.
          for (const s of scapes) {
            const l = this.ambLayer(s);
            if (l) {
              fadeIn(l.gain, 1);
              layers.push(l);
            }
          }
        }
      });
      layers.push({ gain: g, stop: () => ((stopped = true), src?.stop(), g.disconnect()) });
    } else {
      for (const s of scapes) {
        const l = this.ambLayer(s);
        if (l) {
          fadeIn(l.gain, 1);
          layers.push(l);
        }
      }
    }
    this.ambience = { key, layers };
  }

  private ambLayer(kind: Soundscape): Layer | null {
    if (kind === "silence") return null;
    const ctx = this.ctx!;
    const out = this.gain(1);
    out.connect(this.ambBus);
    const nodes: (AudioScheduledSourceNode)[] = [];
    const timers: number[] = [];
    const every = (min: number, max: number, fn: () => void) => {
      const loop = () => {
        fn();
        timers.push(window.setTimeout(loop, (min + Math.random() * (max - min)) * 1000));
      };
      timers.push(window.setTimeout(loop, (min + Math.random() * (max - min)) * 500));
    };
    const noiseThrough = (kind: "white" | "pink" | "brown", chain: AudioNode[], level: number) => {
      const s = this.src(kind);
      nodes.push(s);
      let n: AudioNode = s;
      for (const c of chain) n = n.connect(c);
      const g = this.gain(level);
      n.connect(g).connect(out);
      return g;
    };
    const wind = (level: number) => {
      const bp = this.filter("bandpass", 450, 0.9);
      nodes.push(this.lfo(bp.frequency, 0.07, 260));
      const g = noiseThrough("brown", [bp], level);
      nodes.push(this.lfo(g.gain, 0.11, level * 0.45));
    };
    const rain = (level: number) => {
      noiseThrough("white", [this.filter("highpass", 900), this.filter("lowpass", 7000)], level * 0.32);
      every(0.05, 0.25, () => this.tick(out, 2500 + Math.random() * 3000, 0.02 + Math.random() * 0.03));
    };
    switch (kind) {
      case "wind":
        wind(0.6);
        break;
      case "rain":
        rain(1);
        break;
      case "storm":
        wind(1);
        rain(1.2);
        every(9, 22, () => this.sfx("thunder"));
        break;
      case "sea": {
        const g = noiseThrough("brown", [this.filter("lowpass", 520)], 0.55);
        nodes.push(this.lfo(g.gain, 0.085, 0.35));
        const foam = noiseThrough("white", [this.filter("bandpass", 2600, 0.6)], 0.035);
        nodes.push(this.lfo(foam.gain, 0.085, 0.03));
        break;
      }
      case "river": {
        const g = noiseThrough("pink", [this.filter("bandpass", 1300, 0.5)], 0.5);
        nodes.push(this.lfo(g.gain, 2.7, 0.08));
        break;
      }
      case "city":
        noiseThrough("brown", [this.filter("lowpass", 230)], 0.55);
        every(6, 15, () => this.carPass(out));
        break;
      case "crowd":
        for (const f of [320, 560, 880, 1250]) {
          const g = noiseThrough("pink", [this.filter("bandpass", f, 3.2)], 0.18);
          nodes.push(this.lfo(g.gain, 0.3 + Math.random() * 1.1, 0.12));
        }
        break;
      case "forest":
        wind(0.22);
        every(2, 6, () => this.chirp(out));
        break;
      case "night": {
        noiseThrough("brown", [this.filter("lowpass", 300)], 0.12);
        const o = ctx.createOscillator();
        o.frequency.value = 4300;
        const am = this.gain(0);
        o.connect(am);
        nodes.push(o, this.lfo(am.gain, 28, 0.012, "square"));
        o.start();
        const gate = this.gain(0.6);
        am.connect(gate).connect(out);
        nodes.push(this.lfo(gate.gain, 0.6, 0.6, "square"));
        break;
      }
      case "room": {
        noiseThrough("brown", [this.filter("lowpass", 170)], 0.16);
        const hum = ctx.createOscillator();
        hum.frequency.value = 100;
        const hg = this.gain(0.012);
        hum.connect(hg).connect(out);
        hum.start();
        nodes.push(hum);
        break;
      }
      case "machine": {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = 46;
        const lp = this.filter("lowpass", 170);
        const g = this.gain(0.16);
        o.connect(lp).connect(g).connect(out);
        o.start();
        nodes.push(o, this.lfo(g.gain, 3.1, 0.06));
        noiseThrough("brown", [this.filter("lowpass", 320)], 0.18);
        break;
      }
      case "fire":
        noiseThrough("brown", [this.filter("lowpass", 480)], 0.3);
        every(0.04, 0.35, () => this.tick(out, 1800 + Math.random() * 3000, 0.04 + Math.random() * 0.08));
        break;
    }
    return {
      gain: out,
      stop: () => {
        for (const t of timers) clearTimeout(t);
        timers.length = 0;
        for (const n of nodes) {
          try {
            n.stop();
          } catch {
            /* already stopped */
          }
        }
        out.disconnect();
      },
    };
  }

  private tick(out: AudioNode, freq: number, level: number): void {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noise!.white;
    const f = this.filter("bandpass", freq, 4);
    const g = this.gain(0);
    const t = ctx.currentTime;
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    s.connect(f).connect(g).connect(out);
    s.start(t, Math.random() * 2, 0.05);
  }

  private chirp(out: AudioNode): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;
    const n = 2 + Math.floor(Math.random() * 3);
    const base = 2400 + Math.random() * 1600;
    for (let i = 0; i < n; i++) {
      const t = t0 + i * 0.13;
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(base, t);
      o.frequency.exponentialRampToValueAtTime(base * 1.5, t + 0.07);
      const g = this.gain(0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.1);
    }
  }

  private carPass(out: AudioNode): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = this.noise!.brown;
    const f = this.filter("bandpass", 300, 1.2);
    f.frequency.setValueAtTime(220, t);
    f.frequency.linearRampToValueAtTime(520, t + 2);
    f.frequency.linearRampToValueAtTime(260, t + 4);
    const g = this.gain(0);
    g.gain.linearRampToValueAtTime(0.35, t + 2);
    g.gain.linearRampToValueAtTime(0, t + 4.2);
    s.connect(f).connect(g).connect(out);
    s.start(t, Math.random() * 2, 4.5);
  }

  // -------------------------------------------------------------------------
  // Music
  // -------------------------------------------------------------------------

  setMusic(kind: MusicKind, intensity: number, asset?: string): void {
    if (!this.ctx) return;
    const key = asset ? `a:${asset}` : kind;
    if (this.music?.key === key) {
      this.music.setIntensity(intensity);
      return;
    }
    const ctx = this.ctx;
    if (this.music) {
      const old = this.music;
      old.gain.gain.setTargetAtTime(0, ctx.currentTime, 1.2);
      setTimeout(old.stop, 6000);
      this.music = null;
    }
    if (kind === "none" && !asset) return;
    const gain = this.gain(0);
    gain.connect(this.musicBus);
    gain.gain.setTargetAtTime(1, ctx.currentTime + 0.3, 1.5);

    if (asset) {
      let src: AudioBufferSourceNode | null = null;
      let stopped = false;
      let fallback: Stop | null = null;
      void this.loadBuffer(asset).then((buf) => {
        if (stopped) return;
        if (buf) src = this.playBuffer(buf, gain, true);
        else if (kind !== "none") fallback = this.generative(kind, intensity, gain).stop;
      });
      this.music = {
        key,
        gain,
        stop: () => ((stopped = true), src?.stop(), fallback?.(), gain.disconnect()),
        setIntensity: () => {},
      };
      return;
    }
    const gen = this.generative(kind as Exclude<MusicKind, "none">, intensity, gain);
    this.music = { key, gain, stop: gen.stop, setIntensity: gen.setIntensity };
  }

  private generative(kind: Exclude<MusicKind, "none">, startIntensity: number, out: GainNode) {
    const ctx = this.ctx!;
    const cfg = MUSIC[kind];
    let intensity = Math.min(5, Math.max(1, startIntensity));
    const lp = this.filter("lowpass", cfg.bright);
    lp.connect(out);
    const send = this.gain(0.5);
    lp.connect(send).connect(this.reverb);
    const echo = this.gain(cfg.lead === "bell" || kind === "wonder" ? 0.35 : 0.12);
    lp.connect(echo).connect(this.delay);

    const stepDur = 60 / cfg.bpm / 4;
    let step = 0;
    let next = ctx.currentTime + 0.1;
    const rand = (() => {
      let a = hashStr(kind) >>> 0;
      return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    })();
    const note = (deg: number, octave = 0) => {
      const n = cfg.scale.length;
      const o = Math.floor(deg / n);
      const i = ((deg % n) + n) % n;
      return cfg.root + cfg.scale[i]! + 12 * (o + octave);
    };

    const tone = (midi: number, t: number, dur: number, type: OscillatorType, level: number, attack: number, detune = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = midiHz(midi);
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + attack);
      g.gain.setTargetAtTime(0, t + Math.max(attack, dur - attack), Math.max(0.05, dur * 0.25));
      o.connect(g).connect(lp);
      o.start(t);
      o.stop(t + dur * 1.8 + 1);
    };
    const bell = (midi: number, t: number, level: number) => {
      const c = ctx.createOscillator();
      const m = ctx.createOscillator();
      const mg = ctx.createGain();
      c.frequency.value = midiHz(midi);
      m.frequency.value = midiHz(midi) * 3.5;
      mg.gain.setValueAtTime(midiHz(midi) * 2, t);
      mg.gain.exponentialRampToValueAtTime(1, t + 1.6);
      m.connect(mg).connect(c.frequency);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
      c.connect(g).connect(lp);
      c.start(t);
      m.start(t);
      c.stop(t + 2.7);
      m.stop(t + 2.7);
    };
    const drum = (t: number, type: "kick" | "hat" | "snare") => {
      if (type === "kick") {
        const o = ctx.createOscillator();
        o.frequency.setValueAtTime(130, t);
        o.frequency.exponentialRampToValueAtTime(42, t + 0.13);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.5, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        o.connect(g).connect(out);
        o.start(t);
        o.stop(t + 0.32);
      } else {
        const s = ctx.createBufferSource();
        s.buffer = this.noise!.white;
        const f = this.filter(type === "hat" ? "highpass" : "bandpass", type === "hat" ? 7000 : 1800, 0.9);
        const g = ctx.createGain();
        const len = type === "hat" ? 0.04 : 0.14;
        g.gain.setValueAtTime(type === "hat" ? 0.12 : 0.25, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + len);
        s.connect(f).connect(g).connect(out);
        s.start(t, Math.random() * 2, len + 0.02);
      }
    };

    const schedule = (t: number, s: number) => {
      const bar = Math.floor(s / 16);
      const inBar = s % 16;
      const chordDeg = cfg.prog[bar % cfg.prog.length]!;
      const barDur = stepDur * 16;
      const lvl = 0.05 + intensity * 0.012;
      // Pad: every bar (two bars when calm and slow).
      if (inBar === 0) {
        const triad = [note(chordDeg, -1), note(chordDeg + 2, -1), note(chordDeg + 4, -1)];
        for (const m of triad) {
          tone(m, t, barDur * 1.05, cfg.pad, lvl * (cfg.pad === "sawtooth" ? 0.45 : 0.8), barDur * 0.3, -6);
          if (intensity >= 2) tone(m, t, barDur * 1.05, cfg.pad, lvl * 0.35, barDur * 0.3, 7);
        }
      }
      // Bass.
      if (intensity >= 2) {
        const b = note(chordDeg, -2);
        if (cfg.bass === "long" && inBar === 0) tone(b, t, barDur * 0.9, "sine", 0.14, 0.05);
        if (cfg.bass === "pulse" && inBar % 2 === 0 && intensity >= 3) tone(inBar === 6 || inBar === 14 ? b + 1 : b, t, stepDur * 1.6, "sawtooth", 0.07, 0.01);
        if (cfg.bass === "pulse" && intensity < 3 && inBar % 8 === 0) tone(b, t, stepDur * 6, "sawtooth", 0.06, 0.02);
        if (cfg.bass === "drive") tone(inBar % 4 === 3 ? b + 12 : b, t, stepDur * 0.9, "sawtooth", 0.08, 0.005);
      }
      // Lead.
      const density = [0, 0.06, 0.12, 0.2, 0.3, 0.42][intensity]!;
      const onGrid = cfg.bpm > 100 ? inBar % 2 === 0 : true;
      if (intensity >= 2 && onGrid && rand() < density) {
        const deg = chordDeg + [0, 2, 4, 5, 7][Math.floor(rand() * 5)]!;
        const m = note(deg, cfg.lead === "bell" ? 1 : 0);
        if (cfg.lead === "bell") bell(m, t, 0.06);
        else if (cfg.lead === "pluck") tone(m, t, stepDur * 2.2, "triangle", 0.09, 0.005);
        else tone(m, t, stepDur * 6, "sine", 0.08, 0.08);
      }
      // Tension drone: a high minor second that thickens with intensity.
      if ((kind === "tense" || kind === "dark") && inBar === 0 && intensity >= 3 && bar % 2 === 0) {
        tone(note(0, 2), t, barDur * 2, "sine", 0.02 * intensity, barDur * 0.6);
        tone(note(0, 2) + 1, t, barDur * 2, "sine", 0.015 * intensity, barDur * 0.8);
      }
      // Heartbeat-like low pulse for tension.
      if (kind === "tense" && intensity >= 4 && (inBar === 0 || inBar === 3)) drum(t, "kick");
      if (cfg.perc && intensity >= 3) {
        if (inBar % 4 === 0) drum(t, "kick");
        if (inBar % 8 === 4) drum(t, "snare");
        if (intensity >= 4 && inBar % 2 === 1) drum(t, "hat");
      }
    };

    const timer = window.setInterval(() => {
      while (next < ctx.currentTime + 0.4) {
        schedule(next, step);
        step++;
        next += stepDur * (1 + (5 - intensity) * 0.01);
      }
    }, 100);

    return {
      stop: () => {
        clearInterval(timer);
        lp.disconnect();
      },
      setIntensity: (n: number) => {
        intensity = Math.min(5, Math.max(1, n));
        lp.frequency.setTargetAtTime(cfg.bright * (0.6 + intensity * 0.12), ctx.currentTime, 1);
      },
    };
  }

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------

  sfx(kind: SfxKind, asset?: string): void {
    if (!this.ctx) return;
    if (asset) {
      void this.loadBuffer(asset).then((buf) => {
        if (buf) this.playBuffer(buf, this.sfxBus, false);
        else this.synth(kind);
      });
      return;
    }
    this.synth(kind);
  }

  private burst(t: number, opts: { kind?: "white" | "pink" | "brown"; type: BiquadFilterType; freq: number; endFreq?: number; q?: number; level: number; attack?: number; dur: number; out?: AudioNode; reverb?: number }): void {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noise![opts.kind ?? "white"];
    const f = this.filter(opts.type, opts.freq, opts.q ?? 0.8);
    if (opts.endFreq) f.frequency.exponentialRampToValueAtTime(opts.endFreq, t + opts.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(opts.level, t + (opts.attack ?? 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    s.connect(f).connect(g).connect(opts.out ?? this.sfxBus);
    if (opts.reverb) {
      const r = this.gain(opts.reverb);
      g.connect(r).connect(this.reverb);
    }
    s.start(t, Math.random() * 2, opts.dur + 0.05);
  }

  private osc(t: number, opts: { type?: OscillatorType; freq: number; endFreq?: number; level: number; attack?: number; dur: number; reverb?: number }): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = opts.type ?? "sine";
    o.frequency.setValueAtTime(opts.freq, t);
    if (opts.endFreq) o.frequency.exponentialRampToValueAtTime(opts.endFreq, t + opts.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(opts.level, t + (opts.attack ?? 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    o.connect(g).connect(this.sfxBus);
    if (opts.reverb) {
      const r = this.gain(opts.reverb);
      g.connect(r).connect(this.reverb);
    }
    o.start(t);
    o.stop(t + opts.dur + 0.05);
  }

  private synth(kind: SfxKind): void {
    const t = this.ctx!.currentTime + 0.02;
    switch (kind) {
      case "impact":
        this.osc(t, { freq: 110, endFreq: 38, level: 0.8, dur: 0.6 });
        this.burst(t, { kind: "brown", type: "lowpass", freq: 900, endFreq: 120, level: 0.9, dur: 0.5, reverb: 0.4 });
        break;
      case "door":
        this.osc(t, { type: "sawtooth", freq: 180, endFreq: 140, level: 0.04, attack: 0.15, dur: 0.7 });
        this.burst(t + 0.65, { kind: "brown", type: "lowpass", freq: 400, level: 0.8, dur: 0.35, reverb: 0.5 });
        break;
      case "footsteps":
        for (let i = 0; i < 6; i++) this.burst(t + i * 0.42 + Math.random() * 0.04, { kind: "brown", type: "bandpass", freq: 260 + Math.random() * 120, q: 1.4, level: 0.55 - i * 0.05, dur: 0.12 });
        break;
      case "heartbeat":
        for (let i = 0; i < 3; i++) {
          this.osc(t + i * 0.85, { freq: 62, endFreq: 40, level: 0.9, dur: 0.18 });
          this.osc(t + i * 0.85 + 0.22, { freq: 55, endFreq: 36, level: 0.6, dur: 0.2 });
        }
        break;
      case "whoosh":
        this.burst(t, { type: "bandpass", freq: 300, endFreq: 2400, q: 1.6, level: 0.5, attack: 0.25, dur: 0.6 });
        break;
      case "glass":
        this.burst(t, { type: "highpass", freq: 4000, level: 0.5, dur: 0.12 });
        for (const f of [2637, 3520, 4186, 5274]) this.osc(t + Math.random() * 0.05, { freq: f * (0.98 + Math.random() * 0.04), level: 0.06, dur: 0.9 + Math.random() * 0.6, reverb: 0.4 });
        break;
      case "bell":
        for (const [f, l] of [[523, 0.25], [1046, 0.1], [1318, 0.07], [1830, 0.05]] as const) this.osc(t, { freq: f, level: l, dur: 3.2, reverb: 0.6 });
        break;
      case "thunder":
        this.burst(t, { kind: "brown", type: "lowpass", freq: 900, endFreq: 80, level: 1, attack: 0.05, dur: 3.5, reverb: 0.6 });
        this.burst(t + 0.3, { kind: "brown", type: "lowpass", freq: 300, level: 0.8, attack: 0.4, dur: 4 });
        break;
      case "phone":
        for (let ring = 0; ring < 2; ring++) {
          for (let i = 0; i < 16; i++) {
            const tt = t + ring * 2.2 + i * 0.05;
            this.osc(tt, { type: "square", freq: i % 2 ? 1280 : 1460, level: 0.04, dur: 0.05 });
          }
        }
        break;
      case "click":
        this.burst(t, { type: "highpass", freq: 2500, level: 0.5, dur: 0.025 });
        break;
      case "alarm":
        for (let i = 0; i < 6; i++) this.osc(t + i * 0.3, { type: "square", freq: i % 2 ? 640 : 860, level: 0.06, attack: 0.01, dur: 0.28 });
        break;
      case "paper":
        for (let i = 0; i < 5; i++) this.burst(t + i * 0.07 + Math.random() * 0.03, { type: "highpass", freq: 3000 + Math.random() * 2000, level: 0.18, dur: 0.06 });
        break;
      case "engine":
        this.osc(t, { type: "sawtooth", freq: 36, endFreq: 70, level: 0.12, attack: 0.4, dur: 2.4 });
        this.burst(t, { kind: "brown", type: "lowpass", freq: 200, endFreq: 500, level: 0.6, attack: 0.5, dur: 2.4 });
        break;
      case "burner":
        this.burst(t, { type: "highpass", freq: 3000, level: 0.4, dur: 0.03 });
        this.burst(t + 0.05, { type: "bandpass", freq: 900, q: 0.4, level: 0.25, attack: 0.3, dur: 1.6 });
        break;
      case "splash":
        this.burst(t, { type: "lowpass", freq: 4000, endFreq: 300, level: 0.8, dur: 0.7, reverb: 0.3 });
        for (let i = 0; i < 4; i++) this.osc(t + 0.2 + Math.random() * 0.5, { freq: 900 + Math.random() * 900, endFreq: 1800, level: 0.05, dur: 0.06 });
        break;
      case "crowd_gasp":
        for (const f of [500, 800, 1150]) this.burst(t + Math.random() * 0.08, { kind: "pink", type: "bandpass", freq: f, q: 3, level: 0.5, attack: 0.12, dur: 0.75 });
        break;
      case "shot":
        this.burst(t, { type: "lowpass", freq: 6000, endFreq: 500, level: 1, dur: 0.25, reverb: 0.8 });
        this.osc(t, { freq: 140, endFreq: 40, level: 0.9, dur: 0.3 });
        break;
      case "wind_gust":
        this.burst(t, { kind: "brown", type: "bandpass", freq: 300, endFreq: 900, q: 0.9, level: 0.7, attack: 0.9, dur: 2.2 });
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Voice
  // -------------------------------------------------------------------------

  private pickVoice(seed: string | null): SpeechSynthesisVoice | undefined {
    const tr = this.voices.filter((v) => v.lang.toLowerCase().startsWith("tr"));
    if (tr.length === 0) return undefined;
    if (!seed) return tr[0];
    return tr[hashStr(seed) % tr.length];
  }

  /** Loads a voice file before its line comes, so that voice and picture start together. */
  prepare(asset: string): void {
    if (this.ctx && this.settings.sound && this.settings.voice !== "off") void this.loadBuffer(asset);
  }

  /**
   * Speaks one beat. Resolves when it ends or is cancelled. `speaker` null is
   * the narrator.
   */
  speak(text: string, speaker: string | null, settings: VoiceSettings, asset?: string): Promise<void> {
    this.stopVoice();
    if (!this.settings.sound || this.settings.voice === "off") return Promise.resolve();
    if (this.settings.voice === "lines" && !speaker && !asset) return Promise.resolve();
    this.duck(true);
    return new Promise<void>((done) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        this.duck(false);
        this.speaking = null;
        done();
      };
      if (asset && this.ctx) {
        let src: AudioBufferSourceNode | null = null;
        this.speaking = { cancel: () => (src?.stop(), finish()) };
        void this.loadBuffer(asset).then((buf) => {
          if (finished) return;
          if (buf) {
            src = this.playBuffer(buf, this.voiceBus, false);
            src.onended = finish;
          } else this.tts(text, speaker, settings, finish);
        });
        return;
      }
      this.tts(text, speaker, settings, finish);
    });
  }

  private tts(text: string, speaker: string | null, settings: VoiceSettings, finish: () => void): void {
    if (!("speechSynthesis" in window)) return finish();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "tr-TR";
    const voice = this.pickVoice(speaker);
    if (voice) u.voice = voice;
    u.pitch = settings.pitch;
    u.rate = settings.rate;
    u.volume = 1;
    u.onend = finish;
    u.onerror = finish;
    // Safari sometimes never fires onend.
    const guard = window.setTimeout(finish, 2500 + text.length * 110 / settings.rate);
    this.speaking = {
      cancel: () => {
        clearTimeout(guard);
        speechSynthesis.cancel();
        finish();
      },
    };
    speechSynthesis.speak(u);
  }

  stopVoice(): void {
    this.speaking?.cancel();
    this.speaking = null;
  }

  private duck(on: boolean): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(0.6 * this.settings.music * (on ? 0.5 : 1), t, 0.25);
    this.ambBus.gain.setTargetAtTime(on ? 0.6 : 0.9, t, 0.25);
  }
}
