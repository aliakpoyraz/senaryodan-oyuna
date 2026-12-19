import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadWorkflow, wavDurationMs, type Workflow } from "@oyun/uretim";
import { checkReadiness, measuredRates, solidPng, STAMP, toneWav, type Finding } from "../src/hazirlik";
import { fakeServer, json, PNG, tempDir, type FakeServer } from "../../uretim/test/helpers";

const configDir = fileURLToPath(new URL("../../../studio/uretim/", import.meta.url));
const workflowDir = join(configDir, "comfyui");
const FILES = ["flux2-klein9b-txt2img.json", "flux2-klein9b-ref.json", "flux2-klein9b-ref2.json", "ltx25-i2v-distilled.json", "ltx25-a2v-distilled.json"];
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from("fake-mp4")]);
const GiB = 1024 ** 3;

let cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});
const tmp = () => {
  const t = tempDir("hazirlik-");
  cleanups.push(t.cleanup);
  return t.dir;
};
const serve = async (...args: Parameters<typeof fakeServer>): Promise<FakeServer> => {
  const s = await fakeServer(...args);
  cleanups.push(() => s.close());
  return s;
};

/** object_info that offers exactly what the shipped workflows use, minus `drop` (model files or classes). */
function objectInfo(drop: string[] = []): Record<string, unknown> {
  const info: Record<string, { input: { required: Record<string, unknown[]> } }> = {};
  for (const file of FILES) {
    for (const node of Object.values(loadWorkflow(join(workflowDir, file))) as { class_type: string; inputs: Record<string, unknown> }[]) {
      if (drop.includes(node.class_type)) continue;
      const entry = (info[node.class_type] ??= { input: { required: {} } });
      for (const [k, v] of Object.entries(node.inputs)) {
        if (typeof v !== "string" || v.includes("{{") || drop.includes(v)) continue;
        const have = (entry.input.required[k]?.[0] as string[] | undefined) ?? [];
        entry.input.required[k] = [[...have, v]];
      }
    }
  }
  return info;
}

/** A ComfyUI that runs everything: images for SaveImage graphs, an mp4 for SaveVideo ones. */
async function fakeComfy(opts: { info?: Record<string, unknown>; vram?: number; ram?: number; fail?: string } = {}) {
  const queued: Workflow[] = [];
  const server = await serve((req, res) => {
    const path = req.url.split("?")[0]!;
    if (path === "/system_stats") {
      return json(res, {
        system: { comfyui_version: "0.9.1", ram_total: opts.ram ?? 64 * GiB },
        devices: [{ name: "cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync", type: "cuda", vram_total: opts.vram ?? 24 * GiB }],
      });
    }
    if (path === "/queue") return json(res, { queue_running: [], queue_pending: [] });
    if (path === "/object_info") return json(res, opts.info ?? objectInfo());
    if (path === "/upload/image") return json(res, { name: /filename="([^"]+)"/.exec(req.body.toString("latin1"))?.[1], subfolder: "", type: "input" });
    if (path === "/prompt") {
      queued.push((JSON.parse(req.body.toString()) as { prompt: Workflow }).prompt);
      return json(res, { prompt_id: `p${queued.length}`, node_errors: {} });
    }
    if (path.startsWith("/history/")) {
      const id = path.slice("/history/".length);
      const prompt = queued[Number(id.slice(1)) - 1]!;
      const isVideo = JSON.stringify(prompt).includes('"SaveVideo"');
      if (opts.fail && isVideo) {
        return json(res, { [id]: { outputs: {}, status: { status_str: "error", completed: false, messages: [["execution_error", { node_id: "45", node_type: "SamplerCustomAdvanced", exception_message: opts.fail }]] } } });
      }
      const filename = isVideo ? `${id}.mp4` : `${id}.png`;
      return json(res, { [id]: { outputs: { "9": { images: [{ filename, subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true } } });
    }
    if (path === "/view") {
      const mp4 = req.url.includes(".mp4");
      res.writeHead(200, { "content-type": mp4 ? "video/mp4" : "image/png" });
      return res.end(mp4 ? MP4 : PNG);
    }
    res.statusCode = 404;
    res.end();
  });
  return { server, queued };
}

const classOf = (w: Workflow, type: string) => Object.values(w).find((n) => (n as { class_type: string }).class_type === type) as { inputs: Record<string, unknown> } | undefined;
const texts = (findings: Finding[], level: Finding["level"]) => findings.filter((f) => f.level === level).map((f) => f.text);

describe.skipIf(!FILES.every((f) => existsSync(join(workflowDir, f))))("kitap hazirlik", () => {
  const settings = { image: "comfyui", video: "comfyui", voice: "browser", lipsync: true, general: false } as const;

  it("checks ComfyUI, runs the worst-case test production once and keeps its timings", async () => {
    const studio = tmp();
    const { server, queued } = await fakeComfy();
    const env = { COMFYUI_URL: server.url, COMFYUI_GORSEL: "klein9b" };
    const report = await checkReadiness({ studio, configDir, env, ...settings });
    expect(texts(report.findings, "hata")).toEqual([]);
    expect(report.ready).toBe(true);
    expect(texts(report.findings, "tamam")[0]).toBe(`ComfyUI ${server.url} (sürüm 0.9.1; NVIDIA GeForce RTX 4090, 24,0 GB VRAM; 64,0 GB RAM)`);
    expect(texts(report.findings, "tamam")).toContain(`iş akışları (${FILES.join(", ")}): düğümler ve modeller tamam`);

    // Portrait, a shot with one and with two references, the longest clip, one lip-sync clip.
    expect(queued).toHaveLength(5);
    expect(queued.filter((w) => classOf(w, "ReferenceLatent")).length).toBe(2);
    const clip = queued[3]!;
    expect(classOf(clip, "EmptyLTXVLatentVideo")!.inputs).toMatchObject({ width: 960, height: 544, length: 241 });
    const lip = queued[4]!;
    expect(classOf(lip, "TrimAudioDuration")!.inputs.duration).toBe(3);
    expect(classOf(lip, "LoadAudio")!.inputs.audio).toMatch(/\.wav$/);

    const stamp = JSON.parse(readFileSync(join(studio, STAMP), "utf8")) as { rates: { image: { seconds: number }; clip: { seconds: number } } };
    expect(stamp.rates.image.seconds).toBeGreaterThanOrEqual(0);
    expect(Object.keys(measuredRates(studio, env, configDir)).sort()).toEqual(["URETIM_GORSEL_SN", "URETIM_KLIP_SN"]);
    expect(measuredRates(studio, { ...env, URETIM_KLIP_SN: "500" }, configDir)).not.toHaveProperty("URETIM_KLIP_SN");

    // Same ComfyUI, GPU and workflows: the test production is not repeated.
    const again = await checkReadiness({ studio, configDir, env, ...settings });
    expect(queued).toHaveLength(5);
    expect(texts(again.findings, "tamam").some((t) => t.includes("tekrarlanmadı"))).toBe(true);
    await checkReadiness({ studio, configDir, env, ...settings, smoke: "always" });
    expect(queued).toHaveLength(10);
  });

  it("names a missing model with its installer, an unknown node, and runs nothing", async () => {
    const { server, queued } = await fakeComfy({ info: objectInfo(["ltx-2.5-video-vae-bf16.safetensors", "LTXVLatentUpsampler"]), vram: 12 * GiB, ram: 32 * GiB });
    const report = await checkReadiness({ studio: tmp(), configDir, env: { COMFYUI_URL: server.url, COMFYUI_GORSEL: "klein9b" }, ...settings });
    expect(report.ready).toBe(false);
    const errors = report.findings.filter((f) => f.level === "hata");
    expect(errors.map((f) => f.text)).toEqual([
      "model eksik: ltx-2.5-video-vae-bf16.safetensors (VAELoader, ltx25-i2v-distilled.json)",
      'ComfyUI "LTXVLatentUpsampler" düğümünü tanımıyor (ltx25-i2v-distilled.json)',
    ]);
    expect(errors[0]!.fix).toMatch(/ltx-kur\.cmd/);
    expect(errors[1]!.fix).toMatch(/güncelleyin/);
    expect(texts(report.findings, "uyari").join("\n")).toMatch(/12,0 GB VRAM.*\n.*32,0 GB[\s\S]*deneme üretimi yapılmadı/);
    expect(queued).toHaveLength(0);
  });

  it("explains an out-of-memory failure in the test production", async () => {
    const { server } = await fakeComfy({ fail: "Allocation on device 0 would exceed allowed memory. (out of memory)" });
    const report = await checkReadiness({ studio: tmp(), configDir, env: { COMFYUI_URL: server.url, COMFYUI_GORSEL: "klein9b" }, ...settings });
    expect(report.ready).toBe(false);
    const error = report.findings.find((f) => f.level === "hata")!;
    expect(error.text).toMatch(/^deneme üretimi başarısız \(klip\): ComfyUI üretimi hata verdi \(hazirlik-klip\): SamplerCustomAdvanced \(düğüm 45\): Allocation on device/);
    expect(error.fix).toMatch(/--reserve-vram 2/);
  });

  it("stops when ComfyUI is not there", async () => {
    const closed = await serve(() => undefined);
    const url = closed.url;
    await closed.close();
    const report = await checkReadiness({ studio: tmp(), configDir, env: { COMFYUI_URL: url }, ...settings });
    expect(report.ready).toBe(false);
    expect(report.findings[0]).toMatchObject({ level: "hata", text: `ComfyUI'ye ulaşılamadı: ${url}` });
  });

  it("reads ElevenLabs credits and voice slots when the key is set", async () => {
    let sub = { tier: "creator", character_count: 90_000, character_limit: 110_000, voice_slots_used: 27, voice_limit: 30 };
    const eleven = await serve((req, res) => {
      if (req.headers["xi-api-key"] !== "anahtar") return json(res, { detail: "invalid" }, 401);
      return json(res, sub);
    });
    const env = { ELEVENLABS_API_KEY: "anahtar", ELEVENLABS_API_URL: eleven.url };
    const voiceOnly = { studio: tmp(), configDir, env, voice: "auto", general: false } as const;
    let report = await checkReadiness(voiceOnly);
    expect(report.ready).toBe(true);
    expect(texts(report.findings, "bilgi")).toEqual(["ses: ElevenLabs (ELEVENLABS_API_KEY var; kredi harcar)"]);
    expect(texts(report.findings, "tamam")).toEqual(["ElevenLabs (creator): kalan 20.000 kredi, boş ses yeri 3"]);
    expect(texts(report.findings, "uyari")).toHaveLength(2);
    sub = { ...sub, character_count: 0, voice_slots_used: 0 };
    expect(texts((await checkReadiness(voiceOnly)).findings, "uyari")).toEqual([]);
    report = await checkReadiness({ ...voiceOnly, env: { ...env, ELEVENLABS_API_KEY: "yanlis" } });
    expect(report.ready).toBe(false);
    expect(texts(report.findings, "hata")).toEqual(["ElevenLabs anahtarı geçersiz"]);
  });

  it("checks this computer: Node, disk and the browser", async () => {
    const report = await checkReadiness({ studio: tmp(), configDir, env: {}, browser: async () => false });
    expect(report.findings[0]!.text).toBe(`Node ${process.versions.node}`);
    expect(report.findings.some((f) => f.text.startsWith("disk: "))).toBe(true);
    expect(texts(report.findings, "hata")).toEqual(["Chrome ya da Edge başlatılamadı: arayüz hakemi ekran görüntüsü olmadan karar veremez"]);
  });
});

describe("test media", () => {
  it("writes a valid grey PNG and a voice-length WAV", () => {
    const png = solidPng(64, 36);
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(64);
    expect(wavDurationMs(toneWav(3))).toBe(3000);
  });
});
