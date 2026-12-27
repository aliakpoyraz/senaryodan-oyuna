import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseGame, type Game } from "@oyun/schema";
import {
  checkProduction,
  ComfyUIProvider,
  ElevenLabsVoiceProvider,
  estimateProduction,
  formatDuration,
  loadVoices,
  produce,
  PiperVoiceProvider,
  pruneAssets,
  SayVoiceProvider,
  UretimHatasi,
  VoiceConfig,
  voiceAssetId,
  type ImageProvider,
  type VideoProvider,
  type VideoRequest,
  type VoiceProvider,
  type Workflow,
} from "../src";
import { fakeMp3, fakePiper, fakePiperModel, fakeSay, fakeServer, json, miniGame, PNG, tempDir, writeConfig, type FakeServer } from "./helpers";

const TXT2IMG: Workflow = {
  "6": { class_type: "CLIPTextEncode", inputs: { text: "{{prompt}}" } },
  "3": { class_type: "KSampler", inputs: { seed: "{{seed}}", w: "{{width}}", h: "{{height}}", n: "{{negative}}" } },
};
const REF: Workflow = { ...TXT2IMG, "11": { class_type: "LoadImage", inputs: { image: "{{reference}}" } } };

let comfy: FakeServer;
let queued: Workflow[];
let gameDir: string;
let configDir: string;
let cleanups: (() => void)[];

beforeEach(async () => {
  queued = [];
  comfy = await fakeServer((req, res) => {
    const path = req.url.split("?")[0]!;
    if (path === "/prompt") {
      queued.push((JSON.parse(req.body.toString()) as { prompt: Workflow }).prompt);
      return json(res, { prompt_id: `p${queued.length}`, node_errors: {} });
    }
    if (path === "/upload/image") return json(res, { name: /filename="([^"]+)"/.exec(req.body.toString("latin1"))?.[1], subfolder: "", type: "input" });
    if (path.startsWith("/history/")) {
      const id = path.slice(9);
      return json(res, { [id]: { outputs: { "9": { images: [{ filename: `${id}.png`, subfolder: "", type: "output" }] } }, status: { completed: true } } });
    }
    if (path === "/view") {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(Buffer.concat([PNG, Buffer.from(req.url)]));
    }
    res.statusCode = 404;
    res.end();
  });
  const g = tempDir();
  const c = tempDir();
  gameDir = g.dir;
  configDir = c.dir;
  writeConfig(configDir);
  cleanups = [g.cleanup, c.cleanup];
});

afterEach(async () => {
  await comfy.close();
  cleanups.forEach((c) => c());
});

function providers() {
  const say = fakeSay();
  return {
    say,
    image: new ComfyUIProvider({ url: comfy.url, workflow: TXT2IMG, referenceWorkflow: REF, pollMs: 5 }),
    voice: new SayVoiceProvider({ voices: loadVoices(configDir), runner: say.runner }),
  };
}

const sayRuns = (calls: { cmd: string; args: string[] }[]) => calls.filter((c) => c.cmd === "say" && c.args[1] !== "?").length;

async function full(game: Game = miniGame(), p = providers(), extra: Partial<Parameters<typeof produce>[1]> = {}) {
  const lines: string[] = [];
  const out = await produce(game, {
    gameDir,
    image: "comfyui",
    voice: "say",
    configDir,
    providers: { image: p.image, voice: p.voice },
    log: (l) => lines.push(l),
    ...extra,
  });
  return { out, lines, p };
}

describe("produce", () => {
  it("fixture is a valid game", () => {
    expect(parseGame(miniGame()).ok).toBe(true);
  });

  it("makes portraits, shots, cover and every voiced beat, and registers them", async () => {
    const input = miniGame();
    const { out } = await full(input);

    expect(input.assets).toBeUndefined(); // input is not mutated
    expect(parseGame(out).ok).toBe(true);
    expect(out.world.characters.map((c) => c.portrait)).toEqual(["img/portrait/ada", "img/portrait/kaptan"]);
    expect(out.meta.cover).toBe("img/cover");
    const n1 = out.nodes[0]!;
    expect(n1.visual!.shots.map((s) => s.asset)).toEqual(["img/shot/n1/s1", "img/shot/n1/s2"]);

    const voiced = Object.keys(out.assets!).filter((k) => k.startsWith("voice/")).sort();
    expect(voiced).toEqual([
      "voice/n1/b0",
      "voice/n1/b1",
      "voice/n1/goster/o0",
      "voice/n2/b0",
      "voice/n2/dolap/s0",
      "voice/n2/kutu/s0",
      "voice/son/b0",
    ]);
    expect(n1.beats.map((b) => b.voice)).toEqual(["voice/n1/b0", "voice/n1/b1"]);

    for (const [id, asset] of Object.entries(out.assets!)) {
      expect(asset.src.startsWith(`assets/${id}.`)).toBe(true);
      expect(asset.src).not.toMatch(/^\//);
      expect(asset.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(statSync(join(gameDir, asset.src)).size).toBeGreaterThan(0);
      if (asset.kind === "audio") expect(asset.durationMs).toBeGreaterThan(0);
    }
    expect(out.assets!["img/shot/n1/s1"]!.src).toMatch(/^assets\/img\/shot\/n1\/s1\.[0-9a-f]{16}\.png$/);
    expect(out.assets!["voice/n1/b0"]!.src).toMatch(/^assets\/voice\/n1\/b0\.[0-9a-f]{16}\.m4a$/);

    // 2 portraits + 3 shots + cover; only the character shots use the reference workflow.
    expect(queued).toHaveLength(6);
    expect(queued.filter((w) => "11" in w)).toHaveLength(2);
    expect(comfy.requests.filter((r) => r.url === "/upload/image")).toHaveLength(2);
    // framing and style suffix are in the prompt
    const prompts = queued.map((w) => (w["6"] as { inputs: { text: string } }).inputs.text);
    expect(prompts.some((t) => t.startsWith("wide establishing shot, 24mm lens, deep focus, ferry deck at night, photorealistic 35mm film still"))).toBe(true);
    expect(prompts.some((t) => t.includes("grey beard, navy coat") && t.includes("plain mid-grey studio backdrop"))).toBe(true);

    expect(checkProduction(out, gameDir, { image: "comfyui", voice: "say" })).toEqual({ passed: true, findings: [] });
  });

  it("narration uses the narrator voice and lines the character rate", async () => {
    const { p } = await full();
    const sayCalls = p.say.calls.filter((c) => c.cmd === "say" && c.args[1] !== "?");
    const rates = sayCalls.map((c) => c.args[3]);
    expect(rates).toContain("175"); // narrator and kaptan: no rate → 175
    expect(rates).toContain("210"); // ada: 175 × 1.2
    expect(new Set(sayCalls.map((c) => c.args[1]))).toEqual(new Set(["Yelda"]));
  });

  it("skips everything cached, even for a fresh game.json without assets", async () => {
    await full();
    const queuedBefore = queued.length;
    const p = providers();
    const again = await full(miniGame(), p);
    expect(queued.length).toBe(queuedBefore);
    expect(sayRuns(p.say.calls)).toBe(0);
    expect(again.lines.every((l) => l.endsWith("önbellekte"))).toBe(true);
    expect(checkProduction(again.out, gameDir, { image: "comfyui", voice: "say" }).passed).toBe(true);
  });

  it("regenerates only what changed", async () => {
    const first = await full();
    const changed = structuredClone(first.out);
    changed.nodes[2]!.beats[0]!.text = "Vapur iskeleye yanaşıyor.";
    const p = providers();
    const queuedBefore = queued.length;
    const second = await full(changed, p);
    expect(sayRuns(p.say.calls)).toBe(1);
    expect(queued.length).toBe(queuedBefore);
    expect(second.out.assets!["voice/son/b0"]!.hash).not.toBe(first.out.assets!["voice/son/b0"]!.hash);
    // the old file stays until pruned
    const old = first.out.assets!["voice/son/b0"]!.src;
    expect(existsSync(join(gameDir, old))).toBe(true);
    expect(pruneAssets(second.out, gameDir)).toEqual([old]);
    expect(existsSync(join(gameDir, old))).toBe(false);
    expect(checkProduction(second.out, gameDir, { image: "comfyui", voice: "say" }).passed).toBe(true);
  });

  it("only: limits to the given nodes plus the portraits their shots need", async () => {
    const p = providers();
    const { out } = await full(miniGame(), p, { only: ["n2"] });
    expect(Object.keys(out.assets!).sort()).toEqual([
      "img/portrait/ada",
      "img/shot/n2/s1",
      "voice/n2/b0",
      "voice/n2/dolap/s0",
      "voice/n2/kutu/s0",
    ]);
    expect(out.meta.cover).toBeUndefined();
    expect(queued).toHaveLength(2);
    await expect(full(miniGame(), providers(), { only: ["yok"] })).rejects.toThrow(/yok/);
  });

  it("threejs + browser produce nothing", async () => {
    const input = miniGame();
    const out = await produce(input, { gameDir, image: "threejs", voice: "browser", configDir });
    expect(out).toEqual(input);
    expect(existsSync(join(gameDir, "assets"))).toBe(false);
  });

  it("one half can run alone", async () => {
    const p = providers();
    const out = await produce(miniGame(), { gameDir, image: "threejs", voice: "say", configDir, providers: { voice: p.voice } });
    expect(Object.keys(out.assets!).every((k) => k.startsWith("voice/"))).toBe(true);
    expect(queued).toHaveLength(0);
    expect(checkProduction(out, gameDir, { image: "threejs", voice: "say" }).passed).toBe(true);
  });

  it("keeps going past failures and hands back the partial game", async () => {
    const p = providers();
    const flaky: VoiceProvider = {
      name: "flaky",
      cacheKey: () => "flaky",
      speak: async (req) => {
        if (req.id === "voice/n1/b1") throw new Error("kota bitti");
        return p.voice.speak(req);
      },
    };
    const error = await produce(miniGame(), { gameDir, image: "threejs", voice: "say", configDir, providers: { voice: flaky } }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UretimHatasi);
    const { game, failures } = error as UretimHatasi;
    expect(failures).toEqual([{ id: "voice/n1/b1", node: "n1", message: "kota bitti" }]);
    expect(Object.keys(game.assets!)).toHaveLength(6);
    const report = checkProduction(game, gameDir, { image: "threejs", voice: "say" });
    expect(report.passed).toBe(false);
    expect(report.findings.map((f) => [f.code, f.node])).toEqual([["VOICE_MISSING", "n1"]]);
  });

  it("works with the HTTP-backed ElevenLabs provider end to end", async () => {
    const el = await fakeServer((_req, res) => {
      res.writeHead(200, { "content-type": "audio/mpeg" });
      res.end(fakeMp3(20));
    });
    try {
      writeConfig(configDir, { narrator: { elevenlabs: "narr" }, elevenlabs: { defaultVoice: "dflt" } });
      const out = await produce(miniGame(), {
        gameDir,
        image: "threejs",
        voice: "elevenlabs",
        configDir,
        env: { ELEVENLABS_API_KEY: "test", ELEVENLABS_API_URL: el.url },
      });
      expect(out.assets!["voice/n1/b0"]).toMatchObject({ kind: "audio", durationMs: 522 });
      expect(out.assets!["voice/n1/b0"]!.src).toMatch(/\.mp3$/);
      expect(el.requests.map((r) => r.url.split("?")[0]).sort()[0]).toBe("/v1/text-to-speech/dflt");
      expect(el.requests.some((r) => r.url.startsWith("/v1/text-to-speech/narr?"))).toBe(true);
      expect(new ElevenLabsVoiceProvider({ apiKey: "x", voices: loadVoices(configDir) }).name).toBe("elevenlabs");
    } finally {
      await el.close();
    }
  });

  it("skips beats with {…} slots for every voice provider and drops stale audio", async () => {
    const withSlots = () => {
      const g = miniGame();
      g.nodes[0]!.beats[1]!.text = "Bilet, {ad}?";
      const spots = (g.nodes[1] as { interaction: { spots: { beats: { text: string }[] }[] } }).interaction.spots;
      spots[1]!.beats[0]!.text = "{soz.n1|Hiçbir şey} demiştin.";
      return g;
    };
    const piperModels = tempDir();
    cleanups.push(piperModels.cleanup);
    fakePiperModel(piperModels.dir, "tr");
    const say = fakeSay();
    const piper = fakePiper();
    const cases: [VoiceProvider, () => string[]][] = [
      [new SayVoiceProvider({ voices: loadVoices(configDir), runner: say.runner }), () => say.calls.filter((c) => c.cmd === "say" && c.args[1] !== "?").map((c) => c.args.join(" "))],
      [
        new PiperVoiceProvider({ voices: VoiceConfig.parse({ narrator: {}, piper: { defaultModel: "tr" } }), configDir: piperModels.dir, runner: piper.runner }),
        () => piper.texts,
      ],
    ];
    for (const [voice] of cases) {
      const lines: string[] = [];
      const dir = tempDir();
      cleanups.push(dir.cleanup);
      const out = await produce(withSlots(), { gameDir: dir.dir, image: "threejs", voice: "say", configDir, providers: { voice }, log: (l) => lines.push(l) });
      expect(out.nodes[0]!.beats[1]!.voice).toBeUndefined();
      expect(Object.keys(out.assets!)).toHaveLength(5);
      expect(out.assets).not.toHaveProperty("voice/n1/b1");
      expect(out.assets).not.toHaveProperty("voice/n2/kutu/s0");
      expect(lines.filter((l) => l.includes("yer tutucu"))).toHaveLength(2);
      expect(checkProduction(out, dir.dir, { image: "threejs", voice: voice.name as "say" }).passed).toBe(true);
    }
    expect(say.calls.length).toBeGreaterThan(0);
    expect(piper.texts).toHaveLength(5);
    expect(cases.flatMap(([, spoken]) => spoken()).some((t) => t.includes("{"))).toBe(false);

    // A beat voiced before it got a slot loses its old file reference.
    const voiced = await full(miniGame(), providers(), { image: "threejs" });
    const edited = structuredClone(voiced.out);
    edited.nodes[0]!.beats[1]!.text = "Bilet, {ad}?";
    const again = await full(edited, providers(), { image: "threejs" });
    expect(again.out.nodes[0]!.beats[1]!.voice).toBeUndefined();
    expect(again.out.assets).not.toHaveProperty("voice/n1/b1");
    expect(checkProduction(again.out, gameDir, { image: "threejs", voice: "say" })).toEqual({ passed: true, findings: [] });
  });

  it("gives a shot the portraits of its first two characters and names them in the prompt", async () => {
    const calls: { id: string; prompt: string; refs: string[] }[] = [];
    const image: ImageProvider = {
      name: "klein",
      maxReferences: 2,
      cacheKey: () => "klein",
      generate: async (req) => {
        calls.push({ id: req.id, prompt: req.prompt, refs: req.references ?? [] });
        writeFileSync(`${req.outBase}.png`, Buffer.concat([PNG, Buffer.from(req.id)]));
        return { file: `${req.outBase}.png`, mime: "image/png" };
      },
    };
    const game = miniGame();
    const shots = game.nodes.find((n) => n.id === "n1")!.visual!.shots;
    shots.push({ id: "s3", description: "İkisi", characters: ["kaptan", "ada", "kaptan"], framing: "medium", prompt: "captain and young woman talking on deck" });
    await produce(game, { gameDir, image: "comfyui", voice: "browser", configDir, providers: { image } });
    const portrait = (id: string) => calls.find((c) => c.id === `img/portrait/${id}`)!;
    expect(portrait("ada").refs).toEqual([]);
    expect(portrait("ada").prompt).toContain("full-length photograph of a single person: short dark hair");
    const two = calls.find((c) => c.id === "img/shot/n1/s3")!;
    expect(two.refs).toHaveLength(2);
    expect(two.refs[0]).toMatch(/portrait[\\/]kaptan/);
    expect(two.refs[1]).toMatch(/portrait[\\/]ada/);
    expect(two.prompt).toMatch(/^Two people from the reference images .*Kaptan is the person from image 1, Ada is the person from image 2/);
    const one = calls.find((c) => c.id === "img/shot/n1/s2")!;
    expect(one.refs).toHaveLength(1);
    expect(one.prompt).toMatch(/^The person from image 1 \(Kaptan\)/);
    expect(calls.find((c) => c.id === "img/shot/n1/s1")!.refs).toEqual([]);
  });

  it("passes no reference to providers that cannot use one", async () => {
    const seen: (string | undefined)[] = [];
    const image: ImageProvider = {
      name: "api",
      maxReferences: 0,
      cacheKey: () => "api",
      generate: async (req) => {
        seen.push(req.references?.[0]);
        writeFileSync(`${req.outBase}.png`, PNG);
        return { file: `${req.outBase}.png`, mime: "image/png" };
      },
    };
    const out = await produce(miniGame(), { gameDir, image: "api", voice: "browser", configDir, providers: { image } });
    expect(seen.every((r) => r === undefined)).toBe(true);
    expect(checkProduction(out, gameDir, { image: "api", voice: "browser" }).passed).toBe(true);
  });
});

/** Records requests and writes a tiny MP4 (just an `ftyp` box). */
function fakeVideo(): VideoProvider & { calls: VideoRequest[] } {
  const calls: VideoRequest[] = [];
  return {
    name: "fake-video",
    settings: { width: 1280, height: 704, frames: 121, fps: 24, negative: "static", frameStep: 4, maxFrames: 121, audio: false },
    calls,
    cacheKey: () => "fake-video|1",
    async generate(req) {
      calls.push(req);
      const file = `${req.outBase}.mp4`;
      writeFileSync(file, Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from(req.prompt)]));
      return { file, mime: "video/mp4" };
    },
  };
}

describe("produce: video", () => {
  it("turns every shot still into a clip, after the stills, and caches it", async () => {
    const video = fakeVideo();
    const p = providers();
    const { out, lines } = await full(miniGame(), p, { voice: "browser", video: "comfyui", providers: { image: p.image, video } });
    const shots = out.nodes.flatMap((n) => n.visual?.shots.map((s) => ({ node: n.id, s })) ?? []);
    expect(shots.map(({ s }) => s.video)).toEqual(["vid/shot/n1/s1", "vid/shot/n1/s2", "vid/shot/n2/s1"]);
    expect(video.calls).toHaveLength(3);
    // Each clip lasts about as long as its shot stays on: n1/s1 carries the narration, n1/s2 the
    // captain's line, which moves to his close-up by itself, and the outcome (both the 3 s
    // minimum); n2/s1 the narration and the longest spot (4 s).
    const frames: Record<string, number> = { "vid/shot/n1/s1": 73, "vid/shot/n1/s2": 73, "vid/shot/n2/s1": 97 };
    for (const { node, s } of shots) {
      const call = video.calls.find((c) => c.id === s.video)!;
      // The still of this very shot is the first frame.
      expect(call.image).toBe(join(gameDir, out.assets![s.asset!]!.src));
      expect(call).toMatchObject({ width: 1280, height: 704, frames: frames[s.video!], fps: 24, negative: "static" });
      expect(out.assets![s.video!]).toMatchObject({ kind: "video", durationMs: Math.round((1000 * frames[s.video!]!) / 24) });
      expect(out.assets![s.video!]!.src).toMatch(new RegExp(`^assets/vid/shot/${node}/${s.id}\\.[0-9a-f]{16}\\.mp4$`));
    }
    // No motionPrompt: derived from motion (default subtle) and the image prompt, LTX-style sentences.
    expect(video.calls[0]!.prompt).toBe(
      "The camera pushes in slowly and smoothly. People in the frame move a little and naturally, shifting their weight, turning their heads and breathing, while the light stays steady. The scene: ferry deck at night. No text or captions appear.",
    );
    expect(lines.some((l) => l.startsWith("video: 3 klip, toplam 10 sn"))).toBe(true);
    expect(parseGame(out).ok).toBe(true);
    expect(checkProduction(out, gameDir, { image: "comfyui", voice: "browser", video: "comfyui" })).toEqual({ passed: true, findings: [] });

    // Second run: everything from cache.
    const again = fakeVideo();
    await full(out, providers(), { voice: "browser", video: "comfyui", providers: { image: providers().image, video: again } });
    expect(again.calls).toHaveLength(0);
  });

  it("uses motionPrompt when the director wrote one, and reuses stills from an earlier run", async () => {
    const p = providers();
    const { out: withStills } = await full(miniGame(), p, { voice: "browser" });
    withStills.nodes[0]!.visual!.shots[0]!.motionPrompt = "The camera pans slowly left as waves roll against the hull";
    const video = fakeVideo();
    const out = await produce(withStills, { gameDir, image: "threejs", voice: "browser", video: "comfyui", configDir, providers: { video } });
    expect(video.calls.find((c) => c.id === "vid/shot/n1/s1")!.prompt).toBe("The camera pans slowly left as waves roll against the hull. No text or captions appear.");
    // A workflow that makes sound is told to keep it to the place's own ambience.
    const loud = fakeVideo();
    Object.assign(loud.settings, { audio: true });
    await produce(withStills, { gameDir, image: "threejs", voice: "browser", video: "comfyui", configDir, providers: { video: loud } });
    expect(loud.calls[0]!.prompt).toContain("no speech, no voices and no music");
    expect(out.nodes[0]!.visual!.shots[0]!.video).toBe("vid/shot/n1/s1");
  });

  it("in fast mode clips only the first shot of each node and full-motion shots", async () => {
    const game = miniGame();
    game.nodes[0]!.visual!.shots.push({ id: "s3", description: "Dalga", motion: "full", prompt: "wave hits the bow" });
    const video = fakeVideo();
    const p = providers();
    const { out, lines } = await full(game, p, { voice: "browser", video: "comfyui", videoScope: "key", providers: { image: p.image, video } });
    expect(video.calls.map((c) => c.id).sort()).toEqual(["vid/shot/n1/s1", "vid/shot/n1/s3", "vid/shot/n2/s1"]);
    expect(out.nodes[0]!.visual!.shots[1]!.video).toBeUndefined();
    expect(lines.some((l) => l.includes("kapsam: önemli anlar"))).toBe(true);
    // KK 6 asks only for the clips this scope wants.
    expect(checkProduction(out, gameDir, { image: "comfyui", voice: "browser", video: "comfyui", videoScope: "key" })).toEqual({ passed: true, findings: [] });
    expect(checkProduction(out, gameDir, { image: "comfyui", voice: "browser", video: "comfyui" }).findings.map((f) => f.code)).toEqual(["SHOT_VIDEO_MISSING"]);
  });

  it("estimates the production time before running it", () => {
    const game = miniGame();
    // The shipped LTX 2.5 workflow: 8n+1 frames at 24 fps, ~360 s for its default 121 frames.
    // Clips of 3, 3 and 4 s (see above): 73, 73 and 97 frames.
    const cost = (frames: number, rate = 360) => rate * (frames / 121) ** 0.9;
    // 2 portraits + 3 shots + cover; 3 clips, or 2 in fast mode.
    expect(estimateProduction(game, { image: "comfyui", video: "comfyui" }, {})).toEqual({
      images: 6,
      clips: 3,
      lipsync: 0,
      videoSeconds: 10,
      seconds: Math.round(6 * 30 + cost(73) + cost(73) + cost(97)),
    });
    expect(estimateProduction(game, { image: "comfyui", video: "comfyui", videoScope: "key" }, {}).clips).toBe(2);
    expect(estimateProduction(game, { image: "threejs", video: "none" }, {})).toEqual({ images: 0, clips: 0, lipsync: 0, videoSeconds: 0, seconds: 0 });
    // A fixed length for every clip, and a measured rate.
    const short = estimateProduction(game, { image: "threejs", video: "comfyui" }, { COMFYUI_VIDEO_FRAMES: "49", URETIM_KLIP_SN: "400" });
    expect(short.seconds).toBe(Math.round(3 * cost(49, 400)));
    expect(estimateProduction(game, { image: "comfyui" }, { COMFYUI_GORSEL: "klein" }).seconds).toBe(6 * 12);
    expect(estimateProduction(game, { image: "comfyui" }, { COMFYUI_GORSEL: "klein9b" }).seconds).toBe(6 * 20);
    // Lip-sync clips count once lines will have voice files: the captain's line in his close-up.
    expect(estimateProduction(game, { image: "threejs", video: "comfyui", voice: "say" }, {})).toMatchObject({ clips: 2, lipsync: 1 });
    expect(estimateProduction(game, { image: "threejs", video: "comfyui", voice: "browser" }, {}).lipsync).toBe(0);
    expect(estimateProduction(game, { image: "threejs", video: "comfyui", voice: "say", lipsync: false }, {}).lipsync).toBe(0);
    expect(formatDuration(150)).toBe("3 dk");
    expect(formatDuration(3 * 3600 + 20 * 60)).toBe("3 sa 20 dk");
    expect(formatDuration(7200)).toBe("2 sa");
  });

  it("fails shots without a still and KK 6 asks for the missing clips", async () => {
    const video = fakeVideo();
    const err = await produce(miniGame(), { gameDir, image: "threejs", voice: "browser", video: "comfyui", configDir, providers: { video } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UretimHatasi);
    expect((err as UretimHatasi).failures.map((f) => f.id)).toEqual(["vid/shot/n1/s1", "vid/shot/n1/s2", "vid/shot/n2/s1"]);
    expect(video.calls).toHaveLength(0);

    const { out } = await full(miniGame(), providers(), { voice: "browser" });
    const codes = checkProduction(out, gameDir, { image: "comfyui", voice: "browser", video: "comfyui" }).findings.map((f) => f.code);
    expect(codes).toEqual(["SHOT_VIDEO_MISSING", "SHOT_VIDEO_MISSING", "SHOT_VIDEO_MISSING"]);
  });
});

/** A lip-sync provider: like `fakeVideo`, but it reads the line's voice file. */
function fakeLipsync(): VideoProvider & { calls: VideoRequest[]; takesAudio: true } {
  const base = fakeVideo();
  return { ...base, name: "fake-lipsync", settings: { ...base.settings, frameStep: 8, maxFrames: 241 }, takesAudio: true, cacheKey: () => "fake-lipsync|1" };
}

/** Every line 3.2 s long, as an mp3. */
function fakeVoice(ms = 3200): VoiceProvider {
  return {
    name: "fake-voice",
    cacheKey: () => `fake-voice|${ms}`,
    async speak(req) {
      writeFileSync(`${req.outBase}.mp3`, fakeMp3(4));
      return { file: `${req.outBase}.mp3`, durationMs: ms };
    },
  };
}

describe("produce: lip-sync", () => {
  /** The captain says a longer line in his own close-up (s2). */
  const talking = () => {
    const g = miniGame();
    g.world.characters[1]!.appearancePrompt = "an old sea captain with a grey beard, navy coat";
    g.nodes[0]!.beats[1] = { type: "line", speaker: "kaptan", text: "Biletinizi görebilir miyim, hanımefendi?", shot: "s2" };
    return g;
  };

  it("makes a clip of the line from the shot's still and its voice, and KK 6 checks its length", async () => {
    const p = providers();
    const video = fakeVideo();
    const lips = fakeLipsync();
    const { out, lines } = await full(talking(), p, { video: "comfyui", providers: { image: p.image, voice: fakeVoice(), video, lipsync: lips } });
    // Only the captain's line qualifies: narration has no face, Ada's lines are in wide or unframed shots.
    expect(lips.calls.map((c) => c.id)).toEqual(["vid/lip/n1/b1"]);
    const beat = out.nodes[0]!.beats[1]!;
    expect(beat.type === "line" && beat.lipsync).toEqual({ video: "vid/lip/n1/b1", shot: "s2" });
    const call = lips.calls[0]!;
    const voice = out.assets![beat.voice!]!;
    expect(call.audio).toBe(join(gameDir, voice.src));
    expect(call.image).toBe(join(gameDir, out.assets![out.nodes[0]!.visual!.shots[1]!.asset!]!.src));
    expect(call.duration).toBe(voice.durationMs! / 1000);
    // 1 + ⌊s·24/8⌋·8 frames: never longer than the voice.
    expect(call.duration).toBe(3.2);
    expect(call.frames).toBe(73);
    expect(out.assets!["vid/lip/n1/b1"]).toMatchObject({ kind: "video", durationMs: 3042 });
    expect(call.prompt).toMatch(/^A close-up; the camera stays still\. The old sea captain with a grey beard speaks/);
    expect(lines.some((l) => l.startsWith("dudak senkronu: 1 replik klibi"))).toBe(true);
    expect(checkProduction(out, gameDir, { image: "comfyui", voice: "elevenlabs", video: "comfyui" })).toEqual({ passed: true, findings: [] });

    // The voice changed after the clip: KK 6 catches the mismatch.
    const changed = structuredClone(out);
    changed.assets![beat.voice!]!.durationMs = voice.durationMs! + 1500;
    expect(checkProduction(changed, gameDir, { image: "comfyui", voice: "elevenlabs", video: "comfyui" }).findings.map((f) => f.code)).toEqual(["LIPSYNC_DURATION"]);

    // Same request again: from cache.
    const again = fakeLipsync();
    await full(out, providers(), { video: "comfyui", providers: { image: providers().image, voice: fakeVoice(), video: fakeVideo(), lipsync: again } });
    expect(again.calls).toHaveLength(0);
  });

  it("makes none without voice files, and drops a clip whose line moved to a wide shot", async () => {
    const p = providers();
    const silent = fakeLipsync();
    await full(talking(), p, { voice: "browser", video: "comfyui", providers: { image: p.image, video: fakeVideo(), lipsync: silent } });
    expect(silent.calls).toHaveLength(0);

    const voiced = await full(talking(), p, { video: "comfyui", providers: { image: p.image, voice: fakeVoice(), video: fakeVideo(), lipsync: fakeLipsync() } });
    const moved = structuredClone(voiced.out);
    moved.nodes[0]!.beats[1]!.shot = "s1";
    const again = await full(moved, p, { video: "comfyui", providers: { image: p.image, voice: fakeVoice(), video: fakeVideo(), lipsync: fakeLipsync() } });
    const beat = again.out.nodes[0]!.beats[1]!;
    expect(beat.type === "line" && beat.lipsync).toBe(undefined);
  });
});

describe("produce: speaking clips", () => {
  /** A model that says the line itself (MiniMax H3): no voice file in, the words instead. */
  function fakeSpeaker(): VideoProvider & { calls: VideoRequest[] } {
    const base = fakeVideo();
    return { ...base, name: "fake-h3", settings: { ...base.settings, frameStep: 17, frameOffset: 5, minFrames: 124, maxFrames: 243 }, speaks: true, cacheKey: () => "fake-h3|1" };
  }
  /** ffmpeg stand-in: silence for every recording, a file for every clip. */
  const ffmpeg = () => {
    const cuts: string[][] = [];
    return {
      cuts,
      runner: async (_cmd: string, args: string[]) => {
        const out = args.at(-1)!;
        writeFileSync(out, out.endsWith(".pcm") ? Buffer.alloc(32_000) : Buffer.from("ftyp"));
        if (!out.endsWith(".pcm")) cuts.push(args);
        return { stdout: "", stderr: "" };
      },
    };
  };
  const talking = () => {
    const g = miniGame();
    g.world.characters[1]!.appearancePrompt = "an old sea captain with a grey beard, navy coat";
    g.nodes[0]!.beats[1] = { type: "line", speaker: "kaptan", text: "“Biletinizi görebilir miyim, hanımefendi…”" };
    return g;
  };

  it("asks for the exact words, fits the clip to the voice and keeps the raw clip for a new recording", async () => {
    const p = providers();
    const speaker = fakeSpeaker();
    const video = fakeVideo();
    const first = ffmpeg();
    const { out } = await full(talking(), p, { video: "comfyui", runner: first.runner, providers: { image: p.image, voice: fakeVoice(), video, lipsync: speaker } });
    const call = speaker.calls[0]!;
    expect(call.line).toBe("Biletinizi görebilir miyim, hanımefendi.");
    expect(call.prompt).toMatch(/the old sea captain with a grey beard \(S1\) says,$/);
    expect(call.frames).toBe(124);
    // Exactly as long as the voice, and without the clip's own sound.
    expect(out.assets!["vid/lip/n1/b1"]).toMatchObject({ kind: "video", durationMs: 3200 });
    expect(first.cuts[0]).toEqual(expect.arrayContaining(["-an", "-t", "3.200"]));
    // His close-up is only ever seen while he speaks: it needs no clip of its own.
    expect(video.calls.map((c) => c.id)).toEqual(["vid/shot/n1/s1", "vid/shot/n2/s1"]);
    expect(checkProduction(out, gameDir, { image: "comfyui", voice: "elevenlabs", video: "comfyui" })).toEqual({ passed: true, findings: [] });

    // The same words recorded again: fitted anew, not generated anew.
    const again = fakeSpeaker();
    const second = ffmpeg();
    const next = await full(out, providers(), { video: "comfyui", runner: second.runner, providers: { image: providers().image, voice: fakeVoice(2900), video: fakeVideo(), lipsync: again } });
    expect(again.calls).toHaveLength(0);
    expect(second.cuts).toHaveLength(1);
    expect(next.out.assets!["vid/lip/n1/b1"]!.durationMs).toBe(2900);
  });

  it("draws a place's fixed description into its shots, but not into details", async () => {
    const g = miniGame();
    g.world.locations[0]!.visualPrompt = "a narrow ferry deck with green rails.";
    g.nodes[0]!.visual!.shots.push({ id: "s3", description: "Bilet", framing: "detail", prompt: "a wet ticket" });
    const prompts = new Map<string, string>();
    const image: ImageProvider = {
      name: "fake",
      maxReferences: 0,
      cacheKey: () => "fake",
      generate: async (req) => {
        prompts.set(req.id, req.prompt);
        writeFileSync(`${req.outBase}.png`, PNG);
        return { file: `${req.outBase}.png`, mime: "image/png" };
      },
    };
    await produce(g, { gameDir, image: "comfyui", voice: "browser", configDir, providers: { image } });
    const prompt = (id: string) => prompts.get(id)!;
    expect(prompt("img/shot/n1/s1")).toContain("the place, always the same: a narrow ferry deck with green rails,");
    expect(prompt("img/shot/n1/s2")).toContain("soft out-of-focus background of this place: a narrow ferry deck");
    expect(prompt("img/shot/n1/s3")).not.toContain("green rails");
  });
});

describe("produce: repairing a finished game", () => {
  it("keeps every picture and clip whose shot did not change, and makes only the new ones", async () => {
    const drawn: string[] = [];
    const image: ImageProvider = {
      name: "fake",
      maxReferences: 2,
      cacheKey: () => "fake",
      generate: async (req) => {
        drawn.push(req.id);
        writeFileSync(`${req.outBase}.png`, PNG);
        return { file: `${req.outBase}.png`, mime: "image/png" };
      },
    };
    const opts = (video: VideoProvider) => ({ gameDir, image: "comfyui", voice: "browser", video: "comfyui", lipsync: false, configDir, providers: { image, video } }) as const;
    const before = miniGame();
    before.nodes[0]!.beats.push(...Array.from({ length: 6 }, () => ({ type: "narration" as const, text: "Rüzgâr, güverteyi baştan sona yalayıp geçiyor ve kimse konuşmuyor." })));
    const first = fakeVideo();
    const published = await produce(before, opts(first));
    const long = first.calls.find((c) => c.id === "vid/shot/n1/s2")!.frames;
    expect(first.calls).toHaveLength(3);
    drawn.length = 0;

    // The repair: a fixed description for the place, a shorter scene and one more shot in it.
    const repaired = miniGame();
    repaired.world.locations[0]!.visualPrompt = "a narrow ferry deck with green rails.";
    repaired.nodes[0]!.visual!.shots.push({ id: "ada", description: "Ada", characters: ["ada"], framing: "close", prompt: "young woman looking up" });
    repaired.nodes[0]!.beats.push({ type: "line", speaker: "ada", text: "Bir dakika, buradaydı.", shot: "ada" });
    const plan = { image: "comfyui", video: "comfyui", voice: "browser", configDir } as const;
    expect(estimateProduction(repaired, plan, {})).toMatchObject({ clips: 4 });
    expect(estimateProduction(repaired, { ...plan, previous: [published] }, {})).toMatchObject({ images: 1, clips: 1 });

    const second = fakeVideo();
    const out = await produce(repaired, opts(second));
    expect(drawn).toEqual(["img/shot/n1/ada"]);
    expect(second.calls.map((c) => c.id)).toEqual(["vid/shot/n1/ada"]);
    expect(out.assets!["vid/shot/n1/s2"]).toEqual(published.assets!["vid/shot/n1/s2"]);
    expect(out.assets!["vid/shot/n1/s2"]!.durationMs).toBe(Math.round((1000 * long) / 24));

    // A clip that is now too short is made again, from the same picture.
    const longer = structuredClone(before);
    longer.nodes[1]!.beats.push(...before.nodes[0]!.beats.slice(2, 5));
    const third = fakeVideo();
    await produce(longer, opts(third));
    expect(third.calls.map((c) => c.id)).toEqual(["vid/shot/n2/s1"]);
  });
});

describe("voiceAssetId", () => {
  it("maps every beat site to a short valid id", () => {
    expect(voiceAssetId("n1", "nodes[n1].beats[3]")).toBe("voice/n1/b3");
    expect(voiceAssetId("n1", "nodes[n1].interaction.options[a].outcome[0]")).toBe("voice/n1/a/o0");
    expect(voiceAssetId("n1", "nodes[n1].interaction.intents[sor].outcome[1]")).toBe("voice/n1/sor/o1");
    expect(voiceAssetId("n1", "nodes[n1].interaction.spots[dolap].beats[0]")).toBe("voice/n1/dolap/s0");
  });
});

describe("checkProduction", () => {
  it("finds missing, empty, unregistered, unmeasured and out-of-folder assets", async () => {
    const { out } = await full();
    const game = structuredClone(out);
    const a = game.assets!;
    writeFileSync(join(gameDir, a["img/cover"]!.src), "");
    a["img/shot/n1/s1"]!.src = "assets/img/yok.png";
    delete a["voice/n1/b0"]!.durationMs;
    a["img/portrait/kaptan"]!.src = "../disari.png";
    game.nodes[1]!.beats[0]!.voice = "voice/kayitsiz";
    mkdirSync(join(gameDir, "assets/extra"), { recursive: true });
    writeFileSync(join(gameDir, "assets/extra/x.png"), PNG);
    a["img/extra"] = { kind: "image", src: "assets/extra/x.png" };

    const report = checkProduction(game, gameDir, { image: "comfyui", voice: "say" });
    expect(report.passed).toBe(false);
    const codes = report.findings.map((f) => `${f.severity}:${f.code}`).sort();
    expect(codes).toEqual([
      "error:ASSET_FILE_EMPTY",
      "error:ASSET_FILE_MISSING",
      "error:ASSET_PATH",
      "error:ASSET_UNREGISTERED",
      "error:AUDIO_DURATION_MISSING",
      "warn:ASSET_UNUSED",
      "warn:ASSET_UNUSED",
    ]);
    expect(report.findings.find((f) => f.code === "ASSET_UNREGISTERED")!.node).toBe("n2");
    expect(report.findings.every((f) => /[a-zçğıöşü]/i.test(f.message))).toBe(true);
  });

  it("requires what the active providers should have made", () => {
    const game = miniGame();
    expect(checkProduction(game, gameDir, { image: "threejs", voice: "browser" })).toEqual({ passed: true, findings: [] });

    const withVoice = checkProduction(game, gameDir, { image: "threejs", voice: "elevenlabs" });
    expect(withVoice.findings.filter((f) => f.code === "VOICE_MISSING")).toHaveLength(7);

    const withImage = checkProduction(game, gameDir, { image: "comfyui", voice: "browser" });
    const codes = withImage.findings.map((f) => f.code).sort();
    expect(codes).toEqual(["COVER_MISSING", "PORTRAIT_MISSING", "PORTRAIT_MISSING", "SHOT_IMAGE_MISSING", "SHOT_IMAGE_MISSING", "SHOT_IMAGE_MISSING"]);
  });

  it("reads files relative to the game folder", () => {
    const game = miniGame();
    writeFileSync(join(gameDir, "kapak.png"), PNG);
    game.meta.cover = "kapak";
    game.assets = { kapak: { kind: "image", src: "kapak.png" } };
    expect(checkProduction(game, gameDir, { image: "threejs", voice: "browser" }).passed).toBe(true);
    expect(readFileSync(join(gameDir, "kapak.png"))).toEqual(PNG);
  });
});
