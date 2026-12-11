import { rmSync, writeFileSync } from "node:fs";
import type { VoiceConfig } from "../config";
import type { VoiceProvider, VoiceRequest, VoiceResult } from "../types";
import { expectOk, fetchWithTimeout, mp3DurationMs, sleep, tempOutBase } from "../util";

export interface ElevenLabsOptions {
  apiKey: string;
  voices: VoiceConfig;
  /** Default https://api.elevenlabs.io (ELEVENLABS_API_URL). */
  baseUrl?: string;
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
}

/** ElevenLabs text-to-speech: POST /v1/text-to-speech/{voice_id}, multilingual model, mp3. */
export class ElevenLabsVoiceProvider implements VoiceProvider {
  readonly name = "elevenlabs";
  private readonly baseUrl: string;

  constructor(private readonly opts: ElevenLabsOptions) {
    if (!opts.apiKey) throw new Error("ELEVENLABS_API_KEY tanımlı değil.");
    this.baseUrl = (opts.baseUrl ?? "https://api.elevenlabs.io").replace(/\/+$/, "");
  }

  /** providerVoice → profile map (character id, then profile text) → default. */
  voiceId(req: VoiceRequest): string {
    const v = this.opts.voices;
    const nonEmpty = (s: string | undefined) => (s && s.trim() ? s.trim() : undefined);
    const id =
      nonEmpty(req.voice.providerVoice) ??
      (req.speaker === "narrator" ? nonEmpty(v.narrator.elevenlabs) : undefined) ??
      nonEmpty(req.speaker ? v.profiles[req.speaker]?.elevenlabs : undefined) ??
      nonEmpty(v.profiles[req.voice.profile]?.elevenlabs) ??
      nonEmpty(v.elevenlabs.defaultVoice);
    if (!id) {
      throw new Error(
        `ElevenLabs ses kimliği yok (${req.speaker ?? req.voice.profile}). Karaktere voice.providerVoice verin ya da $KITAP_STUDIO/uretim/sesler.json'a ekleyin.`,
      );
    }
    return id;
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

  cacheKey(req: VoiceRequest): string {
    const { model, outputFormat } = this.opts.voices.elevenlabs;
    return `elevenlabs|${this.voiceId(req)}|${model}|${outputFormat}|${this.speed(req) ?? 1}`;
  }

  async speak(req: VoiceRequest): Promise<VoiceResult> {
    const { model, outputFormat } = this.opts.voices.elevenlabs;
    const url = `${this.baseUrl}/v1/text-to-speech/${encodeURIComponent(this.voiceId(req))}?output_format=${encodeURIComponent(outputFormat)}`;
    const speed = this.speed(req);
    const body = JSON.stringify({ text: req.text, model_id: model, ...(speed ? { voice_settings: { speed } } : {}) });
    const retries = this.opts.retries ?? 2;

    let res: Response | undefined;
    for (let attempt = 0; ; attempt++) {
      res = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: { "xi-api-key": this.opts.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
          body,
        },
        this.opts.timeoutMs ?? 60_000,
      );
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= retries) break;
      await res.body?.cancel();
      await sleep((this.opts.retryDelayMs ?? 1500) * (attempt + 1));
    }
    await expectOk(res, `ElevenLabs (${req.id})`);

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
