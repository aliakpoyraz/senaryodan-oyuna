import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
import type { PiperVoice, VoiceConfig } from "../config";
import type { VoiceProvider, VoiceRequest, VoiceResult } from "../types";
import { type CommandRunner, runCommand, tempOutBase, wavDurationMs } from "../util";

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

/**
 * Piper (piper-tts) neural TTS: local, free, Windows/macOS/Linux. Writes WAV
 * (duration from the header); converts to mp3 when ffmpeg is there.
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
    return `piper|${basename(model)}|${speaker ?? 0}|${this.lengthScale(req) ?? 1}|${await this.format()}`;
  }

  async speak(req: VoiceRequest): Promise<VoiceResult> {
    const { model, speaker } = this.voice(req);
    if (!existsSync(model)) throw new Error(`Piper modeli bulunamadı: ${model} (PIPER_MODEL_DIR ya da sesler.json piper.modelDir)`);
    if (!existsSync(`${model}.json`)) throw new Error(`Piper model ayarı yok: ${model}.json (modelin .onnx.json dosyası yanında olmalı)`);
    const format = await this.format();
    const base = req.outBase ?? tempOutBase(req.id);
    const txt = `${base}.piper.txt`;
    const wav = format === "wav" ? `${base}.wav` : `${base}.piper.wav`;
    const file = format === "wav" ? wav : `${base}.mp3`;
    const scale = this.lengthScale(req);
    try {
      // Piper reads the file line by line; one line keeps it a single utterance.
      writeFileSync(txt, `${req.text.replace(/\s+/g, " ").trim()}\n`, "utf8");
      const args = ["-m", model, "-i", txt, "-f", wav];
      if (speaker !== undefined) args.push("-s", String(speaker));
      if (scale !== undefined) args.push("--length_scale", String(scale));
      if (this.opts.voices.piper.cuda) args.push("--cuda");
      await this.run(this.bin, args, { timeoutMs: this.timeoutMs });
      const durationMs = existsSync(wav) ? wavDurationMs(readFileSync(wav)) : 0;
      if (durationMs <= 0) throw new Error(`piper çıktısı boş ya da WAV değil: ${req.id}`);
      if (format === "mp3") {
        await this.run(
          this.opts.ffmpeg || "ffmpeg",
          ["-y", "-loglevel", "error", "-i", wav, "-codec:a", "libmp3lame", "-b:a", "64k", file],
          { timeoutMs: this.timeoutMs },
        );
        if (!statSync(file, { throwIfNoEntry: false })?.size) throw new Error(`ffmpeg mp3 üretmedi: ${req.id}`);
      }
      return { file, durationMs };
    } catch (error) {
      rmSync(file, { force: true });
      throw error;
    } finally {
      rmSync(txt, { force: true });
      if (wav !== file) rmSync(wav, { force: true });
    }
  }
}
