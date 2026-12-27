import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { VoiceConfig } from "../config";
import type { VoiceCast, VoiceProvider, VoiceRequest, VoiceResult } from "../types";
import { expectOk, fetchWithTimeout, mp3DurationMs, seedFrom, sha256, sleep, tempOutBase } from "../util";

export interface ElevenLabsOptions {
  apiKey: string;
  voices: VoiceConfig;
  /** Default https://api.elevenlabs.io (ELEVENLABS_API_URL). */
  baseUrl?: string;
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
}

/** Designed voices of one game: `<gameDir>/assets/elevenlabs-sesler.json`. */
export const DESIGNED_VOICES = "assets/elevenlabs-sesler.json";

interface DesignedVoice {
  /** The prompt it was designed from; a new prompt designs a new voice. */
  design: string;
  model: string;
  voiceId: string;
}

interface DesignedFile {
  version: 1;
  voices: Record<string, DesignedVoice>;
}

/** Voice Design wants 100-1000 characters of sample text; the speaker's own lines work best. */
function sampleText(samples: string[]): string | undefined {
  let text = "";
  for (const line of samples) {
    const next = text ? `${text} ${line}` : line;
    if (next.length > 1000) break;
    text = next;
    if (text.length >= 400) break;
  }
  return text.length >= 100 ? text : undefined;
}

/**
 * ElevenLabs text-to-speech: POST /v1/text-to-speech/{voice_id}, Eleven v4 by default, mp3.
 * Speakers without a voice id get one from Voice Design (`voice.design`), once per game.
 */
export class ElevenLabsVoiceProvider implements VoiceProvider {
  readonly name = "elevenlabs";
  private readonly baseUrl: string;
  /** Speaker → designed voice id, filled by `prepare`. */
  private readonly designed = new Map<string, string>();

  constructor(private readonly opts: ElevenLabsOptions) {
    if (!opts.apiKey) throw new Error("ELEVENLABS_API_KEY tanımlı değil.");
    this.baseUrl = (opts.baseUrl ?? "https://api.elevenlabs.io").replace(/\/+$/, "");
  }

  /** A voice id set by hand: providerVoice → narrator entry → profile map (character id, then profile text). */
  private configured(speaker: string | undefined, voice: VoiceRequest["voice"]): string | undefined {
    const v = this.opts.voices;
    const nonEmpty = (s: string | undefined) => (s && s.trim() ? s.trim() : undefined);
    return (
      nonEmpty(voice.providerVoice) ??
      (speaker === "narrator" ? nonEmpty(v.narrator.elevenlabs) : undefined) ??
      nonEmpty(speaker ? v.profiles[speaker]?.elevenlabs : undefined) ??
      nonEmpty(v.profiles[voice.profile]?.elevenlabs)
    );
  }

  /** Set by hand → designed for this game → default. */
  voiceId(req: VoiceRequest): string {
    const nonEmpty = (s: string | undefined) => (s && s.trim() ? s.trim() : undefined);
    const id =
      this.configured(req.speaker, req.voice) ??
      (req.speaker ? this.designed.get(req.speaker) : undefined) ??
      nonEmpty(this.opts.voices.elevenlabs.defaultVoice);
    if (!id) {
      throw new Error(
        `ElevenLabs ses kimliği yok (${req.speaker ?? req.voice.profile}). Ses planına İngilizce ses tarifi (design) yazılmalı ya da karaktere voice.providerVoice verilmeli ya da $KITAP_STUDIO/uretim/sesler.json'a eklenmeli.`,
      );
    }
    return id;
  }

  /**
   * Designs a voice for every speaker that has a `design` prompt and no voice id, unless this
   * game already has one for the same prompt. One design + one save call each; credits once.
   */
  async prepare(cast: VoiceCast[], gameDir: string): Promise<void> {
    const cfg = this.opts.voices.elevenlabs;
    if (!cfg.design) return;
    const file = join(gameDir, DESIGNED_VOICES);
    const store = this.readStore(file);
    for (const entry of cast) {
      const design = entry.voice.design?.trim();
      if (!design || this.configured(entry.speaker, entry.voice)) continue;
      const kept = store.voices[entry.speaker];
      if (kept && kept.design === design && kept.model === cfg.designModel) {
        this.designed.set(entry.speaker, kept.voiceId);
        continue;
      }
      const voiceId = await this.design(entry, design, cfg.designModel, gameDir);
      store.voices[entry.speaker] = { design, model: cfg.designModel, voiceId };
      this.designed.set(entry.speaker, voiceId);
      // Saved after every voice: a failure later does not pay for the earlier ones again.
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, `${JSON.stringify(store, null, 2)}\n`);
      renameSync(`${file}.tmp`, file);
    }
  }

  private readStore(file: string): DesignedFile {
    if (!existsSync(file)) return { version: 1, voices: {} };
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as DesignedFile;
      return parsed?.version === 1 && parsed.voices ? parsed : { version: 1, voices: {} };
    } catch {
      return { version: 1, voices: {} };
    }
  }

  private async design(entry: VoiceCast, design: string, model: string, gameDir: string): Promise<string> {
    const text = sampleText(entry.samples);
    const res = await this.post(
      "/v1/text-to-voice/design",
      {
        voice_description: design,
        model_id: model,
        ...(text ? { text } : { auto_generate_text: true }),
        seed: seedFrom(`ses/${entry.speaker}`) & 0x7fffffff, // ElevenLabs accepts at most 2^31 - 1
      },
      `ElevenLabs ses tasarımı (${entry.speaker})`,
    );
    const body = (await res.json()) as { previews?: { generated_voice_id?: string }[] };
    const generated = body.previews?.find((p) => p.generated_voice_id)?.generated_voice_id;
    if (!generated) throw new Error(`ElevenLabs ses tasarımı önizleme döndürmedi (${entry.speaker})`);
    const game = basename(dirname(gameDir)) || basename(gameDir);
    const saved = await this.post(
      "/v1/text-to-voice",
      {
        voice_name: `${game}-${entry.speaker}`.slice(0, 100),
        voice_description: design,
        generated_voice_id: generated,
        labels: { oyun: game.slice(0, 50), konusan: entry.speaker },
      },
      `ElevenLabs ses kaydı (${entry.speaker})`,
    );
    const voice = (await saved.json()) as { voice_id?: string };
    if (!voice.voice_id) throw new Error(`ElevenLabs tasarlanan sesi kaydetmedi (${entry.speaker})`);
    return voice.voice_id;
  }

  /** POST with retries on 409 (a design still running), 429 and 5xx. */
  private async post(path: string, payload: unknown, label: string, accept = "application/json"): Promise<Response> {
    const retries = this.opts.retries ?? 2;
    let res: Response | undefined;
    for (let attempt = 0; ; attempt++) {
      res = await fetchWithTimeout(
        `${this.baseUrl}${path}`,
        { method: "POST", headers: { "xi-api-key": this.opts.apiKey, "content-type": "application/json", accept }, body: JSON.stringify(payload) },
        this.opts.timeoutMs ?? 120_000,
      );
      const retryable = res.status === 409 || res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= retries) break;
      await res.body?.cancel();
      await sleep((this.opts.retryDelayMs ?? 1500) * (attempt + 1));
    }
    await expectOk(res, label);
    return res;
  }

  /** ElevenLabs accepts speed 0.7–1.2; only sent when the character asks for a non-default rate. */
  private speed(req: VoiceRequest): number | undefined {
    const rate = req.voice.tts?.rate;
    if (rate === undefined || rate === 1) return undefined;
    return Math.min(1.2, Math.max(0.7, rate));
  }

  private ext(): string {
    const codec = this.opts.voices.elevenlabs.outputFormat.split("_")[0];
    return codec === "mp3" ? ".mp3" : `.${codec}`;
  }

  /** Audio tags go in front of the text; only v3/v4 models read them, older ones would say them. */
  private text(req: VoiceRequest): string {
    const tags = /^eleven_v[34]/.test(this.opts.voices.elevenlabs.model) ? req.tag?.trim() : undefined;
    return tags ? `${tags} ${req.text}` : req.text;
  }

  cacheKey(req: VoiceRequest): string {
    const { model, outputFormat } = this.opts.voices.elevenlabs;
    const tag = this.text(req) === req.text ? "" : `|${sha256(this.text(req)).slice(0, 12)}`;
    return `elevenlabs|${this.voiceId(req)}|${model}|${outputFormat}|${this.speed(req) ?? 1}${tag}`;
  }

  async speak(req: VoiceRequest): Promise<VoiceResult> {
    const { model, outputFormat } = this.opts.voices.elevenlabs;
    const speed = this.speed(req);
    const res = await this.post(
      `/v1/text-to-speech/${encodeURIComponent(this.voiceId(req))}?output_format=${encodeURIComponent(outputFormat)}`,
      { text: this.text(req), model_id: model, ...(speed ? { voice_settings: { speed } } : {}) },
      `ElevenLabs (${req.id})`,
      "audio/mpeg",
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0) throw new Error(`ElevenLabs boş ses döndürdü: ${req.id}`);
    const file = `${req.outBase ?? tempOutBase(req.id)}${this.ext()}`;
    writeFileSync(file, bytes);
    const durationMs = this.ext() === ".mp3" ? mp3DurationMs(bytes) : 0;
    if (durationMs <= 0) {
      rmSync(file, { force: true });
      throw new Error(`ElevenLabs sesinin süresi okunamadı: ${req.id}`);
    }
    return { file, durationMs };
  }
}
