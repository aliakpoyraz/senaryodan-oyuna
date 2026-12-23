import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createImageProvider,
  createLipsyncProvider,
  createVideoProvider,
  estimateProduction,
  MINIMAX_VIDEO_SETTINGS,
  MiniMaxImageProvider,
  MiniMaxVideoProvider,
  videoSettings,
  type CommandRunner,
} from "../src";
import { fakeServer, fakeWav, json, miniGame, PNG, tempDir, type FakeServer } from "./helpers";

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from("fake-mp4-body")]);

let servers: FakeServer[] = [];
let cleanups: (() => void)[] = [];
afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  cleanups.forEach((c) => c());
  servers = [];
  cleanups = [];
});
const serve = async (...args: Parameters<typeof fakeServer>) => {
  const s = await fakeServer(...args);
  servers.push(s);
  return s;
};
const tmp = () => {
  const t = tempDir();
  cleanups.push(t.cleanup);
  return t.dir;
};
const body = (s: FakeServer, i: number) => JSON.parse(s.requests[i]!.body.toString()) as Record<string, unknown>;

describe("MiniMaxImageProvider", () => {
  it("makes a still without references through /v1/images/generations", async () => {
    const server = await serve((_req, res) => json(res, { data: [{ b64_json: PNG.toString("base64"), size: "1344x768" }] }));
    const dir = tmp();
    const provider = new MiniMaxImageProvider({ apiKey: "mm-key", baseUrl: server.url });
    const out = await provider.generate({ id: "img/kapak", prompt: "an old ferry at dusk", negative: "text", width: 1344, height: 768, outBase: join(dir, "kapak") });
    expect(out).toEqual({ file: join(dir, "kapak.png"), mime: "image/png" });
    const req = server.requests[0]!;
    expect(req.url).toBe("/v1/images/generations");
    expect(req.headers.authorization).toBe("Bearer mm-key");
    expect(body(server, 0)).toEqual({ model: "MiniMax-H3-Image", prompt: "an old ferry at dusk", n: 1, size: "1344x768", output_format: "png", response_format: "b64_json" });
  });

  it("sends the shot's portraits to /v1/images/edits, at most maxReferences, and names them in the prompt", async () => {
    const server = await serve((_req, res) => json(res, { data: [{ b64_json: PNG.toString("base64") }] }));
    const dir = tmp();
    const refs = ["a", "b", "c"].map((n) => {
      const f = join(dir, `${n}.png`);
      writeFileSync(f, PNG);
      return f;
    });
    const provider = new MiniMaxImageProvider({ apiKey: "k", baseUrl: server.url, maxReferences: 2 });
    expect(provider.maxReferences).toBe(2);
    await provider.generate({ id: "img/shot", prompt: "two people on deck", width: 1344, height: 768, references: refs, outBase: join(dir, "shot") });
    expect(server.requests[0]!.url).toBe("/v1/images/edits");
    const sent = body(server, 0);
    expect(sent.images).toEqual([{ image_url: `data:image/png;base64,${PNG.toString("base64")}` }, { image_url: `data:image/png;base64,${PNG.toString("base64")}` }]);
    expect(String(sent.prompt)).toMatch(/^two people on deck\n\nPictures 1-2 show the characters/);
  });

  it("scales sizes under the smallest area up, in multiples of 16", () => {
    const [w, h] = MiniMaxImageProvider.size(512, 512).split("x").map(Number) as [number, number];
    expect(w * h).toBeGreaterThanOrEqual(655_360);
    expect(w % 16 + (h % 16)).toBe(0);
    expect(MiniMaxImageProvider.size(1344, 768)).toBe("1344x768");
  });

  it("reports a failed image and retries a rate limit", async () => {
    let calls = 0;
    const server = await serve((_req, res) => {
      calls++;
      if (calls === 1) return json(res, { type: "error", error: { message: "rate limited" } }, 429);
      return json(res, { data: [{ error: { code: "1026", message: "sensitive content" } }] });
    });
    const provider = new MiniMaxImageProvider({ apiKey: "k", baseUrl: server.url, retryDelayMs: 1 });
    await expect(provider.generate({ id: "img/x", prompt: "p", width: 1344, height: 768, outBase: join(tmp(), "x") })).rejects.toThrow(/sensitive content/);
    expect(calls).toBe(2);
  });
});

describe("MiniMaxVideoProvider", () => {
  const still = () => {
    const f = join(tmp(), "still.png");
    writeFileSync(f, PNG);
    return f;
  };

  it("starts a first-frame task, polls it, downloads the clip and cuts a 3 s clip from H3's 4 s", async () => {
    let polls = 0;
    const server = await serve((req, res) => {
      if (req.url === "/v2/video_generation") return json(res, { task_id: "t1" });
      if (req.url?.startsWith("/v2/query/video_generation/t1")) {
        polls++;
        return json(res, polls < 2 ? { status: "running" } : { status: "succeeded", content: { url: `http://${req.headers.host}/out/t1.mp4` } });
      }
      if (req.url === "/out/t1.mp4") {
        res.writeHead(200, { "content-type": "video/mp4" });
        return res.end(MP4);
      }
      return json(res, {}, 404);
    });
    const ran: string[][] = [];
    const runner: CommandRunner = async (cmd, args) => {
      ran.push([cmd, ...args]);
      writeFileSync(args[args.length - 1]!, MP4);
      return { stdout: "", stderr: "" };
    };
    const dir = tmp();
    const provider = new MiniMaxVideoProvider({ apiKey: "k", baseUrl: server.url, pollMs: 1, runner, ffmpeg: "ffmpeg-x" });
    const out = await provider.generate({ id: "vid/a", image: still(), prompt: "the ferry rocks gently", width: 1344, height: 768, frames: 73, fps: 24, outBase: join(dir, "a") });
    expect(out).toEqual({ file: join(dir, "a.mp4"), mime: "video/mp4" });
    const sent = body(server, 0);
    expect(sent).toMatchObject({ model: "MiniMax-H3", resolution: "2K", duration: 4, ratio: "adaptive", generate_audio: true });
    expect(sent.content).toEqual([
      { type: "text", text: "the ferry rocks gently" },
      { type: "image_url", image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` }, role: "first_frame" },
    ]);
    expect(polls).toBe(2);
    expect(ran).toHaveLength(1);
    expect(ran[0]![0]).toBe("ffmpeg-x");
    expect(ran[0]).toContain("3.000");
  });

  it("does not cut a clip that is already whole seconds", async () => {
    const server = await serve((req, res) => {
      if (req.url === "/v2/video_generation") return json(res, { task_id: "t2" });
      if (req.url?.startsWith("/v2/query/")) return json(res, { task: { status: "succeeded", content: { url: `http://${req.headers.host}/v.mp4` } } });
      res.writeHead(200);
      return res.end(MP4);
    });
    const ran: string[][] = [];
    const provider = new MiniMaxVideoProvider({ apiKey: "k", baseUrl: server.url, pollMs: 1, runner: async (c, a) => (ran.push([c, ...a]), { stdout: "", stderr: "" }) });
    await provider.generate({ id: "vid/b", image: still(), prompt: "p", width: 1344, height: 768, frames: 121, fps: 24, outBase: join(tmp(), "b") });
    expect(body(server, 0).duration).toBe(5);
    expect(ran).toHaveLength(0);
  });

  it("throws when the task fails", async () => {
    const server = await serve((req, res) => {
      if (req.url === "/v2/video_generation") return json(res, { task_id: "t3" });
      return json(res, { status: "failed", error: { message: "content policy" } });
    });
    const provider = new MiniMaxVideoProvider({ apiKey: "k", baseUrl: server.url, pollMs: 1 });
    await expect(provider.generate({ id: "vid/c", image: still(), prompt: "p", width: 1344, height: 768, frames: 121, fps: 24 })).rejects.toThrow(/content policy/);
  });

  it("lip-sync sends the still and the voice as references and the exact words", async () => {
    const server = await serve((req, res) => {
      if (req.url === "/v2/video_generation") return json(res, { task_id: "t4" });
      if (req.url?.startsWith("/v2/query/")) return json(res, { status: "succeeded", content: { url: `http://${req.headers.host}/v.mp4` } });
      res.writeHead(200);
      return res.end(MP4);
    });
    const dir = tmp();
    const audio = join(dir, "line.wav");
    writeFileSync(audio, fakeWav(2500));
    const provider = new MiniMaxVideoProvider({ apiKey: "k", baseUrl: server.url, pollMs: 1, lipsync: true, runner: async () => ({ stdout: "", stderr: "" }) });
    expect(provider.takesAudio).toBe(true);
    await expect(provider.generate({ id: "vid/l", image: still(), prompt: "p", width: 1344, height: 768, frames: 61, fps: 24 })).rejects.toThrow(/ses dosyası/);
    await provider.generate({ id: "vid/l", image: still(), audio, duration: 2.5, line: "Bu mektup sizin mi?", prompt: "A close-up.", width: 1344, height: 768, frames: 61, fps: 24, outBase: join(dir, "l") });
    const sent = body(server, 0);
    const content = sent.content as { type: string; role?: string; text?: string }[];
    expect(content.map((c) => c.role ?? c.type)).toEqual(["text", "reference_image", "reference_audio"]);
    expect(content[0]!.text).toContain('"Bu mektup sizin mi?"');
    expect(sent.ratio).toBe("16:9");
  });

  it("asks for whole seconds between 4 and 15", () => {
    expect(MiniMaxVideoProvider.seconds(73, 24)).toBe(4);
    expect(MiniMaxVideoProvider.seconds(121, 24)).toBe(5);
    expect(MiniMaxVideoProvider.seconds(1 + 24 * 5.2, 24)).toBe(6);
    expect(MiniMaxVideoProvider.seconds(1 + 24 * 20, 24)).toBe(15);
  });
});

describe("MiniMax from the environment", () => {
  it("needs MINIMAX_API_KEY, reads the model, resolution and lip-sync switch", () => {
    expect(() => createVideoProvider("minimax", { env: {} })).toThrow(/MINIMAX_API_KEY/);
    expect(() => createImageProvider("minimax", { env: {} })).toThrow(/MINIMAX_API_KEY/);
    expect(createVideoProvider("minimax", { env: { MINIMAX_API_KEY: "k" } })!.cacheKey()).toBe("minimax-video|MiniMax-H3|2K");
    expect(() => createVideoProvider("minimax", { env: { MINIMAX_API_KEY: "k", MINIMAX_VIDEO_MODEL: "MiniMax-H3-Max-Turbo" } })).toThrow(/2K üretmiyor/);
    const env = { MINIMAX_API_KEY: "k", MINIMAX_COZUNURLUK: "768p", MINIMAX_VIDEO_MODEL: "MiniMax-H3-Max-Turbo" };
    const video = createVideoProvider("minimax", { env })!;
    expect(video.cacheKey()).toBe("minimax-video|MiniMax-H3-Max-Turbo|768P");
    expect(video.settings).toBe(MINIMAX_VIDEO_SETTINGS);
    expect(() => createVideoProvider("minimax", { env: { MINIMAX_API_KEY: "k", MINIMAX_COZUNURLUK: "4K" } })).toThrow(/MINIMAX_COZUNURLUK/);
    expect(createLipsyncProvider("minimax", { env })).toBeUndefined();
    expect(createLipsyncProvider("minimax", { env: { ...env, MINIMAX_DUDAK: "ac" } })?.takesAudio).toBe(true);
    expect(createImageProvider("minimax", { env: { MINIMAX_API_KEY: "k", MINIMAX_REFERANS: "4" } })?.maxReferences).toBe(4);
    expect(videoSettings({ env, mode: "minimax" })).toBe(MINIMAX_VIDEO_SETTINGS);
  });

  it("estimates the clip cost at whole billed seconds", () => {
    const game = miniGame();
    const est = estimateProduction(game, { image: "minimax", video: "minimax", voice: "browser" }, { MINIMAX_COZUNURLUK: "768P" });
    expect(est.clips).toBeGreaterThan(0);
    expect(est.videoCostUsd).toBeGreaterThanOrEqual(est.clips * 4 * 0.08 - 1e-9);
    const twoK = estimateProduction(game, { image: "minimax", video: "minimax", voice: "browser" }, { MINIMAX_API_KEY: "k" });
    expect(twoK.videoCostUsd!).toBeGreaterThan(est.videoCostUsd!);
    expect(estimateProduction(game, { image: "comfyui", video: "none", voice: "browser" }, {}).videoCostUsd).toBeUndefined();
  });
});
