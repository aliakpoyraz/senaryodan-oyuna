import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ComfyUIProvider,
  ComfyUIVideoProvider,
  createImageProvider,
  createVideoProvider,
  createVoiceProvider,
  createLipsyncProvider,
  resolveVoiceMode,
  videoFrames,
  videoSettings,
  clipFrames,
  lipsyncFrames,
  shotSeconds,
  speechSeconds,
  DESIGNED_VOICES,
  DEFAULT_VIDEO,
  loadVideoDefaults,
  defaultConfigDir,
  ElevenLabsVoiceProvider,
  fillWorkflow,
  checkWorkflow,
  HttpImageProvider,
  loadVoices,
  loadWorkflow,
  hasPlaceholder,
  mp3DurationMs,
  PiperVoiceProvider,
  SayVoiceProvider,
  VoiceConfig,
  wavDurationMs,
  wavSampleRate,
  type Workflow,
} from "../src";
import { fakeMp3, fakePiper, fakePiperModel, fakeSay, fakeServer, fakeWav, json, PNG, tempDir, type FakeServer } from "./helpers";

/** Shipped templates live in the studio folder ($KITAP_STUDIO/uretim); the test skips when it is absent. */
const studioWorkflows = join(defaultConfigDir(), "comfyui");
const voices = (raw: unknown = { narrator: { elevenlabs: "narr" } }) => VoiceConfig.parse(raw);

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

const TXT2IMG: Workflow = {
  "5": { class_type: "EmptyLatentImage", inputs: { width: "{{width}}", height: "{{height}}", batch_size: 1 } },
  "6": { class_type: "CLIPTextEncode", inputs: { text: "{{prompt}}", clip: ["4", 1] } },
  "7": { class_type: "CLIPTextEncode", inputs: { text: "low quality, {{negative}}", clip: ["4", 1] } },
  "3": { class_type: "KSampler", inputs: { seed: "{{seed}}", model: ["4", 0] } },
};
const REF: Workflow = { ...TXT2IMG, "11": { class_type: "LoadImage", inputs: { image: "{{reference}}" } } };

describe("fillWorkflow", () => {
  const values = { prompt: 'a "quoted" {{x}} prompt', negative: "blurry", seed: 42, width: 1344, height: 768 };

  it("keeps lone placeholders typed and splices embedded ones as text", () => {
    const out = fillWorkflow(TXT2IMG, values) as Record<string, { inputs: Record<string, unknown> }>;
    expect(out["3"]!.inputs.seed).toBe(42);
    expect(out["5"]!.inputs.width).toBe(1344);
    expect(out["5"]!.inputs.height).toBe(768);
    expect(out["6"]!.inputs.text).toBe('a "quoted" {{x}} prompt');
    expect(out["7"]!.inputs.text).toBe("low quality, blurry");
    expect(out["6"]!.inputs.clip).toEqual(["4", 1]);
  });

  it("throws on placeholders it cannot fill", () => {
    expect(() => fillWorkflow(REF, values)).toThrow(/\{\{reference\}\}/);
    expect(() => fillWorkflow({ a: { inputs: { x: "{{steps}}" } } }, values)).toThrow(/\{\{steps\}\}/);
  });

  it.skipIf(!existsSync(join(studioWorkflows, "sdxl-txt2img.json")))("shipped templates load and fill completely", () => {
    const txt = loadWorkflow(join(studioWorkflows, "sdxl-txt2img.json"));
    const ref = loadWorkflow(join(studioWorkflows, "sdxl-ipadapter.json"));
    expect(txt).not.toHaveProperty("_comment");
    expect(JSON.stringify(fillWorkflow(txt, values))).not.toMatch(/\{\{(prompt|negative|seed|width|height)\}\}/);
    expect(JSON.stringify(fillWorkflow(ref, { ...values, reference: "r.png" }))).toContain('"image":"r.png"');
    expect(new ComfyUIProvider({ workflow: txt, referenceWorkflow: ref }).maxReferences).toBe(1);
  });
});

describe("clip length", () => {
  it("takes COMFYUI_VIDEO_FRAMES as 4n+1 and rejects other values", () => {
    expect(videoFrames({})).toBeUndefined();
    expect(videoFrames({ COMFYUI_VIDEO_FRAMES: "49" })).toBe(49);
    expect(() => videoFrames({ COMFYUI_VIDEO_FRAMES: "50" })).toThrow(/4n\+1/);
    expect(() => videoFrames({ COMFYUI_VIDEO_FRAMES: "9" })).toThrow(/4n\+1/);
  });
});

describe("FLUX.2 klein workflows", () => {
  const values = { prompt: "p", negative: "", seed: 1, width: 1344, height: 768 };
  const load = (f: string) => loadWorkflow(join(studioWorkflows, f));
  /** Every link points at a node that exists, and every node has a class. */
  const linksOk = (w: Workflow) => {
    for (const [id, node] of Object.entries(w) as [string, { class_type?: string; inputs: Record<string, unknown> }][]) {
      expect(node.class_type, id).toBeTruthy();
      for (const v of Object.values(node.inputs)) if (Array.isArray(v)) expect(w, `${id} → ${v[0]}`).toHaveProperty(String(v[0]));
    }
  };

  it("are wired, fill completely and chain one reference per portrait", () => {
    const txt = load("flux2-klein-txt2img.json");
    const one = load("flux2-klein-ref.json");
    const two = load("flux2-klein-ref2.json");
    for (const w of [txt, one, two]) linksOk(w);
    const filled = fillWorkflow(two, { ...values, reference: "a.png", reference2: "b.png" });
    expect(JSON.stringify(filled)).not.toMatch(/\{\{\w+\}\}/);
    const kinds = (w: Workflow) => Object.values(w).map((n) => (n as { class_type: string }).class_type);
    expect(kinds(txt).filter((k) => k === "ReferenceLatent")).toHaveLength(0);
    expect(kinds(one).filter((k) => k === "ReferenceLatent")).toHaveLength(2);
    expect(kinds(two).filter((k) => k === "ReferenceLatent")).toHaveLength(4);
    // The guider reads the last link of both chains.
    const guider = (two["34"] as { inputs: { positive: unknown[]; negative: unknown[] } }).inputs;
    expect(guider.positive[0]).toBe("23");
    expect(guider.negative[0]).toBe("24");
  });

  it("are chosen with COMFYUI_GORSEL=klein", () => {
    const provider = createImageProvider("comfyui", { env: { COMFYUI_GORSEL: "klein" }, configDir: join(studioWorkflows, "..") }) as ComfyUIProvider;
    expect(provider.maxReferences).toBe(2);
    const off = createImageProvider("comfyui", { env: { COMFYUI_GORSEL: "klein", COMFYUI_WORKFLOW_REF2: "yok" }, configDir: join(studioWorkflows, "..") }) as ComfyUIProvider;
    expect(off.maxReferences).toBe(1);
    expect(() => createImageProvider("comfyui", { env: { COMFYUI_GORSEL: "flux9" }, configDir: join(studioWorkflows, "..") })).toThrow(/klein, zimage, zimage-lora, sdxl/);
  });
});

/** Fake ComfyUI: history is empty for `pendingPolls` polls, then has one SaveImage output. */
async function fakeComfy(opts: { pendingPolls?: number; never?: boolean; status?: string } = {}) {
  let polls = 0;
  const queued: Workflow[] = [];
  const server = await serve((req, res) => {
    const path = req.url.split("?")[0]!;
    if (req.method === "POST" && path === "/prompt") {
      queued.push((JSON.parse(req.body.toString()) as { prompt: Workflow }).prompt);
      return json(res, { prompt_id: `p${queued.length}`, number: queued.length, node_errors: {} });
    }
    if (req.method === "POST" && path === "/upload/image") {
      const name = /filename="([^"]+)"/.exec(req.body.toString("latin1"))?.[1];
      return json(res, { name, subfolder: "", type: "input" });
    }
    if (req.method === "GET" && path.startsWith("/history/")) {
      const id = decodeURIComponent(path.slice("/history/".length));
      polls++;
      if (opts.never || polls <= (opts.pendingPolls ?? 0)) return json(res, {});
      if (opts.status === "error") return json(res, { [id]: { outputs: {}, status: { status_str: "error", completed: false, messages: ["OOM"] } } });
      return json(res, {
        [id]: {
          outputs: {
            "9": { images: [{ filename: `${id}_00001_.png`, subfolder: "senaryodan-oyuna", type: "output" }] },
          },
          status: { status_str: "success", completed: true },
        },
      });
    }
    if (req.method === "GET" && path === "/view") {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(PNG);
    }
    if (req.method === "GET" && path === "/queue") return json(res, { queue_running: [[0, "p1"]], queue_pending: [] });
    if (req.method === "POST" && (path === "/queue" || path === "/interrupt")) return json(res, {});
    res.statusCode = 404;
    res.end();
  });
  return { server, queued, polls: () => polls };
}

describe("ComfyUIVideoProvider", () => {
  const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from("fake-mp4")]);
  const I2V: Workflow = {
    "7": { class_type: "LoadImage", inputs: { image: "{{image}}" } },
    "8": { class_type: "Wan22ImageToVideoLatent", inputs: { width: "{{width}}", height: "{{height}}", length: "{{frames}}" } },
    "9": { class_type: "KSampler", inputs: { seed: "{{seed}}", p: "{{prompt}}", n: "{{negative}}" } },
    "11": { class_type: "CreateVideo", inputs: { fps: "{{fps}}" } },
  };

  it("uploads the still, fills the clip settings and downloads the video from SaveVideo's output", async () => {
    const queued: Workflow[] = [];
    const server = await serve((req, res) => {
      const path = req.url.split("?")[0]!;
      if (path === "/prompt") {
        queued.push((JSON.parse(req.body.toString()) as { prompt: Workflow }).prompt);
        return json(res, { prompt_id: "v1", node_errors: {} });
      }
      if (path === "/upload/image") return json(res, { name: /filename="([^"]+)"/.exec(req.body.toString("latin1"))?.[1], subfolder: "", type: "input" });
      if (path.startsWith("/history/")) {
        // SaveVideo reports its file under `images` with `animated`; a preview PNG must not be taken for it.
        return json(res, {
          v1: {
            outputs: {
              "5": { images: [{ filename: "preview.png", subfolder: "", type: "temp" }] },
              "12": { images: [{ filename: "video_00001_.mp4", subfolder: "oyun", type: "output" }], animated: [true] },
            },
            status: { status_str: "success", completed: true },
          },
        });
      }
      if (path === "/view") {
        res.writeHead(200, { "content-type": "video/mp4" });
        return res.end(MP4);
      }
      res.statusCode = 404;
      res.end();
    });
    const dir = tmp();
    const still = join(dir, "still.png");
    writeFileSync(still, PNG);
    const provider = new ComfyUIVideoProvider({ url: server.url, workflow: I2V, settings: DEFAULT_VIDEO, pollMs: 5 });
    const result = await provider.generate({ id: "vid/x", image: still, prompt: "waves", width: 1280, height: 704, frames: 121, fps: 24, seed: 3, outBase: join(dir, "x") });
    expect(result).toEqual({ file: join(dir, "x.mp4"), mime: "video/mp4" });
    expect(readFileSync(result.file)).toEqual(MP4);
    const w = queued[0] as Record<string, { inputs: Record<string, unknown> }>;
    expect(w["7"]!.inputs.image).toMatch(/^oyun-ref-[0-9a-f]{16}\.png$/);
    expect(w["8"]!.inputs).toEqual({ width: 1280, height: 704, length: 121 });
    expect(w["11"]!.inputs.fps).toBe(24);
    expect(server.requests.find((r) => r.url.startsWith("/view"))!.url).toContain("filename=video_00001_.mp4");
  });

  it("refuses a workflow without {{image}}", () => {
    expect(() => new ComfyUIVideoProvider({ workflow: TXT2IMG, settings: DEFAULT_VIDEO })).toThrow(/\{\{image\}\}/);
  });

  it.skipIf(!existsSync(join(studioWorkflows, "wan22-ti2v-5b.json")))("shipped Wan 2.2 workflows fill completely and carry their own clip settings", () => {
    const five = join(studioWorkflows, "wan22-ti2v-5b.json");
    const fourteen = join(studioWorkflows, "wan22-i2v-14b.json");
    expect(loadVideoDefaults(five, DEFAULT_VIDEO)).toMatchObject({ width: 1280, height: 704, frames: 121, fps: 24 });
    expect(loadVideoDefaults(fourteen, DEFAULT_VIDEO)).toMatchObject({ width: 1280, height: 720, frames: 81, fps: 16 });
    for (const file of [five, fourteen]) {
      const filled = fillWorkflow(loadWorkflow(file), { prompt: "p", negative: "n", seed: 1, width: 1280, height: 704, image: "a.png", frames: 81, fps: 16 });
      expect(JSON.stringify(filled)).not.toContain("{{");
      expect(Object.values(filled).some((n) => (n as { class_type: string }).class_type === "SaveVideo")).toBe(true);
      // (frames - 1) divisible by 4: what Wan accepts.
      expect((loadVideoDefaults(file, DEFAULT_VIDEO).frames - 1) % 4).toBe(0);
    }
    const env = { COMFYUI_VIDEO_WORKFLOW: fourteen };
    expect(createVideoProvider("comfyui", { env, configDir: defaultConfigDir() })!.settings.frames).toBe(81);
    expect(createVideoProvider("none")).toBeUndefined();
  });

  it.skipIf(!existsSync(join(studioWorkflows, "ltx25-i2v-distilled.json")))("shipped LTX 2.5 workflows: default, two-stage size, 8n+1 frames, lip-sync reads the voice", async () => {
    const env = {};
    const settings = videoSettings({ env, configDir: defaultConfigDir() });
    expect(settings).toMatchObject({ width: 1920, height: 1088, frames: 121, fps: 24, frameStep: 8, maxFrames: 241, audio: true });
    const video = createVideoProvider("comfyui", { env, configDir: defaultConfigDir() }) as ComfyUIVideoProvider;
    expect(video.takesAudio).toBe(false);
    const lips = createLipsyncProvider("comfyui", { env, configDir: defaultConfigDir() })!;
    expect(lips.takesAudio).toBe(true);
    expect(createLipsyncProvider("comfyui", { env: { COMFYUI_LIPSYNC_WORKFLOW: "yok" }, configDir: defaultConfigDir() })).toBeUndefined();
    expect(createLipsyncProvider("none")).toBeUndefined();
    for (const name of ["ltx25-i2v-distilled.json", "ltx25-a2v-distilled.json"]) {
      const filled = fillWorkflow(loadWorkflow(join(studioWorkflows, name)), {
        prompt: "p", negative: "n", seed: 1, width: 1920, height: 1088, base_width: 960, base_height: 544, image: "a.png", audio: "a.mp3", duration: 3.2, frames: 73, fps: 24,
      }) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
      expect(JSON.stringify(filled)).not.toContain("{{");
      const of = (type: string) => Object.values(filled).filter((n) => n.class_type === type);
      // Stage one at half size, then the 2x latent upscaler: 1920x1088 out.
      expect(of("EmptyLTXVLatentVideo")[0]!.inputs).toMatchObject({ width: 960, height: 544, length: 73 });
      expect(of("LTXVLatentUpsampler")).toHaveLength(1);
      expect(of("SamplerCustomAdvanced")).toHaveLength(2);
      expect(of("CFGGuider").every((n) => n.inputs.cfg === 1)).toBe(true);
      expect(of("SaveVideo")).toHaveLength(1);
    }
    expect(() => videoFrames({ COMFYUI_VIDEO_FRAMES: "49" }, settings)).not.toThrow();
    expect(() => videoFrames({ COMFYUI_VIDEO_FRAMES: "45" }, settings)).toThrow(/8n\+1/);
    expect(() => videoFrames({ COMFYUI_VIDEO_FRAMES: "249" }, settings)).toThrow(/8n\+1/);

    // The lip-sync provider uploads the voice next to the still and fills {{audio}} and {{duration}}.
    const queued: unknown[] = [];
    const uploads: string[] = [];
    const server = await serve((req, res) => {
      const path = req.url.split("?")[0]!;
      if (path === "/upload/image") {
        const name = /filename="([^"]+)"/.exec(req.body.toString("latin1"))![1]!;
        uploads.push(name);
        return json(res, { name, subfolder: "", type: "input" });
      }
      if (path === "/prompt") {
        queued.push((JSON.parse(req.body.toString()) as { prompt: unknown }).prompt);
        return json(res, { prompt_id: "p1", node_errors: {} });
      }
      if (path.startsWith("/history/")) return json(res, { p1: { outputs: { "63": { images: [{ filename: "v.mp4", subfolder: "", type: "output" }] } }, status: { completed: true } } });
      res.writeHead(200, { "content-type": "video/mp4" });
      res.end(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom")]));
    });
    const dir = tmp();
    writeFileSync(join(dir, "s.png"), PNG);
    writeFileSync(join(dir, "v.mp3"), fakeMp3(5));
    const live = new ComfyUIVideoProvider({ url: server.url, workflow: loadWorkflow(join(studioWorkflows, "ltx25-a2v-distilled.json")), settings, pollMs: 5 });
    await expect(live.generate({ id: "x", image: join(dir, "s.png"), prompt: "p", width: 1920, height: 1088, frames: 73, fps: 24 })).rejects.toThrow(/ses dosyası/);
    await live.generate({ id: "x", image: join(dir, "s.png"), audio: join(dir, "v.mp3"), duration: 3.1, prompt: "p", width: 1920, height: 1088, frames: 73, fps: 24, outBase: join(dir, "x") });
    expect(uploads.some((u) => u.endsWith(".mp3"))).toBe(true);
    const w = queued[0] as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    const node = (type: string) => Object.values(w).find((n) => n.class_type === type)!;
    expect(node("LoadAudio").inputs.audio).toMatch(/\.mp3$/);
    expect(node("TrimAudioDuration").inputs.duration).toBe(3.1);
  });
});

describe("ComfyUIProvider", () => {
  it("queues the filled workflow, polls history and downloads the output", async () => {
    const { server, queued, polls } = await fakeComfy({ pendingPolls: 2 });
    const dir = tmp();
    const provider = new ComfyUIProvider({ url: server.url, workflow: TXT2IMG, referenceWorkflow: REF, pollMs: 5 });
    const result = await provider.generate({ id: "img/x", prompt: "p", width: 64, height: 128, seed: 7, outBase: join(dir, "x") });
    expect(result).toEqual({ file: join(dir, "x.png"), mime: "image/png" });
    expect(readFileSync(result.file)).toEqual(PNG);
    expect(polls()).toBe(3);
    expect((queued[0] as Record<string, { inputs: Record<string, unknown> }>)["3"]!.inputs.seed).toBe(7);
    expect(queued[0]).not.toHaveProperty("11"); // no reference → txt2img template
    const view = server.requests.find((r) => r.url.startsWith("/view"))!;
    expect(view.url).toContain("filename=p1_00001_.png");
    expect(view.url).toContain("subfolder=senaryodan-oyuna");
    expect(view.url).toContain("type=output");
  });

  it("uploads the reference and uses the reference workflow", async () => {
    const { server, queued } = await fakeComfy();
    const dir = tmp();
    const ref = join(dir, "portrait.png");
    writeFileSync(ref, PNG);
    const provider = new ComfyUIProvider({ url: server.url, workflow: TXT2IMG, referenceWorkflow: REF, pollMs: 5 });
    await provider.generate({ id: "img/y", prompt: "p", width: 64, height: 64, references: [ref], outBase: join(dir, "y") });
    const upload = server.requests.find((r) => r.url === "/upload/image")!;
    expect(upload.headers["content-type"]).toMatch(/^multipart\/form-data/);
    expect(upload.body.toString("latin1")).toContain('name="image"');
    const image = (queued[0] as Record<string, { inputs: Record<string, unknown> }>)["11"]!.inputs.image as string;
    expect(image).toMatch(/^oyun-ref-[0-9a-f]{16}\.png$/);
  });

  it("picks the two-reference workflow for two portraits and uploads both", async () => {
    const { server, queued } = await fakeComfy();
    const dir = tmp();
    const a = join(dir, "a.png");
    const b = join(dir, "b.png");
    writeFileSync(a, PNG);
    writeFileSync(b, Buffer.concat([PNG, Buffer.from([0])]));
    const REF2: Workflow = { ...REF, "12": { class_type: "LoadImage", inputs: { image: "{{reference2}}" } } };
    const provider = new ComfyUIProvider({ url: server.url, workflow: TXT2IMG, referenceWorkflow: REF, referenceWorkflow2: REF2, pollMs: 5 });
    expect(provider.maxReferences).toBe(2);
    await provider.generate({ id: "img/w", prompt: "p", width: 64, height: 64, references: [a, b, a], outBase: join(dir, "w") });
    await provider.generate({ id: "img/v", prompt: "p", width: 64, height: 64, references: [a], outBase: join(dir, "v") });
    const nodes = queued as Record<string, { inputs: Record<string, unknown> }>[];
    expect(nodes[0]!["11"]!.inputs.image).not.toBe(nodes[0]!["12"]!.inputs.image);
    expect(nodes[1]).not.toHaveProperty("12");
    expect(new ComfyUIProvider({ workflow: TXT2IMG, referenceWorkflow2: REF2 }).maxReferences).toBe(0);
  });

  it("gives up after the timeout and removes the job from the queue", async () => {
    const { server } = await fakeComfy({ never: true });
    const provider = new ComfyUIProvider({ url: server.url, workflow: TXT2IMG, timeoutMs: 120, pollMs: 10 });
    const started = Date.now();
    await expect(provider.generate({ id: "img/z", prompt: "p", width: 64, height: 64, outBase: join(tmp(), "z") })).rejects.toThrow(/bitirmedi/);
    expect(Date.now() - started).toBeLessThan(2000);
    const del = server.requests.find((r) => r.method === "POST" && r.url === "/queue")!;
    expect(JSON.parse(del.body.toString())).toEqual({ delete: ["p1"] });
    expect(server.requests.some((r) => r.url === "/interrupt")).toBe(true);
  });

  it("reports execution errors from history", async () => {
    const { server } = await fakeComfy({ status: "error" });
    const provider = new ComfyUIProvider({ url: server.url, workflow: TXT2IMG, pollMs: 5 });
    await expect(provider.generate({ id: "img/e", prompt: "p", width: 64, height: 64, outBase: join(tmp(), "e") })).rejects.toThrow(/OOM/);
  });

  it("reports a rejected workflow", async () => {
    const server = await serve((_req, res) => json(res, { error: { message: "Prompt outputs failed validation" }, node_errors: { "4": "ckpt" } }, 400));
    const provider = new ComfyUIProvider({ url: server.url, workflow: TXT2IMG });
    await expect(provider.generate({ id: "img/r", prompt: "p", width: 64, height: 64 })).rejects.toThrow(/HTTP 400.*failed validation/);
  });
});

describe("HttpImageProvider", () => {
  it("handles b64_json responses and sends model, size and key", async () => {
    const server = await serve((_req, res) => json(res, { data: [{ b64_json: PNG.toString("base64") }] }));
    const dir = tmp();
    const provider = new HttpImageProvider({ url: `${server.url}/v1`, apiKey: "k-test", model: "img-model" });
    const out = await provider.generate({ id: "img/a", prompt: "harbor", negative: "text", width: 1344, height: 768, outBase: join(dir, "a") });
    expect(out).toEqual({ file: join(dir, "a.png"), mime: "image/png" });
    const req = server.requests[0]!;
    expect(req.url).toBe("/v1/images/generations");
    expect(req.headers.authorization).toBe("Bearer k-test");
    const body = JSON.parse(req.body.toString()) as Record<string, unknown>;
    expect(body).toMatchObject({ model: "img-model", n: 1, size: "1344x768" });
    expect(body.prompt).toBe("harbor\n\nAvoid: text");
  });

  it("downloads url responses", async () => {
    const server = await serve((req, res) => {
      if (req.url === "/files/1.png") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(PNG);
      }
      return json(res, { data: [{ url: `http://${req.headers.host}/files/1.png` }] });
    });
    const out = await new HttpImageProvider({ url: `${server.url}/v1/images/generations`, apiKey: "", model: "m" }).generate({
      id: "img/b",
      prompt: "p",
      width: 512,
      height: 512,
      outBase: join(tmp(), "b"),
    });
    expect(readFileSync(out.file)).toEqual(PNG);
  });

  it("snaps sizes for the OpenAI endpoint", () => {
    const p = new HttpImageProvider({ url: "https://api.openai.com/v1", apiKey: "x", model: "gpt-image-1" });
    expect(p.size(1344, 768)).toBe("1536x1024");
    expect(p.size(832, 1216)).toBe("1024x1536");
    expect(p.size(1000, 1000)).toBe("1024x1024");
  });
});

describe("ElevenLabsVoiceProvider", () => {
  it("posts to text-to-speech with Eleven v4 and measures the mp3", async () => {
    const server = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "audio/mpeg" });
      res.end(fakeMp3(10));
    });
    const dir = tmp();
    const provider = new ElevenLabsVoiceProvider({ apiKey: "el-test", voices: voices(), baseUrl: server.url });
    const out = await provider.speak({
      id: "voice/n1/b0",
      text: "Merhaba",
      voice: { profile: "x", providerVoice: "vid123", tts: { pitch: 1, rate: 1.5 } },
      outBase: join(dir, "b0"),
    });
    expect(out.file).toBe(join(dir, "b0.mp3"));
    expect(out.durationMs).toBe(261); // 10 × 1152 / 44100
    const req = server.requests[0]!;
    expect(req.url).toBe("/v1/text-to-speech/vid123?output_format=mp3_44100_128");
    expect(req.headers["xi-api-key"]).toBe("el-test");
    expect(JSON.parse(req.body.toString())).toEqual({ text: "Merhaba", model_id: "eleven_v4", voice_settings: { speed: 1.2 } });
  });

  it("speaks audio tags before the text with v4, never with older models", async () => {
    const server = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "audio/mpeg" });
      res.end(fakeMp3(10));
    });
    const req = { id: "v", text: "Kimse duymasın.", tag: "[whispers]", voice: { profile: "x", providerVoice: "v1" } };
    const v4 = new ElevenLabsVoiceProvider({ apiKey: "k", voices: voices(), baseUrl: server.url });
    await v4.speak({ ...req, outBase: join(tmp(), "a") });
    expect(JSON.parse(server.requests[0]!.body.toString()).text).toBe("[whispers] Kimse duymasın.");
    // The tag is part of what is said, so of the cache key; no tag keeps the old key.
    expect(v4.cacheKey(req)).not.toBe(v4.cacheKey({ ...req, tag: undefined }));
    expect(v4.cacheKey({ ...req, tag: undefined })).toBe("elevenlabs|v1|eleven_v4|mp3_44100_128|1");
    const v2 = new ElevenLabsVoiceProvider({ apiKey: "k", voices: voices({ narrator: {}, elevenlabs: { model: "eleven_multilingual_v2" } }), baseUrl: server.url });
    await v2.speak({ ...req, outBase: join(tmp(), "b") });
    expect(JSON.parse(server.requests[1]!.body.toString()).text).toBe("Kimse duymasın.");
  });

  it("designs a voice once per game from the speaker's design prompt and their own lines", async () => {
    const server = await serve((req, res) => {
      const path = req.url.split("?")[0]!;
      if (path === "/v1/text-to-voice/design") return json(res, { previews: [{ generated_voice_id: "gen1", audio_base_64: "" }], text: "x" });
      if (path === "/v1/text-to-voice") return json(res, { voice_id: "designed_ada" });
      res.writeHead(200, { "content-type": "audio/mpeg" });
      res.end(fakeMp3(10));
    });
    const gameDir = join(tmp(), "kosu", "oyun");
    mkdirSync(gameDir, { recursive: true });
    const design = "A Turkish woman in her late twenties, bright and quick, clean Istanbul accent, close-miked studio recording.";
    const line = "Bu gece o vapura binmezsem hiçbir şeyin aslını öğrenemeyeceğim, biliyorum.";
    const cast = [
      { speaker: "ada", voice: { profile: "genç kadın", design }, samples: [line, line.toUpperCase()] },
      // Has a voice id by hand: nothing to design.
      { speaker: "narrator", voice: { profile: "anlatıcı", design: "A calm narrator voice for a test, warm and low." }, samples: ["Vapur iskeleden ayrılıyor."] },
    ];
    const p = new ElevenLabsVoiceProvider({ apiKey: "k", voices: voices(), baseUrl: server.url });
    await p.prepare(cast, gameDir);
    const calls = server.requests.map((r) => r.url.split("?")[0]);
    expect(calls).toEqual(["/v1/text-to-voice/design", "/v1/text-to-voice"]);
    const body = JSON.parse(server.requests[0]!.body.toString()) as Record<string, unknown>;
    expect(body).toMatchObject({ voice_description: design, model_id: "eleven_ttv_v4", text: `${line} ${line.toUpperCase()}` });
    // ElevenLabs takes a seed of at most 2^31 - 1 (a larger one fails the design).
    expect(body.seed).toEqual(expect.any(Number));
    expect(body.seed as number).toBeGreaterThanOrEqual(0);
    expect(body.seed as number).toBeLessThanOrEqual(2 ** 31 - 1);
    expect(JSON.parse(server.requests[1]!.body.toString())).toMatchObject({ voice_name: "kosu-ada", generated_voice_id: "gen1" });
    expect(p.voiceId({ id: "v", text: "t", voice: { profile: "genç kadın", design }, speaker: "ada" })).toBe("designed_ada");
    expect(JSON.parse(readFileSync(join(gameDir, DESIGNED_VOICES), "utf8")).voices.ada.voiceId).toBe("designed_ada");

    // Next run: the stored voice, no new design. A new prompt designs a new one.
    const again = new ElevenLabsVoiceProvider({ apiKey: "k", voices: voices(), baseUrl: server.url });
    await again.prepare(cast, gameDir);
    expect(server.requests).toHaveLength(2);
    expect(again.voiceId({ id: "v", text: "t", voice: { profile: "genç kadın", design }, speaker: "ada" })).toBe("designed_ada");
    await again.prepare([{ ...cast[0]!, voice: { profile: "genç kadın", design: `${design} Slightly husky.` } }], gameDir);
    expect(server.requests).toHaveLength(4);
  });

  it("resolves voices: providerVoice, narrator, id map, profile map, default", () => {
    const p = new ElevenLabsVoiceProvider({
      apiKey: "k",
      voices: voices({
        narrator: { elevenlabs: "narr" },
        profiles: { ada: { elevenlabs: "by_id" }, "yaşlı adam": { elevenlabs: "by_profile" } },
        elevenlabs: { defaultVoice: "fallback" },
      }),
    });
    expect(p.voiceId({ id: "a", text: "t", voice: { profile: "p", providerVoice: "own" }, speaker: "ada" })).toBe("own");
    expect(p.voiceId({ id: "a", text: "t", voice: { profile: "anlatıcı" }, speaker: "narrator" })).toBe("narr");
    expect(p.voiceId({ id: "a", text: "t", voice: { profile: "p" }, speaker: "ada" })).toBe("by_id");
    expect(p.voiceId({ id: "a", text: "t", voice: { profile: "yaşlı adam" }, speaker: "kemal" })).toBe("by_profile");
    expect(p.voiceId({ id: "a", text: "t", voice: { profile: "?" }, speaker: "x" })).toBe("fallback");
    const bare = new ElevenLabsVoiceProvider({ apiKey: "k", voices: voices({ narrator: {} }) });
    expect(() => bare.voiceId({ id: "a", text: "t", voice: { profile: "?" } })).toThrow(/ses kimliği yok/);
  });

  it("retries 429 and surfaces other errors", async () => {
    let n = 0;
    const server = await serve((_req, res) => {
      n++;
      if (n === 1) return json(res, { detail: "rate" }, 429);
      res.writeHead(200, { "content-type": "audio/mpeg" });
      res.end(fakeMp3(2));
    });
    const p = new ElevenLabsVoiceProvider({ apiKey: "k", voices: voices(), baseUrl: server.url, retryDelayMs: 1 });
    await expect(p.speak({ id: "v", text: "t", voice: { profile: "x", providerVoice: "v" }, outBase: join(tmp(), "v") })).resolves.toMatchObject({ durationMs: 52 });
    expect(n).toBe(2);

    const bad = await serve((_req, res) => json(res, { detail: "invalid_api_key" }, 401));
    const q = new ElevenLabsVoiceProvider({ apiKey: "k", voices: voices(), baseUrl: bad.url });
    await expect(q.speak({ id: "v", text: "t", voice: { profile: "x", providerVoice: "v" } })).rejects.toThrow(/HTTP 401/);
  });
});

describe("SayVoiceProvider", () => {
  it("picks the Turkish voice, applies the rate and converts to m4a", async () => {
    const fake = fakeSay();
    const dir = tmp();
    const p = new SayVoiceProvider({ voices: loadVoices(dir), runner: fake.runner });
    const out = await p.speak({ id: "voice/n1/b0", text: "-Merhaba dünya", voice: { profile: "x", tts: { pitch: 1, rate: 1.2 } }, outBase: join(dir, "b0") });
    expect(out).toEqual({ file: join(dir, "b0.m4a"), durationMs: 1400 });
    const say = fake.calls.find((c) => c.cmd === "say" && c.args[1] !== "?")!;
    expect(say.args.slice(0, 4)).toEqual(["-v", "Yelda", "-r", "210"]);
    expect(fake.calls.map((c) => c.cmd)).toEqual(["say", "say", "afconvert", "afinfo"]);
    expect(fake.calls[2]!.args.slice(0, 4)).toEqual(["-f", "m4af", "-d", "aac"]);
    // temp text and aiff are cleaned up
    expect(existsSync(join(dir, "b0.say.aiff"))).toBe(false);
    expect(existsSync(join(dir, "b0.say.txt"))).toBe(false);
    expect(await p.cacheKey({ id: "x", text: "t", voice: { profile: "x" } })).toBe("say|Yelda|175|m4a");
  });

  it("matches premium variants and fails clearly without a Turkish voice", async () => {
    const premium = new SayVoiceProvider({
      voices: loadVoices(tmp()),
      runner: fakeSay("Yelda (Premium)     tr_TR    # Merhaba\n").runner,
    });
    expect(await premium.voiceName({ id: "x", text: "t", voice: { profile: "x" } })).toBe("Yelda (Premium)");
    const none = new SayVoiceProvider({ voices: loadVoices(tmp()), runner: fakeSay("Alex  en_US    # Hi\n").runner });
    await expect(none.speak({ id: "x", text: "t", voice: { profile: "x" } })).rejects.toThrow(/Türkçe say sesi yok/);
  });
});

describe("PiperVoiceProvider", () => {
  const piper = (raw: unknown, extra: Partial<ConstructorParameters<typeof PiperVoiceProvider>[0]> = {}) => {
    const dir = tmp();
    const fake = fakePiper(extra.bin ? { bin: extra.bin } : {});
    const p = new PiperVoiceProvider({ voices: voices(raw), configDir: dir, runner: fake.runner, ...extra });
    return { dir, fake, p };
  };

  it("writes WAV with the model, speaker and length scale and reads the duration from the header", async () => {
    const { dir, fake, p } = piper({ narrator: {}, piper: { modelDir: "modeller", defaultModel: { model: "tr_TR-coklu-medium", speaker: 2 } } });
    const models = join(dir, "modeller");
    mkdirSync(models);
    const model = fakePiperModel(models, "tr_TR-coklu-medium");
    const out = await p.speak({
      id: "voice/n1/b0",
      text: "-Merhaba\n  dünya",
      voice: { profile: "x", tts: { pitch: 1, rate: 1.25 } },
      outBase: join(dir, "b0"),
    });
    expect(out).toEqual({ file: join(dir, "b0.wav"), durationMs: 1400 });
    expect(wavDurationMs(readFileSync(out.file))).toBe(1400);
    const run = fake.calls.find((c) => c.cmd === "piper")!;
    expect(run.args).toEqual(["-m", model, "-i", join(dir, "b0.piper.txt"), "-f", join(dir, "b0.piper.wav"), "-s", "2", "--length_scale", "0.8"]);
    expect(existsSync(join(dir, "b0.piper.wav"))).toBe(false);
    expect(fake.texts).toEqual(["-Merhaba dünya\n"]);
    expect(existsSync(join(dir, "b0.piper.txt"))).toBe(false);
    // no ffmpeg on the fake PATH → wav, and the format is part of the cache key
    expect(await p.cacheKey({ id: "x", text: "t", voice: { profile: "x" } })).toBe("piper|tr_TR-coklu-medium.onnx|2|1|wav|p1");
  });

  it("resolves models: narrator, id map, profile map, default; PIPER_MODEL_DIR wins; absolute paths stay", () => {
    const { dir, p } = piper(
      {
        narrator: { piper: "anlatici" },
        profiles: { ada: { piper: "ada-ses" }, "yaşlı adam": { piper: { model: "coklu.onnx", speaker: 4 } } },
        piper: { modelDir: "m", defaultModel: "varsayilan" },
      },
      { modelDir: "/opt/piper" },
    );
    expect(p.voice({ id: "a", text: "t", voice: { profile: "anlatıcı" }, speaker: "narrator" })).toEqual({ model: resolve("/opt/piper/anlatici.onnx") });
    expect(p.voice({ id: "a", text: "t", voice: { profile: "p" }, speaker: "ada" })).toEqual({ model: resolve("/opt/piper/ada-ses.onnx") });
    expect(p.voice({ id: "a", text: "t", voice: { profile: "yaşlı adam" }, speaker: "kemal" })).toEqual({ model: resolve("/opt/piper/coklu.onnx"), speaker: 4 });
    expect(p.voice({ id: "a", text: "t", voice: { profile: "?" }, speaker: "x" })).toEqual({ model: resolve("/opt/piper/varsayilan.onnx") });

    const fromConfig = new PiperVoiceProvider({ voices: voices({ narrator: {}, piper: { modelDir: "m", defaultModel: "v" } }), configDir: dir });
    expect(fromConfig.voice({ id: "a", text: "t", voice: { profile: "?" } }).model).toBe(join(dir, "m", "v.onnx"));
    const absolute = join(dir, "x", "tam.onnx");
    const abs = new PiperVoiceProvider({ voices: voices({ narrator: { piper: absolute } }), configDir: dir, modelDir: "/baska" });
    expect(abs.voice({ id: "a", text: "t", voice: { profile: "anlatıcı" }, speaker: "narrator" }).model).toBe(absolute);

    const bare = new PiperVoiceProvider({ voices: voices({ narrator: {} }), configDir: dir });
    expect(() => bare.voice({ id: "a", text: "t", voice: { profile: "?" } })).toThrow(/Piper modeli yok/);
  });

  it("uses the character rate, then the profile rate; rate 1 keeps the model default", () => {
    const { p } = piper({ narrator: { piper: "n" }, profiles: { ada: { piper: "a", rate: 0.8 } } });
    expect(p.lengthScale({ id: "a", text: "t", voice: { profile: "p", tts: { pitch: 1, rate: 2 } }, speaker: "ada" })).toBe(0.5);
    expect(p.lengthScale({ id: "a", text: "t", voice: { profile: "p" }, speaker: "ada" })).toBe(1.25);
    expect(p.lengthScale({ id: "a", text: "t", voice: { profile: "p" }, speaker: "kemal" })).toBeUndefined();
  });

  it("converts to mp3 when ffmpeg is on PATH and keeps the WAV duration", async () => {
    const dir = tmp();
    fakePiperModel(dir, "tr");
    const fake = fakePiper({ ffmpeg: true });
    const p = new PiperVoiceProvider({ voices: voices({ narrator: {}, piper: { defaultModel: "tr" } }), configDir: dir, runner: fake.runner });
    const out = await p.speak({ id: "v", text: "Selam", voice: { profile: "x" }, outBase: join(dir, "v") });
    expect(out).toEqual({ file: join(dir, "v.mp3"), durationMs: 500 });
    expect(existsSync(join(dir, "v.piper.wav"))).toBe(false);
    expect(fake.calls.map((c) => c.cmd)).toEqual(["ffmpeg", "piper", "ffmpeg"]);
    expect(fake.calls[2]!.args).toContain("libmp3lame");
    // Every line is brought to the same loudness.
    expect(fake.calls[2]!.args[fake.calls[2]!.args.indexOf("-af") + 1]).toContain("loudnorm=I=-16");
    expect(await p.cacheKey({ id: "v", text: "t", voice: { profile: "x" } })).toBe("piper|tr.onnx|0|1|mp3|p1|ln");
  });

  it("shifts the pitch with ffmpeg so the male Turkish voices can speak for women, keeping the length", async () => {
    const dir = tmp();
    fakePiperModel(dir, "tr");
    const fake = fakePiper({ ffmpeg: true });
    const p = new PiperVoiceProvider({
      voices: voices({ narrator: {}, profiles: { melis: { pitch: 1.3 } }, piper: { defaultModel: "tr", output: "wav" } }),
      configDir: dir,
      runner: fake.runner,
    });
    const out = await p.speak({ id: "v", text: "Selam", voice: { profile: "genç kadın", tts: { pitch: 1.25, rate: 1 } }, outBase: join(dir, "v") });
    expect(out).toEqual({ file: join(dir, "v.wav"), durationMs: 500 });
    const ff = fake.calls.filter((c) => c.cmd === "ffmpeg" && c.args[0] !== "-version");
    expect(ff).toHaveLength(1);
    const filter = ff[0]!.args[ff[0]!.args.indexOf("-af") + 1]!;
    const rate = wavSampleRate(fakeWav(100));
    expect(filter).toBe(`asetrate=${Math.round(rate * 1.25)},aresample=${rate},atempo=0.8,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=${rate}`);
    expect(ff[0]!.args).not.toContain("libmp3lame");
    // The profile's pitch wins over the character's; extremes are clamped; ~1 is left alone.
    expect(p.pitch({ id: "v", text: "t", voice: { profile: "x", tts: { pitch: 1.1, rate: 1 } }, speaker: "melis" })).toBe(1.3);
    expect(p.pitch({ id: "v", text: "t", voice: { profile: "x", tts: { pitch: 2, rate: 1 } } })).toBe(1.35);
    expect(p.pitch({ id: "v", text: "t", voice: { profile: "x", tts: { pitch: 1.01, rate: 1 } } })).toBe(1);
    expect(await p.cacheKey({ id: "v", text: "t", voice: { profile: "x", tts: { pitch: 0.85, rate: 1 } } })).toBe("piper|tr.onnx|0|1|wav|p0.85");

    // Without ffmpeg the pitch cannot be shifted and is left out of the cache key.
    const plain = new PiperVoiceProvider({ voices: voices({ narrator: {}, piper: { defaultModel: "tr" } }), configDir: dir, runner: fakePiper().runner });
    expect(await plain.cacheKey({ id: "v", text: "t", voice: { profile: "x", tts: { pitch: 1.25, rate: 1 } } })).toBe("piper|tr.onnx|0|1|wav|p1");
  });

  it("fails clearly: missing model, missing config, mp3 without ffmpeg, broken output", async () => {
    const dir = tmp();
    const req = { id: "v", text: "t", voice: { profile: "x" }, outBase: join(dir, "v") };
    const make = (raw: unknown, runner = fakePiper().runner) => new PiperVoiceProvider({ voices: voices(raw), configDir: dir, runner });
    await expect(make({ narrator: {}, piper: { defaultModel: "yok" } }).speak(req)).rejects.toThrow(/modeli bulunamadı/);
    writeFileSync(join(dir, "yarim.onnx"), "onnx");
    await expect(make({ narrator: {}, piper: { defaultModel: "yarim" } }).speak(req)).rejects.toThrow(/yarim\.onnx\.json/);
    fakePiperModel(dir, "tr");
    await expect(make({ narrator: {}, piper: { defaultModel: "tr", output: "mp3" } }).speak(req)).rejects.toThrow(/ffmpeg bulunamadı/);
    const broken = make({ narrator: {}, piper: { defaultModel: "tr", output: "wav" } }, async (_cmd, args) => {
      writeFileSync(args[args.indexOf("-f") + 1]!, "not a wav");
      return { stdout: "", stderr: "" };
    });
    await expect(broken.speak(req)).rejects.toThrow(/WAV değil/);
    expect(existsSync(join(dir, "v.wav"))).toBe(false);
  });

  it("is built from PIPER_BIN / PIPER_MODEL_DIR for --ses piper", async () => {
    const dir = tmp();
    const models = tmp();
    fakePiperModel(models, "tr_TR-fahrettin-medium");
    writeFileSync(join(dir, "sesler.json"), JSON.stringify({ narrator: { piper: "tr_TR-fahrettin-medium" } }));
    const fake = fakePiper({ bin: "C:\\piper\\piper.exe" });
    const p = createVoiceProvider("piper", {
      env: { PIPER_BIN: "C:\\piper\\piper.exe", PIPER_MODEL_DIR: models },
      configDir: dir,
      runner: fake.runner,
    })!;
    expect(p.name).toBe("piper");
    const out = await p.speak({ id: "v", text: "Gece.", voice: { profile: "anlatıcı" }, speaker: "narrator", outBase: join(dir, "v") });
    expect(out.durationMs).toBe(500);
    expect(fake.calls.find((c) => c.cmd === "C:\\piper\\piper.exe")!.args[1]).toBe(join(models, "tr_TR-fahrettin-medium.onnx"));
  });
});

describe("wavDurationMs / hasPlaceholder", () => {
  it("reads the data chunk past other chunks and tolerates streamed sizes", () => {
    expect(wavDurationMs(fakeWav(1234))).toBe(1234);
    expect(wavDurationMs(fakeWav(500, 16000))).toBe(500);
    const streamed = fakeWav(800);
    streamed.writeUInt32LE(0xffffffff, streamed.indexOf("data") + 4);
    expect(wavDurationMs(streamed)).toBe(800);
    expect(wavDurationMs(Buffer.from("RIFF0000WAVE"))).toBe(0);
    expect(wavDurationMs(fakeMp3(3))).toBe(0);
  });

  it("spots player-filled slots", () => {
    expect(hasPlaceholder("Merhaba {ad}.")).toBe(true);
    expect(hasPlaceholder("{soz.n3|Bir şey söylemedin} dedin.")).toBe(true);
    expect(hasPlaceholder("Süslü parantez yok.")).toBe(false);
    expect(hasPlaceholder("Boş {} kalmış.")).toBe(false);
  });
});

describe("mp3DurationMs", () => {
  it("skips an ID3 tag and counts frames", () => {
    const id3 = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 20, ...new Array(20).fill(0)]);
    expect(mp3DurationMs(Buffer.concat([id3, fakeMp3(100)]))).toBe(2612);
    expect(mp3DurationMs(Buffer.from("not audio"))).toBe(0);
  });
});

describe("voice mode", () => {
  it("otomatik: ElevenLabs with a key, the local Piper model without one", () => {
    expect(resolveVoiceMode("auto", { ELEVENLABS_API_KEY: "k" })).toBe("elevenlabs");
    expect(resolveVoiceMode("auto", { ELEVENLABS_API_KEY: "  " })).toBe("piper");
    expect(resolveVoiceMode("auto", {})).toBe("piper");
    expect(resolveVoiceMode("say", { ELEVENLABS_API_KEY: "k" })).toBe("say");
    const dir = tmp();
    expect(createVoiceProvider("auto", { env: { ELEVENLABS_API_KEY: "k" }, configDir: dir })!.name).toBe("elevenlabs");
    expect(createVoiceProvider("auto", { env: {}, configDir: dir, runner: fakePiper().runner })!.name).toBe("piper");
  });
});

describe("shipped MiniMax H3 workflow (local ComfyUI)", () => {
  it("reads its 17n+5 grid, fills every placeholder and sends the ambience into the clip", () => {
    const file = join(studioWorkflows, "minimax-h3-i2v.json");
    const settings = loadVideoDefaults(file, { width: 1, height: 1, frames: 1, fps: 1, negative: "", frameStep: 1, maxFrames: 1, audio: false });
    expect(settings).toMatchObject({ width: 1344, height: 768, frames: 124, fps: 24, frameStep: 17, frameOffset: 5, minFrames: 124, maxFrames: 243, audio: true });
    const filled = fillWorkflow(loadWorkflow(file), { prompt: "The ferry rocks.", negative: "", seed: 7, width: 1344, height: 768, image: "a.png", frames: 158, fps: 24 }) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    expect(JSON.stringify(filled)).not.toContain("{{");
    expect(filled["6"]!.inputs).toMatchObject({ width: 1344, height: 768, length: 158 });
    expect(String(filled["6"]!.inputs.prompt)).toContain("[Shot 1] The ferry rocks.");
    expect(filled["14"]!.inputs.audio).toEqual(["13", 0]);
    expect(filled["10"]!.inputs.noise_seed).toBe(7);
    const video = createVideoProvider("comfyui", { env: { COMFYUI_VIDEO_WORKFLOW: file } })!;
    expect(video.settings.frameOffset).toBe(5);
  });
});

describe("clip timing", () => {
  it("estimates speech from text and sizes clips to the model's frame steps", () => {
    expect(speechSeconds("x".repeat(26))).toBeCloseTo(2.6);
    const ltx = { fps: 24, frameStep: 8, maxFrames: 241 };
    // At least 3 s, whole seconds, at most 10 s.
    expect(clipFrames(0, ltx)).toBe(73);
    expect(clipFrames(3.2, ltx)).toBe(97);
    expect(clipFrames(42, ltx)).toBe(241);
    expect(clipFrames(42, ltx, 3)).toBe(73);
    const wan = { fps: 16, frameStep: 4, maxFrames: 81 };
    expect(clipFrames(4, wan)).toBe(65);
    expect(clipFrames(9, wan)).toBe(81);
    // MiniMax H3: 17n+5 frames, trained from 124 (~5 s) up.
    const h3 = { fps: 24, frameStep: 17, frameOffset: 5, minFrames: 124, maxFrames: 362 };
    expect(clipFrames(0, h3)).toBe(124);
    expect(clipFrames(5, h3)).toBe(124);
    expect(clipFrames(5.5, h3)).toBe(158);
    expect(clipFrames(42, h3)).toBe(243);
    expect(clipFrames(42, { ...h3, maxFrames: 362 }, 15)).toBe(362);
    expect(clipFrames(3, h3, 3)).toBe(124);
    // Lip-sync never outlasts the voice.
    expect(lipsyncFrames(3.2, ltx)).toBe(73);
    expect(lipsyncFrames(0.2, ltx)).toBe(9);
  });

  it("adds each beat to the shot on screen, and the longest branch to where it plays", () => {
    const node = {
      type: "scene",
      id: "n",
      title: "t",
      act: 1,
      tension: 2,
      beats: [
        { type: "narration", text: "x".repeat(13) },
        { type: "narration", text: "x".repeat(26), shot: "b" },
      ],
      visual: { shots: [{ id: "a", description: "a" }, { id: "b", description: "b" }, { id: "c", description: "c" }] },
      interaction: {
        type: "choice",
        options: [
          { id: "o1", text: "1", effects: [], next: "n", outcome: [{ type: "narration", text: "x".repeat(39) }] },
          { id: "o2", text: "2", effects: [], next: "n", outcome: [{ type: "narration", text: "x".repeat(13), shot: "c" }] },
        ],
      },
    } as never;
    const s = shotSeconds(node);
    expect(s.get("a")).toBeCloseTo(1.6);
    expect(s.get("b")).toBeCloseTo(2.6 + 3.6);
    expect(s.get("c")).toBeCloseTo(1.6);
  });
});

describe("checkWorkflow", () => {
  const workflow: Workflow = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: "flux-2-klein-9b-fp8.safetensors", weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: "qwen_3_8b_fp8mixed.safetensors", type: "flux2" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: "flux2-vae.safetensors" } },
    "4": { class_type: "LoadImage", inputs: { image: "{{reference}}" } },
    "5": { class_type: "SaveVideo", inputs: { images: ["4", 0], format: "auto", "format.codec": "auto" } },
    "6": { class_type: "LTXVLatentUpsampler", inputs: { samples: ["1", 0] } },
  };
  const info = {
    UNETLoader: { input: { required: { unet_name: [["flux-2-klein-9b-fp8.safetensors"]], weight_dtype: [["default", "fp8_e4m3fn"]] } } },
    // The newer object_info shape: ["COMBO", { options }].
    CLIPLoader: { input: { required: { clip_name: ["COMBO", { options: ["qwen_3_4b.safetensors"] }], type: ["COMBO", { options: ["stable_diffusion", "ltxv"] }] } } },
    VAELoader: { input: { required: { vae_name: [["flux2\\flux2-vae.safetensors"]] } } },
    LoadImage: { input: { required: { image: [["a.png"]] } } },
    SaveVideo: { input: { required: { images: ["IMAGE"], format: [["auto", "mp4"]] } } },
  };

  it("names unknown nodes, missing models, models in a subfolder and unknown choices", () => {
    const issues = checkWorkflow(workflow, info);
    expect(issues).toEqual([
      { kind: "model", node: "2", classType: "CLIPLoader", input: "clip_name", value: "qwen_3_8b_fp8mixed.safetensors" },
      { kind: "deger", node: "2", classType: "CLIPLoader", input: "type", value: "flux2" },
      { kind: "model", node: "3", classType: "VAELoader", input: "vae_name", value: "flux2-vae.safetensors", seenAs: "flux2\\flux2-vae.safetensors" },
      { kind: "dugum", node: "6", classType: "LTXVLatentUpsampler" },
    ]);
  });

  it("passes the shipped LTX and klein 9B workflows against a ComfyUI that has their nodes and files", () => {
    const files = ["flux2-klein9b-txt2img.json", "flux2-klein9b-ref2.json", "ltx25-i2v-distilled.json", "ltx25-a2v-distilled.json"].map((f) => join(studioWorkflows, f));
    if (!files.every(existsSync)) return;
    const all: Record<string, { input: { required: Record<string, unknown[]> } }> = {};
    for (const file of files) {
      for (const node of Object.values(loadWorkflow(file)) as { class_type: string; inputs: Record<string, unknown> }[]) {
        const entry = (all[node.class_type] ??= { input: { required: {} } });
        for (const [k, v] of Object.entries(node.inputs)) {
          if (typeof v === "string" && !v.includes("{{")) entry.input.required[k] = [[...(((entry.input.required[k]?.[0] as string[]) ?? [])), v]];
        }
      }
    }
    for (const file of files) expect(checkWorkflow(loadWorkflow(file), all), file).toEqual([]);
    delete all.LTXVAudioVAEDecode;
    expect(checkWorkflow(loadWorkflow(files[2]!), all).map((i) => i.classType)).toEqual(["LTXVAudioVAEDecode"]);
  });
});
