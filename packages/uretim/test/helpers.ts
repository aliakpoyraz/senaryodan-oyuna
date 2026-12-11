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
