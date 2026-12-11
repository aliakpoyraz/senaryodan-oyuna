import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { Game } from "@oyun/schema";
import type { CommandRunner } from "../src";

export interface Recorded {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

export interface FakeServer {
  url: string;
  requests: Recorded[];
  close(): Promise<void>;
}

/** Local HTTP server; the handler sees each request with its full body. */
export async function fakeServer(handler: (req: Recorded, res: ServerResponse) => unknown): Promise<FakeServer> {
  const requests: Recorded[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const rec = { method: req.method ?? "GET", url: req.url ?? "/", headers: req.headers, body: Buffer.concat(chunks) };
      requests.push(rec);
      Promise.resolve(handler(rec, res)).catch((e: unknown) => {
        res.statusCode = 500;
        res.end(String(e));
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

export function json(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Smallest valid-looking PNG: signature + a few bytes, enough for sniffing. */
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake-png")]);

/** `frames` MPEG1 Layer III frames, 128 kbps, 44.1 kHz: 417 bytes and 1152 samples each. */
export function fakeMp3(frames: number): Buffer {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x64]);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
}

export function tempDir(prefix = "uretim-test-"): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export interface FakeSay {
  runner: CommandRunner;
  calls: { cmd: string; args: string[] }[];
}

/**
 * Stands in for `say`, `afconvert` and `afinfo`: writes small files where the
 * real tools would and reports a duration from the text length.
 */
export function fakeSay(voicesOutput = "Alex                en_US    # Hello\nYelda               tr_TR    # Merhaba, benim adım Yelda.\n"): FakeSay {
  const calls: FakeSay["calls"] = [];
  let lastText = "";
  const runner: CommandRunner = async (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "say" && args[0] === "-v" && args[1] === "?") return { stdout: voicesOutput, stderr: "" };
    if (cmd === "say") {
      const { readFileSync } = await import("node:fs");
      lastText = readFileSync(args[args.indexOf("-f") + 1]!, "utf8");
      writeFileSync(args[args.indexOf("-o") + 1]!, "FORM-aiff");
      return { stdout: "", stderr: "" };
    }
    if (cmd === "afconvert") {
      writeFileSync(args[args.length - 1]!, "m4a-bytes");
      return { stdout: "", stderr: "" };
    }
    if (cmd === "afinfo") {
      return { stdout: `File type ID: m4af\nestimated duration: ${(lastText.length / 10).toFixed(6)} sec\n`, stderr: "" };
    }
    throw new Error(`beklenmeyen komut: ${cmd}`);
  };
  return { runner, calls };
}

/** 16-bit mono PCM WAV of `ms` milliseconds of silence, with an extra chunk before `data`. */
export function fakeWav(ms: number, sampleRate = 22050): Buffer {
  const data = Buffer.alloc(Math.round((sampleRate * ms) / 1000) * 2);
  const fmt = Buffer.alloc(24);
  fmt.write("fmt ", 0, "latin1");
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8); // PCM
  fmt.writeUInt16LE(1, 10); // mono
  fmt.writeUInt32LE(sampleRate, 12);
  fmt.writeUInt32LE(sampleRate * 2, 16); // byte rate
  fmt.writeUInt16LE(2, 20);
  fmt.writeUInt16LE(16, 22);
  const list = Buffer.concat([Buffer.from("LIST", "latin1"), Buffer.from([3, 0, 0, 0]), Buffer.from("abc\0", "latin1")]);
  const dataHead = Buffer.alloc(8);
  dataHead.write("data", 0, "latin1");
  dataHead.writeUInt32LE(data.length, 4);
  const body = Buffer.concat([Buffer.from("WAVE", "latin1"), fmt, list, dataHead, data]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0, "latin1");
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

export interface FakePiper {
  runner: CommandRunner;
  calls: { cmd: string; args: string[] }[];
  /** Text piper was given, per call. */
  texts: string[];
}

/**
 * Stands in for `piper` (and optionally `ffmpeg`): writes a WAV of 100 ms per
 * text character where `-f` points; ffmpeg copies a stub mp3.
 */
export function fakePiper({ ffmpeg = false, bin = "piper" }: { ffmpeg?: boolean; bin?: string } = {}): FakePiper {
  const calls: FakePiper["calls"] = [];
  const texts: string[] = [];
  const runner: CommandRunner = async (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === bin) {
      const { readFileSync } = await import("node:fs");
      const text = readFileSync(args[args.indexOf("-i") + 1]!, "utf8");
      texts.push(text);
      writeFileSync(args[args.indexOf("-f") + 1]!, fakeWav(text.trim().length * 100));
      return { stdout: "", stderr: "" };
    }
    if (cmd === "ffmpeg") {
      if (!ffmpeg) throw new Error("ffmpeg başarısız: spawn ffmpeg ENOENT");
      if (args[0] === "-version") return { stdout: "ffmpeg version 7", stderr: "" };
      writeFileSync(args[args.length - 1]!, fakeMp3(3));
      return { stdout: "", stderr: "" };
    }
    throw new Error(`beklenmeyen komut: ${cmd}`);
  };
  return { runner, calls, texts };
}

/** Empty `<name>.onnx` + `<name>.onnx.json` in `dir`; the fake runner never reads them. */
export function fakePiperModel(dir: string, name: string): string {
  const file = join(dir, `${name}.onnx`);
  writeFileSync(file, "onnx");
  writeFileSync(`${file}.json`, "{}");
  return file;
}

/** Small game exercising every voiced beat site and shots with and without characters. */
export function miniGame(): Game {
  return {
    schemaVersion: 1,
    meta: {
      id: "mini",
      title: "Mini",
      tagline: "Deneme",
      genre: "Gerilim",
      tone: "Sade",
      language: "tr",
      coverPrompt: "a night ferry in fog",
    },
    world: {
      characters: [
        {
          id: "ada",
          name: "Ada",
          role: "Muhabir",
          description: "Genç muhabir.",
          appearance: "short dark hair, khaki jacket",
          speechStyle: "Kısa",
          voice: { profile: "genç kadın", tts: { pitch: 1, rate: 1.2 } },
        },
        { id: "kaptan", name: "Kaptan", role: "Kaptan", description: "Yaşlı kaptan.", appearance: "grey beard, navy coat", speechStyle: "Ağır" },
      ],
      locations: [{ id: "vapur", name: "Vapur", description: "Son vapur." }],
    },
    state: { variables: [{ id: "guven", label: "Güven", min: 0, max: 10, initial: 5 }], flags: [] },
    start: "n1",
    nodes: [
      {
        type: "scene",
        id: "n1",
        title: "Giriş",
        act: 1,
        location: "vapur",
        tension: 2,
        beats: [
          { type: "narration", text: "Vapur iskeleden ayrılıyor." },
          { type: "line", speaker: "kaptan", text: "Bilet?", emotion: "sert" },
        ],
        visual: {
          shots: [
            { id: "s1", description: "Güverte", framing: "wide", prompt: "ferry deck at night" },
            { id: "s2", description: "Kaptan", characters: ["kaptan"], framing: "close", prompt: "old captain in the wheelhouse" },
          ],
        },
        interaction: {
          type: "choice",
          options: [
            {
              id: "goster",
              text: "Göster",
              effects: [],
              next: "n2",
              outcome: [{ type: "line", speaker: "ada", text: "Buyurun." }],
            },
            { id: "kac", text: "Kaç", effects: [], next: "n2" },
          ],
        },
      },
      {
        type: "scene",
        id: "n2",
        title: "Güverte",
        act: 1,
        location: "vapur",
        tension: 3,
        beats: [{ type: "narration", text: "Rüzgâr sertleşiyor." }],
        visual: { shots: [{ id: "s1", description: "Ada", characters: ["ada"], prompt: "young woman at the railing" }] },
        interaction: {
          type: "explore",
          spots: [
            { id: "dolap", label: "Dolap", beats: [{ type: "narration", text: "Dolap kilitli." }], effects: [] },
            { id: "kutu", label: "Kutu", beats: [{ type: "line", speaker: "ada", text: "Boş." }], effects: [] },
          ],
          exit: { text: "Devam", next: "son" },
        },
      },
      { type: "ending", id: "son", title: "Son", ending: "main", beats: [{ type: "narration", text: "Vapur yanaşıyor." }] },
    ],
  };
}

/** Writes stil.json / sesler.json for a test config dir; empty object = defaults. */
export function writeConfig(dir: string, voices: unknown = { narrator: { say: "Yelda", elevenlabs: "narr_voice" } }): void {
  writeFileSync(join(dir, "sesler.json"), JSON.stringify(voices));
}
