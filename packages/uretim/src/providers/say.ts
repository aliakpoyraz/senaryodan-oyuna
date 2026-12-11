import { rmSync, statSync, writeFileSync } from "node:fs";
import type { VoiceConfig } from "../config";
import type { VoiceProvider, VoiceRequest, VoiceResult } from "../types";
import { type CommandRunner, runCommand, tempOutBase } from "../util";

export interface SayOptions {
  voices: VoiceConfig;
  runner?: CommandRunner;
  timeoutMs?: number;
}

/** macOS `say` → AIFF → m4a (AAC) with `afconvert`; duration from `afinfo`. Local and free. */
export class SayVoiceProvider implements VoiceProvider {
  readonly name = "say";
  private readonly run: CommandRunner;
  private readonly timeoutMs: number;
  private turkish?: Promise<string[]>;

  constructor(private readonly opts: SayOptions) {
    this.run = opts.runner ?? runCommand;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
  }

  /** Installed Turkish voices, from `say -v ?`. */
  turkishVoices(): Promise<string[]> {
    this.turkish ??= this.run("say", ["-v", "?"], { timeoutMs: 15_000 }).then(({ stdout }) => [
      ...new Set(
        stdout
          .split("\n")
          .map((line) => /^(.+?)\s+(tr[_-]TR)\s+#/.exec(line)?.[1]?.trim())
          .filter((v): v is string => !!v),
      ),
    ]);
    return this.turkish;
  }

  async voiceName(req: VoiceRequest): Promise<string> {
    const installed = await this.turkishVoices();
    if (installed.length === 0) {
      throw new Error("Türkçe say sesi yok. Sistem Ayarları > Erişilebilirlik > Seslendirilmiş İçerik'ten Yelda'yı indirin.");
    }
    const entry = this.entry(req);
    const wanted = [entry?.say, ...this.opts.voices.say.preferred].filter((v): v is string => !!v);
    for (const name of wanted) {
      const found = installed.find((v) => v === name) ?? installed.find((v) => v.startsWith(`${name} (`));
      if (found) return found;
    }
    return installed[0]!;
  }

  private entry(req: VoiceRequest) {
    const v = this.opts.voices;
    if (req.speaker === "narrator") return v.narrator;
    return (req.speaker ? v.profiles[req.speaker] : undefined) ?? v.profiles[req.voice.profile];
  }

  private rate(req: VoiceRequest): number {
    const factor = req.voice.tts?.rate ?? this.entry(req)?.rate ?? 1;
    return Math.round(this.opts.voices.say.baseRate * factor);
  }

  async cacheKey(req: VoiceRequest): Promise<string> {
    return `say|${await this.voiceName(req)}|${this.rate(req)}|m4a`;
  }

  async speak(req: VoiceRequest): Promise<VoiceResult> {
    const voice = await this.voiceName(req);
    const base = req.outBase ?? tempOutBase(req.id);
    const txt = `${base}.say.txt`;
    const aiff = `${base}.say.aiff`;
    const file = `${base}.m4a`;
    try {
      // -f avoids argument parsing surprises for text that starts with "-".
      writeFileSync(txt, req.text, "utf8");
      await this.run("say", ["-v", voice, "-r", String(this.rate(req)), "-o", aiff, "-f", txt], {
        timeoutMs: this.timeoutMs,
      });
      await this.run("afconvert", ["-f", "m4af", "-d", "aac", aiff, file], { timeoutMs: this.timeoutMs });
      if (!statSync(file, { throwIfNoEntry: false })?.size) throw new Error(`say çıktısı boş: ${req.id}`);
      const { stdout } = await this.run("afinfo", [file], { timeoutMs: 15_000 });
      const sec = /estimated duration:\s*([\d.]+)\s*sec/i.exec(stdout)?.[1];
      if (!sec) throw new Error(`afinfo süreyi vermedi: ${req.id}`);
      return { file, durationMs: Math.round(Number(sec) * 1000) };
    } catch (error) {
      rmSync(file, { force: true });
      throw error;
    } finally {
      rmSync(txt, { force: true });
      rmSync(aiff, { force: true });
    }
  }
}
