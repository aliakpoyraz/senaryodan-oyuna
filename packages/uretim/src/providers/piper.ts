import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
import type { PiperVoice, VoiceConfig } from "../config";
import type { VoiceProvider, VoiceRequest, VoiceResult } from "../types";

/** Loudness target for every Piper line (EBU R128-style, true peak below clipping). */
const LOUDNORM = "loudnorm=I=-16:TP=-1.5:LRA=11";
import { type CommandRunner, runCommand, tempOutBase, wavDurationMs, wavSampleRate } from "../util";

export interface PiperOptions {
  voices: VoiceConfig;
  /** Folder that relative model paths and `piper.modelDir` resolve against (the studio `uretim/` folder). */
  configDir: string;
  /** PIPER_MODEL_DIR; overrides `piper.modelDir` in sesler.json. */
  modelDir?: string;
  /** PIPER_BIN; default `piper` (`piper.exe` on Windows is found through PATH). */
  bin?: string;
  /** Default `ffmpeg`; only used to turn the WAV into mp3 when it is available. */
  ffmpeg?: string;
  runner?: CommandRunner;
  timeoutMs?: number;
}

interface ResolvedVoice {
  /** Absolute path of the `.onnx` model. */
  model: string;
  speaker?: number;
}

/** Pitch factors this close to 1 are left alone. */
const PITCH_EPSILON = 0.02;

/**
 * Piper (piper-tts) neural TTS: local, free, Windows/macOS/Linux. Writes WAV
 * (duration from the header); converts to mp3 when ffmpeg is there.
 *
 * The Turkish Piper voices are all male, so with ffmpeg each line is also shifted to the
 * character's `voice.tts.pitch` (or the profile's `pitch`): 1.25 lifts a male voice about four
 * semitones, enough to tell a woman or a child apart. Duration stays the same.
 */
export class PiperVoiceProvider implements VoiceProvider {
  readonly name = "piper";
  private readonly run: CommandRunner;
  private readonly timeoutMs: number;
  private readonly bin: string;
  private ffmpegFound?: Promise<boolean>;

  constructor(private readonly opts: PiperOptions) {
    this.run = opts.runner ?? runCommand;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.bin = opts.bin || "piper";
  }

  private modelDir(): string {
    const configured = this.opts.voices.piper.modelDir;
    return resolve(this.opts.modelDir || (configured ? resolve(this.opts.configDir, configured) : this.opts.configDir));
  }

  private entry(req: VoiceRequest) {
    const v = this.opts.voices;
    if (req.speaker === "narrator") return v.narrator;
    return (req.speaker ? v.profiles[req.speaker] : undefined) ?? v.profiles[req.voice.profile];
  }

  /** narrator / character id → profile text → `piper.defaultModel`. */
  voice(req: VoiceRequest): ResolvedVoice {
    const v = this.opts.voices;
    const given = (p: string | PiperVoice | undefined) => (typeof p === "string" ? (p.trim() ? { model: p.trim() } : undefined) : p);
    const chosen =
      (req.speaker === "narrator" ? given(v.narrator.piper) : undefined) ??
      given(req.speaker ? v.profiles[req.speaker]?.piper : undefined) ??
      given(v.profiles[req.voice.profile]?.piper) ??
      given(v.piper.defaultModel);
    if (!chosen) {
      throw new Error(
        `Piper modeli yok (${req.speaker ?? req.voice.profile}). $KITAP_STUDIO/uretim/sesler.json'da narrator.piper, profiles.<kimlik>.piper ya da piper.defaultModel verin.`,
      );
    }
    let model = isAbsolute(chosen.model) ? chosen.model : resolve(this.modelDir(), chosen.model);
    if (!model.toLowerCase().endsWith(".onnx")) model += ".onnx";
    return { model, ...(chosen.speaker !== undefined ? { speaker: chosen.speaker } : {}) };
  }

  /** Piper's `--length_scale` is phoneme duration: rate 1.25 → 0.8. Undefined keeps the model's default. */
  lengthScale(req: VoiceRequest): number | undefined {
    const rate = req.voice.tts?.rate ?? this.entry(req)?.rate ?? 1;
    if (rate === 1) return undefined;
    return Math.round((1 / Math.min(2, Math.max(0.5, rate))) * 1000) / 1000;
  }

  /** Frequency factor for the line, clamped to 0.75-1.35 (beyond that Piper's voice breaks up). */
  pitch(req: VoiceRequest): number {
    const raw = this.entry(req)?.pitch ?? req.voice.tts?.pitch ?? 1;
    const p = Math.min(1.35, Math.max(0.75, raw));
    return Math.abs(p - 1) < PITCH_EPSILON ? 1 : Math.round(p * 100) / 100;
  }

  /** The pitch that will really be applied: without ffmpeg there is no shifting. */
  private async appliedPitch(req: VoiceRequest): Promise<number> {
    const p = this.pitch(req);
    return p !== 1 && (await this.hasFfmpeg()) ? p : 1;
  }

  /** Whether `ffmpeg -version` runs; asked once. */
  hasFfmpeg(): Promise<boolean> {
    this.ffmpegFound ??= this.run(this.opts.ffmpeg || "ffmpeg", ["-version"], { timeoutMs: 15_000 }).then(
      () => true,
      () => false,
    );
    return this.ffmpegFound;
  }

  async format(): Promise<"wav" | "mp3"> {
    const wanted = this.opts.voices.piper.output;
    if (wanted === "wav") return "wav";
    const ffmpeg = await this.hasFfmpeg();
    if (wanted === "mp3" && !ffmpeg) throw new Error("sesler.json piper.output \"mp3\" ama ffmpeg bulunamadı; \"auto\" ya da \"wav\" verin.");
    return ffmpeg ? "mp3" : "wav";
  }

  async cacheKey(req: VoiceRequest): Promise<string> {
    const { model, speaker } = this.voice(req);
    const format = await this.format();
    // "ln": made with loudness normalisation (older cached files without it are made again).
    return `piper|${basename(model)}|${speaker ?? 0}|${this.lengthScale(req) ?? 1}|${format}|p${await this.appliedPitch(req)}${format === "mp3" ? "|ln" : ""}`;
  }

  async speak(req: VoiceRequest): Promise<VoiceResult> {
    const { model, speaker } = this.voice(req);
    if (!existsSync(model)) throw new Error(`Piper modeli bulunamadı: ${model} (PIPER_MODEL_DIR ya da sesler.json piper.modelDir)`);
    if (!existsSync(`${model}.json`)) throw new Error(`Piper model ayarı yok: ${model}.json (modelin .onnx.json dosyası yanında olmalı)`);
    const format = await this.format();
    const pitch = await this.appliedPitch(req);
    const base = req.outBase ?? tempOutBase(req.id);
    const txt = `${base}.piper.txt`;
    const raw = `${base}.piper.wav`;
    const file = `${base}.${format}`;
    const scale = this.lengthScale(req);
    try {
      // Piper reads the file line by line; one line keeps it a single utterance.
      writeFileSync(txt, `${req.text.replace(/\s+/g, " ").trim()}\n`, "utf8");
      const args = ["-m", model, "-i", txt, "-f", raw];
      if (speaker !== undefined) args.push("-s", String(speaker));
      if (scale !== undefined) args.push("--length_scale", String(scale));
      if (this.opts.voices.piper.cuda) args.push("--cuda");
      await this.run(this.bin, args, { timeoutMs: this.timeoutMs });
      const bytes = existsSync(raw) ? readFileSync(raw) : new Uint8Array();
      const durationMs = wavDurationMs(bytes);
      if (durationMs <= 0) throw new Error(`piper çıktısı boş ya da WAV değil: ${req.id}`);
      if (format === "wav" && pitch === 1) {
        writeFileSync(file, bytes);
      } else {
        const ff = ["-y", "-loglevel", "error", "-i", raw];
        const rate = wavSampleRate(bytes) || 22050;
        const filters: string[] = [];
        if (pitch !== 1) {
          // Raise the sample rate (pitch and speed up), resample back, slow down again: same length.
          filters.push(`asetrate=${Math.round(rate * pitch)}`, `aresample=${rate}`, `atempo=${Math.round((1 / pitch) * 10000) / 10000}`);
        }
        // Every voice at the same loudness: the narrator came out ~4 dB louder than the characters and peaked at 0 dB.
        filters.push(LOUDNORM, `aresample=${rate}`);
        ff.push("-af", filters.join(","));
        ff.push(...(format === "mp3" ? ["-codec:a", "libmp3lame", "-b:a", "64k"] : []), file);
        await this.run(this.opts.ffmpeg || "ffmpeg", ff, { timeoutMs: this.timeoutMs });
        if (!statSync(file, { throwIfNoEntry: false })?.size) throw new Error(`ffmpeg ${format} üretmedi: ${req.id}`);
      }
      return { file, durationMs };
    } catch (error) {
      rmSync(file, { force: true });
      throw error;
    } finally {
      rmSync(txt, { force: true });
      rmSync(raw, { force: true });
    }
  }
}
