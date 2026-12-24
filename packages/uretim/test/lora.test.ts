import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createImageProvider, defaultConfigDir, loadWorkflow, loraJob, planLoras, prepareLoras, readRegistry, type ImageProvider, type ImageRequest, type Workflow } from "../src";
import { fakeServer, json, miniGame, PNG, tempDir, type FakeServer } from "./helpers";

const studioWorkflows = join(defaultConfigDir(), "comfyui");
let servers: FakeServer[] = [];
let cleanups: (() => void)[] = [];
afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  cleanups.forEach((c) => c());
  servers = [];
  cleanups = [];
});
const tmp = () => {
  const t = tempDir();
  cleanups.push(t.cleanup);
  return t.dir;
};

async function comfy() {
  const queued: Workflow[] = [];
  const server = await fakeServer((req, res) => {
    const path = req.url.split("?")[0]!;
    if (req.method === "POST" && path === "/prompt") {
      queued.push((JSON.parse(req.body.toString()) as { prompt: Workflow }).prompt);
      return json(res, { prompt_id: `p${queued.length}`, number: queued.length, node_errors: {} });
    }
    if (path.startsWith("/history/")) {
      const id = decodeURIComponent(path.slice("/history/".length));
      return json(res, { [id]: { outputs: { "10": { images: [{ filename: "x.png", subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true } } });
    }
    if (path === "/view") {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(PNG);
    }
    res.statusCode = 404;
    res.end();
  });
  servers.push(server);
  return { server, queued };
}

describe("character LoRA images (COMFYUI_GORSEL=zimage-lora)", () => {
  it("chains the LoRAs of up to two characters, writes their trigger words first and needs no pictures", async () => {
    const { server, queued } = await comfy();
    const dir = tmp();
    const registry = join(dir, "loralar.json");
    writeFileSync(registry, JSON.stringify({ characters: { ada: { lora: "sada1.safetensors", trigger: "sada1" }, kaptan: { lora: "skap1.safetensors", trigger: "skap1", strength: 0.5 } } }));
    const env = { COMFYUI_URL: server.url, COMFYUI_GORSEL: "zimage-lora", LORA_KAYIT: registry };
    const provider = createImageProvider("comfyui", { env, configDir: join(studioWorkflows, "..") })!;
    expect(provider.referenceImages).toBe(false);
    expect(provider.maxReferences).toBe(2);
    const base: Omit<ImageRequest, "id"> = { prompt: "on the deck", width: 1536, height: 864, seed: 3 };
    await provider.generate({ id: "a", ...base, characters: ["ada"], outBase: join(dir, "a") });
    await provider.generate({ id: "b", ...base, characters: ["kaptan", "ada", "ada"], outBase: join(dir, "b") });
    await provider.generate({ id: "c", ...base, characters: ["yok"], outBase: join(dir, "c") });
    const [one, two, none] = queued as Record<string, { class_type: string; inputs: Record<string, unknown> }>[];
    expect(one!.lora1!.inputs).toMatchObject({ lora_name: "sada1.safetensors", strength_model: 0.8 });
    expect(one!["4"]!.inputs.text).toBe("sada1. on the deck");
    expect(two!.lora1!.inputs).toMatchObject({ lora_name: "skap1.safetensors", strength_model: 0.5 });
    expect(two!.lora2!.inputs).toMatchObject({ lora_name: "sada1.safetensors", strength_model: 0.8 });
    expect(two!["4"]!.inputs.text).toBe("skap1, sada1. on the deck");
    expect(none!.lora1).toBeUndefined();
    expect(none!["5"]!.inputs.text).toBe("on the deck");
    // A new LoRA changes the cache key: images made before it are made again.
    const before = provider.cacheKey();
    writeFileSync(registry, JSON.stringify({ characters: {} }));
    expect(createImageProvider("comfyui", { env, configDir: join(studioWorkflows, "..") })!.cacheKey()).not.toBe(before);
  });

  it("ships one- and two-LoRA Z-Image graphs with every placeholder", () => {
    for (const f of ["zimage-lora1.json", "zimage-lora2.json"]) {
      const text = JSON.stringify(loadWorkflow(join(studioWorkflows, f)));
      for (const p of ["prompt", "seed", "width", "height", "lora1", "lora1_strength"]) expect(text).toContain(`{{${p}}}`);
    }
    expect(JSON.stringify(loadWorkflow(join(studioWorkflows, "zimage-lora2.json")))).toContain("{{lora2_strength}}");
  });
});

describe("kitap lora", () => {
  const fakeImages = (made: ImageRequest[]): ImageProvider => ({
    name: "comfyui",
    maxReferences: 2,
    cacheKey: () => "fake",
    generate: async (req) => {
      made.push(req);
      const file = `${req.outBase}.png`;
      writeFileSync(file, PNG);
      return { file, mime: "image/png" };
    },
  });

  it("plans the most-seen characters with ASCII trigger words", () => {
    const plans = planLoras(miniGame(), "/runs/20261224-ostim", { LORA_VERI_DIR: "/veri" });
    expect(plans.map((p) => p.id).sort()).toEqual(["ada", "kaptan"]);
    for (const p of plans) {
      expect(p.trigger).toMatch(/^s[a-z0-9]+$/);
      expect(p.lora).toBe(`${p.trigger}.safetensors`);
      expect(p.folder).toBe(join("/veri", p.id));
    }
    expect(planLoras(miniGame(), "/r", { LORA_EN_COK: "1" })).toHaveLength(1);
  });

  it("makes ~30 captioned pictures from the main picture, trains one character per --tek call and registers it", async () => {
    const run = tmp();
    const loras = join(run, "comfy-loras");
    const out = join(run, "cikti");
    mkdirSync(loras);
    const env = { LORA_VERI_DIR: join(run, "egitim"), COMFY_LORA_DIR: loras, LORA_CIKTI_DIR: out, AI_TOOLKIT_DIR: join(run, "toolkit"), LORA_GORSEL: "5" };
    const made: ImageRequest[] = [];
    const jobs: string[] = [];
    const train = async (job: string, _log: string, plan: { lora: string }) => {
      jobs.push(job);
      const dir = join(out, plan.lora.replace(/\.safetensors$/, ""));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, plan.lora), "lora");
    };
    const opts = { game: miniGame(), runDir: run, env, imageProvider: fakeImages(made), train, freeComfy: async () => {}, configDir: join(studioWorkflows, ".."), one: true };

    const first = await prepareLoras(opts);
    expect(first.trained).toHaveLength(1);
    expect(first.remaining).toHaveLength(1);
    const plan = first.plans.find((p) => p.id === first.trained[0])!;
    // ana.png drawn once, then 5 training pictures with Picture 1 = ana.png.
    expect(made.filter((r) => r.id.endsWith("/ana"))).toHaveLength(2);
    const set = made.filter((r) => r.id.startsWith(`lora/${plan.id}/`) && !r.id.endsWith("/ana"));
    expect(set).toHaveLength(5);
    expect(set.every((r) => r.references?.[0] === join(plan.folder, "ana.png"))).toBe(true);
    expect(readFileSync(join(plan.folder, `${plan.trigger}_01.txt`), "utf8")).toMatch(new RegExp(`^${plan.trigger}, full body, waving hello`));
    const job = JSON.parse(readFileSync(jobs[0]!, "utf8"));
    expect(job.config.process[0]).toMatchObject({ trigger_word: plan.trigger, datasets: [{ folder_path: plan.folder, resolution: [512] }], train: { steps: 2000 }, model: { arch: "zimage:turbo" } });
    expect(existsSync(join(loras, plan.lora))).toBe(true);
    expect(readRegistry(join(run, "lora", "loralar.json")).characters[plan.id]).toEqual({ lora: plan.lora, trigger: plan.trigger });

    // Second call: the first is skipped, the other one trains; nothing is drawn twice.
    const again = await prepareLoras(opts);
    expect(again.trained).toEqual(first.remaining);
    expect(again.remaining).toEqual([]);
    expect(made.filter((r) => r.id.startsWith(`lora/${plan.id}/`))).toHaveLength(6);
  });

  it("uses a main picture put there by hand (ChatGPT) instead of drawing one", async () => {
    const run = tmp();
    const env = { LORA_VERI_DIR: join(run, "egitim"), LORA_GORSEL: "2" };
    mkdirSync(join(run, "egitim", "ada"), { recursive: true });
    writeFileSync(join(run, "egitim", "ada", "ana.jpg"), PNG);
    const made: ImageRequest[] = [];
    await prepareLoras({ game: miniGame(), runDir: run, env, imageProvider: fakeImages(made), only: ["ada"], dataOnly: true, configDir: join(studioWorkflows, "..") });
    expect(made.map((r) => r.id)).toEqual(["lora/ada/1", "lora/ada/2"]);
    expect(made[0]!.references).toEqual([join(run, "egitim", "ada", "ana.jpg")]);
  });

  it("writes the hoca's AI Toolkit job", () => {
    const job = loraJob({ id: "ada", name: "Ada", trigger: "sada1", lora: "sada1.safetensors", folder: "C:\\oyunork\\egitim\\ada", shots: 3, model: "zimage" }, "D:\\lora_cikti");
    const p = (job.config as { name: string; process: Record<string, unknown>[] }).process[0]!;
    expect((job.config as { name: string }).name).toBe("sada1");
    expect(p).toMatchObject({ training_folder: "D:\\lora_cikti", network: { linear: 16, linear_alpha: 16 }, train: { lr: 0.0001, optimizer: "adamw8bit" }, model: { qtype: "qfloat8", assistant_lora_path: expect.stringContaining("training_adapter_v2") } });
  });

  it("writes an SDXL job on the RealVisXL checkpoint at 1024 px", () => {
    const job = loraJob({ id: "ada", name: "Ada", trigger: "sada1", lora: "sada1-sdxl.safetensors", folder: "C:\\veri\\ada", shots: 3, model: "sdxl" }, "D:\\lora_cikti", 2000, undefined, "C:\\ckpt\\RealVisXL_V5.0_fp16.safetensors");
    const p = (job.config as { name: string; process: Record<string, unknown>[] }).process[0]!;
    expect((job.config as { name: string }).name).toBe("sada1-sdxl");
    expect(p).toMatchObject({ network: { linear: 32 }, datasets: [{ resolution: [1024] }], train: { noise_scheduler: "ddpm", train_text_encoder: false }, model: { arch: "sdxl", is_xl: true, name_or_path: "C:\\ckpt\\RealVisXL_V5.0_fp16.safetensors" } });
    expect(JSON.stringify(p)).not.toContain("zimage");
  });
});

describe("photorealistic SDXL LoRAs (COMFYUI_GORSEL=sdxl-lora)", () => {
  const fakeImages = (made: ImageRequest[]): ImageProvider => ({
    name: "comfyui",
    maxReferences: 2,
    cacheKey: () => "fake",
    generate: async (req) => {
      made.push(req);
      const file = `${req.outBase}.png`;
      writeFileSync(file, PNG);
      return { file, mime: "image/png" };
    },
  });

  it("draws with RealVisXL and chains LoRA loaders on model and clip", async () => {
    const { server, queued } = await comfy();
    const dir = tmp();
    const registry = join(dir, "loralar.json");
    writeFileSync(registry, JSON.stringify({ characters: { ada: { lora: "sada1-sdxl.safetensors", trigger: "sada1" }, kaptan: { lora: "skap1-sdxl.safetensors", trigger: "skap1" } } }));
    const env = { COMFYUI_URL: server.url, COMFYUI_GORSEL: "sdxl-lora", LORA_KAYIT: registry };
    const provider = createImageProvider("comfyui", { env, configDir: join(studioWorkflows, "..") })!;
    expect(provider.referenceImages).toBe(false);
    const base: Omit<ImageRequest, "id"> = { prompt: "in the lab", negative: "text", width: 1280, height: 720, seed: 5 };
    await provider.generate({ id: "a", ...base, characters: ["ada", "kaptan"], outBase: join(dir, "a") });
    await provider.generate({ id: "b", ...base, outBase: join(dir, "b") });
    const [two, none] = queued as Record<string, { class_type: string; inputs: Record<string, unknown> }>[];
    expect(two!["1"]!.inputs.ckpt_name).toBe("RealVisXL_V5.0_fp16.safetensors");
    expect(two!.lora1!.inputs).toMatchObject({ lora_name: "sada1-sdxl.safetensors", strength_model: 0.8, strength_clip: 0.8, model: ["1", 0], clip: ["1", 1] });
    expect(two!.lora2!.inputs).toMatchObject({ lora_name: "skap1-sdxl.safetensors", model: ["lora1", 0], clip: ["lora1", 1] });
    expect(two!["5"]!.inputs.model).toEqual(["lora2", 0]);
    expect(two!["2"]!.inputs).toMatchObject({ text: "sada1, skap1. in the lab", clip: ["lora2", 1] });
    expect(String(two!["3"]!.inputs.text)).toMatch(/^text, cartoon/);
    expect(two!["4"]!.inputs).toMatchObject({ width: 1280, height: 720 });
    // Detail pass at 1.5x with the same LoRA model, then back to the asked size.
    expect(two!["9"]!.inputs).toMatchObject({ model: ["lora2", 0], denoise: 0.4, latent_image: ["8", 0] });
    expect(two!["10"]!.inputs).toMatchObject({ width: 1280, height: 720, image: ["6", 0] });
    expect(two!["7"]!.inputs.images).toEqual(["10", 0]);
    expect(none!.lora1).toBeUndefined();
    expect(none!["2"]!.inputs.clip).toEqual(["1", 1]);
  });

  it("plans -sdxl LoRAs, draws the main picture with RealVisXL and retrains a run that had Z-Image LoRAs", async () => {
    const run = tmp();
    const loras = join(run, "comfy-loras");
    const out = join(run, "cikti");
    mkdirSync(loras);
    const ckpt = join(run, "RealVisXL_V5.0_fp16.safetensors");
    writeFileSync(ckpt, "x");
    const env = { LORA_VERI_DIR: join(run, "egitim"), COMFY_LORA_DIR: loras, LORA_CIKTI_DIR: out, AI_TOOLKIT_DIR: join(run, "toolkit"), LORA_GORSEL: "2", COMFYUI_GORSEL: "sdxl-lora", SDXL_CKPT: ckpt };
    // A Z-Image LoRA from before the switch is not an SDXL one.
    const zplan = planLoras(miniGame(), run, { ...env, COMFYUI_GORSEL: "zimage-lora" }).find((p) => p.id === "ada")!;
    mkdirSync(join(run, "lora"), { recursive: true });
    writeFileSync(join(loras, zplan.lora), "z");
    writeFileSync(join(run, "lora", "loralar.json"), JSON.stringify({ characters: { ada: { lora: zplan.lora, trigger: zplan.trigger } } }));
    const made: ImageRequest[] = [];
    const mains: ImageRequest[] = [];
    const jobs: string[] = [];
    const train = async (job: string, _log: string, plan: { lora: string }) => {
      jobs.push(job);
      const d = join(out, plan.lora.replace(/\.safetensors$/, ""));
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, plan.lora), "lora");
    };
    const summary = await prepareLoras({ game: miniGame(), runDir: run, env, imageProvider: fakeImages(made), mainImageProvider: fakeImages(mains), train, freeComfy: async () => {}, configDir: join(studioWorkflows, ".."), only: ["ada"] });
    expect(summary.trained).toEqual(["ada"]);
    const plan = summary.plans[0]!;
    expect(plan.lora).toBe(`${zplan.trigger}-sdxl.safetensors`);
    expect(mains.map((r) => r.id)).toEqual(["lora/ada/ana"]);
    expect(made.every((r) => r.references?.length === 1)).toBe(true);
    const job = JSON.parse(readFileSync(jobs[0]!, "utf8"));
    expect(job.config.process[0]).toMatchObject({ datasets: [{ resolution: [1024] }], model: { arch: "sdxl", name_or_path: ckpt } });
    expect(readRegistry(join(run, "lora", "loralar.json")).characters.ada!.lora).toBe(plan.lora);
  });
});
