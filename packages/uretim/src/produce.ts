import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { AssetId, collectSites, type Asset, type Beat, type Character, type Game } from "@oyun/schema";
import { defaultConfigDir, loadStyle, loadVoices, type StyleConfig, type VoiceConfig } from "./config";
import { createImageProvider, createVideoProvider, createVoiceProvider } from "./providers";
import { clipShots, type ImageMode, type ImageProvider, type VideoMode, type VideoProvider, type VideoScope, type VoiceMode, type VoiceProvider, type VoiceRequest, type VoiceSpec } from "./types";
import { hasPlaceholder, mapLimit, seedFrom, sha256, stableJson } from "./util";

export interface ProduceOptions {
  /** Folder of game.json; files go to `<gameDir>/assets/{img,voice}/…`. */
  gameDir: string;
  image: ImageMode;
  voice: VoiceMode;
  /**
   * Image-to-video: turns every shot still into a short clip. Needs the stills,
   * from this run's image provider or from an earlier run. Default "none".
   */
  video?: VideoMode;
  /** Which shots get a clip; default "all". See `VideoScope`. */
  videoScope?: VideoScope;
  /** Only these node ids (plus the portraits their shots need). Add "cover" for the cover. */
  only?: string[];
  /** Requests in flight per provider. Default 1 for ComfyUI, 3 otherwise. */
  concurrency?: number;
  log?: (line: string) => void;
  /** Default: `$KITAP_STUDIO/uretim`, else `<repo>/studio/uretim`. */
  configDir?: string;
  env?: NodeJS.ProcessEnv;
  /** Ready-made providers; override what `image` / `voice` would build (tests, custom setups). */
  providers?: { image?: ImageProvider; voice?: VoiceProvider; video?: VideoProvider };
}

export interface ProductionFailure {
  id: string;
  node?: string;
  message: string;
}

/** Some requests failed. `game` holds everything that did succeed; save it, then rerun (cache skips the rest). */
export class UretimHatasi extends Error {
  constructor(
    readonly game: Game,
    readonly failures: ProductionFailure[],
  ) {
    super(`${failures.length} varlık üretilemedi: ${failures.map((f) => `${f.id} (${f.message})`).join("; ").slice(0, 1000)}`);
    this.name = "UretimHatasi";
  }
}

// ---------------------------------------------------------------------------
// Cache manifest: request hash → file. Lives at <gameDir>/assets/uretim.json.
// ---------------------------------------------------------------------------

interface ManifestEntry {
  src: string;
  kind: Asset["kind"];
  durationMs?: number;
}

interface Manifest {
  version: 1;
  entries: Record<string, ManifestEntry>;
}

export const MANIFEST = "assets/uretim.json";

function loadManifest(gameDir: string): Manifest {
  const file = join(gameDir, MANIFEST);
  if (!existsSync(file)) return { version: 1, entries: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Manifest;
    return parsed?.version === 1 && parsed.entries ? parsed : { version: 1, entries: {} };
  } catch {
    return { version: 1, entries: {} };
  }
}

function saveManifest(gameDir: string, manifest: Manifest): void {
  const file = join(gameDir, MANIFEST);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(tmp, file);
}

const nonEmptyFile = (file: string) => (statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 0;

const toSrc = (gameDir: string, file: string) => relative(gameDir, file).split(sep).join("/");

// ---------------------------------------------------------------------------
// Asset ids
// ---------------------------------------------------------------------------

function checkedId(id: string): string {
  if (!AssetId.safeParse(id).success) throw new Error(`Geçersiz varlık kimliği üretildi: ${id}`);
  return id;
}

/** `nodes[n].beats[2]` → `voice/n/b2`; outcome → `voice/n/<option>/o0`; spot → `voice/n/<spot>/s1`. */
export function voiceAssetId(node: string, path: string): string {
  let m = /^nodes\[[^\]]+\]\.beats\[(\d+)\]$/.exec(path);
  if (m) return checkedId(`voice/${node}/b${m[1]}`);
  m = /\.(?:options|intents)\[([^\]]+)\]\.outcome\[(\d+)\]$/.exec(path);
  if (m) return checkedId(`voice/${node}/${m[1]}/o${m[2]}`);
  m = /\.spots\[([^\]]+)\]\.beats\[(\d+)\]$/.exec(path);
  if (m) return checkedId(`voice/${node}/${m[1]}/s${m[2]}`);
  const tail = path.replace(/^nodes\[[^\]]+\]\.?/, "").toLowerCase().replace(/[^a-z0-9_./-]+/g, "_");
  return checkedId(`voice/${node}/${tail}`.slice(0, 120));
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

interface JobOutput {
  file: string;
  durationMs?: number;
}

interface Job {
  id: string;
  node?: string;
  kind: Asset["kind"];
  /** Everything that changes the output. */
  key: unknown;
  run(outBase: string): Promise<JobOutput>;
  apply(game: Game, id: string): void;
}

interface Done {
  file: string;
  hash: string;
}

export async function produce(input: Game, opts: ProduceOptions): Promise<Game> {
  const game = structuredClone(input);
  const gameDir = resolve(opts.gameDir);
  const log = opts.log ?? (() => {});
  const configDir = opts.configDir ?? defaultConfigDir(opts.env);
  const providerEnv = { env: opts.env, configDir };

  const imageProvider = opts.image === "threejs" ? undefined : (opts.providers?.image ?? createImageProvider(opts.image, providerEnv));
  const voiceProvider = opts.voice === "browser" ? undefined : (opts.providers?.voice ?? createVoiceProvider(opts.voice, providerEnv));
  const videoMode = opts.video ?? "none";
  const videoProvider = videoMode === "none" ? undefined : (opts.providers?.video ?? createVideoProvider(videoMode, providerEnv));
  if (!imageProvider && !voiceProvider && !videoProvider) return game;

  const style = imageProvider || videoProvider ? loadStyle(configDir) : undefined;
  const voices = voiceProvider ? loadVoices(configDir) : undefined;
  const manifest = loadManifest(gameDir);
  const failures: ProductionFailure[] = [];
  const only = opts.only ? new Set(opts.only) : undefined;
  const selected = (node: string | undefined) => !only || (node !== undefined && only.has(node));

  const unknown = [...(only ?? [])].filter((id) => id !== "cover" && !game.nodes.some((n) => n.id === id));
  if (unknown.length) throw new Error(`--yalniz içinde olmayan düğüm: ${unknown.join(", ")}`);

  const realize = async (job: Job): Promise<Done> => {
    const hash = sha256(stableJson(job.key));
    const existing = game.assets?.[job.id];
    const cached = manifest.entries[hash] ?? (existing?.hash === hash ? existing : undefined);
    if (cached && nonEmptyFile(join(gameDir, cached.src)) && (job.kind !== "audio" || cached.durationMs !== undefined)) {
      register(job, { src: cached.src, hash, durationMs: cached.durationMs });
      log(`${KIND_LABEL[job.kind]} ${job.id}: önbellekte`);
      return { file: join(gameDir, cached.src), hash };
    }

    const outBase = join(gameDir, "assets", `${job.id}.${hash.slice(0, 16)}`);
    mkdirSync(dirname(outBase), { recursive: true });
    const started = Date.now();
    const out = await job.run(outBase);
    let file = out.file;
    if (!resolve(file).startsWith(`${outBase}.`)) {
      // Provider ignored outBase: move the file into the game folder.
      const target = `${outBase}${file.slice(file.lastIndexOf("."))}`;
      copyFileSync(file, target);
      rmSync(file, { force: true });
      file = target;
    }
    if (!nonEmptyFile(file)) throw new Error("dosya boş");
    const src = toSrc(gameDir, file);
    manifest.entries[hash] = { src, kind: job.kind, ...(out.durationMs !== undefined ? { durationMs: out.durationMs } : {}) };
    saveManifest(gameDir, manifest);
    register(job, { src, hash, durationMs: out.durationMs });
    log(`${KIND_LABEL[job.kind]} ${job.id}: üretildi (${((Date.now() - started) / 1000).toFixed(1)} sn)`);
    return { file, hash };
  };

  const register = (job: Job, a: { src: string; hash: string; durationMs?: number }) => {
    game.assets ??= {};
    game.assets[job.id] = { kind: job.kind, src: a.src, hash: a.hash, ...(a.durationMs !== undefined ? { durationMs: a.durationMs } : {}) };
    job.apply(game, job.id);
  };

  const runAll = async (jobs: Job[], limit: number): Promise<Map<string, Done>> => {
    const results = await mapLimit(jobs, limit, realize);
    const done = new Map<string, Done>();
    results.forEach((r, i) => {
      const job = jobs[i]!;
      if (r.status === "fulfilled") {
        done.set(job.id, r.value);
      } else {
        const message = (r.reason as Error)?.message ?? String(r.reason);
        failures.push({ id: job.id, node: job.node, message });
        log(`HATA ${job.id}: ${message}`);
      }
    });
    return done;
  };

  const defaultLimit = (name: string) => opts.concurrency ?? (name === "comfyui" ? 1 : 3);

  // -------------------------------------------------------------------------
  // Images: portraits first (shots use them as references), then shots + cover.
  // -------------------------------------------------------------------------
  const images = async () => {
    if (!imageProvider || !style) return;
    const providerKey = imageProvider.cacheKey();
    const limit = defaultLimit(imageProvider.name);
    const characters = new Map(game.world.characters.map((c) => [c.id, c]));

    const shots = game.nodes
      .filter((n) => selected(n.id))
      .flatMap((n) => (n.visual?.shots ?? []).filter((s) => s.prompt).map((shot) => ({ node: n.id, shot })));

    const needed = only
      ? new Set(shots.flatMap(({ shot }) => shot.characters ?? []).filter((id) => characters.has(id)))
      : new Set(characters.keys());

    const portraitJobs = [...needed].map((charId): Job => {
      const c = characters.get(charId)!;
      const req = {
        prompt: joinPrompt(fillTemplate(style.portrait.template, c), style.suffix),
        negative: style.negative,
        width: style.portrait.width,
        height: style.portrait.height,
        seed: seedFrom(`portrait/${charId}`, style.seed),
      };
      return {
        id: checkedId(`img/portrait/${charId}`),
        kind: "image",
        key: { p: providerKey, ...req },
        run: (outBase) => imageProvider.generate({ id: `img/portrait/${charId}`, ...req, outBase }),
        apply: (g, id) => {
          const target = g.world.characters.find((x) => x.id === charId);
          if (target) target.portrait = id;
        },
      };
    });
    const portraits = await runAll(portraitJobs, limit);
    const portraitOf = (charId: string): Done | undefined => {
      const done = portraits.get(`img/portrait/${charId}`);
      if (done) return done;
      // Not in this run (e.g. --only): reuse a registered portrait if its file is there.
      const assetId = characters.get(charId)?.portrait;
      const asset = assetId ? game.assets?.[assetId] : undefined;
      return asset?.hash && nonEmptyFile(join(gameDir, asset.src)) ? { file: join(gameDir, asset.src), hash: asset.hash } : undefined;
    };

    const shotJobs = shots.map(({ node, shot }): Job => {
      // The first characters listed (the director lists the most important first) go with the shot.
      const refChars = [...new Set(shot.characters ?? [])].filter((id) => characters.has(id)).slice(0, imageProvider.maxReferences);
      const names = refChars.map((id) => characters.get(id)!.name);
      const lead = refChars.length === 0 ? undefined : (refChars.length === 1 ? style.reference.one : style.reference.two).replace(/\{(\d)\}/g, (_m, k: string) => names[Number(k) - 1] ?? "");
      const req = {
        prompt: joinPrompt(lead, shot.framing ? style.framing[shot.framing] : undefined, shot.prompt!, style.suffix),
        negative: style.negative,
        width: style.shot.width,
        height: style.shot.height,
        seed: seedFrom(`shot/${node}/${shot.id}`, style.seed),
      };
      const refs = refChars.map((id) => ({ id, done: portraitOf(id) }));
      return {
        id: checkedId(`img/shot/${node}/${shot.id}`),
        node,
        kind: "image",
        key: { p: providerKey, ...req, ref: refs.length ? refs.map((r) => r.done?.hash ?? null) : null },
        run: (outBase) => {
          const missing = refs.find((r) => !r.done);
          if (missing) throw new Error(`${missing.id} portresi yok, referanslı çekim üretilemez`);
          return imageProvider.generate({ id: `img/shot/${node}/${shot.id}`, ...req, references: refs.map((r) => r.done!.file), outBase });
        },
        apply: (g, id) => {
          const target = g.nodes.find((n) => n.id === node)?.visual?.shots.find((s) => s.id === shot.id);
          if (target) target.asset = id;
        },
      };
    });

    const coverPrompt = game.meta.coverPrompt;
    if (coverPrompt && (!only || only.has("cover"))) {
      const req = {
        prompt: joinPrompt(coverPrompt, style.suffix),
        negative: style.negative,
        width: style.cover.width,
        height: style.cover.height,
        seed: seedFrom("cover", style.seed),
      };
      shotJobs.push({
        id: "img/cover",
        kind: "image",
        key: { p: providerKey, ...req },
        run: (outBase) => imageProvider.generate({ id: "img/cover", ...req, outBase }),
        apply: (g, id) => {
          g.meta.cover = id;
        },
      });
    }
    await runAll(shotJobs, limit);
  };

  // -------------------------------------------------------------------------
  // Voices: every line and narration beat, outcome and spot beats included.
  // -------------------------------------------------------------------------
  const speech = async () => {
    if (!voiceProvider || !voices) return;
    const characters = new Map(game.world.characters.map((c) => [c.id, c]));
    const narrator = narratorSpec(voices);
    const jobs: Job[] = [];
    for (const { beat, site } of collectSites(game).beats) {
      if (!site.node || !selected(site.node)) continue;
      if (hasPlaceholder(beat.text)) {
        // Filled in at play time; a file (even an older one) could not say it.
        const id = voiceAssetId(site.node, site.path);
        if (beat.voice === id && game.assets) delete game.assets[id];
        delete beat.voice;
        log(`ses ${id}: metinde {…} yer tutucu var, dosya üretilmedi`);
        continue;
      }
      const node = site.node;
      const id = voiceAssetId(node, site.path);
      const req: Omit<VoiceRequest, "outBase"> = {
        id,
        text: beat.text,
        ...speakerOf(beat, characters, narrator),
        ...(beat.type === "line" && beat.emotion ? { emotion: beat.emotion } : {}),
      };
      const target: Beat = beat;
      jobs.push({
        id,
        node,
        kind: "audio",
        key: { p: await voiceProvider.cacheKey(req), text: req.text },
        run: (outBase) => voiceProvider.speak({ ...req, outBase }),
        // collectSites walks this very clone, so the beat object is the one in `game`.
        apply: (_g, assetId) => {
          target.voice = assetId;
        },
      });
    }
    await runAll(jobs, defaultLimit(voiceProvider.name));
  };

  // -------------------------------------------------------------------------
  // Videos: each shot's still is the first frame of its clip, so after images.
  // -------------------------------------------------------------------------
  const videos = async () => {
    if (!videoProvider || !style) return;
    const providerKey = videoProvider.cacheKey();
    const v = videoProvider.settings;
    const jobs: Job[] = [];
    const wanted = clipShots(game, opts.videoScope ?? "all");
    for (const node of game.nodes) {
      if (!selected(node.id)) continue;
      for (const shot of node.visual?.shots ?? []) {
        if (!wanted.has(`${node.id}/${shot.id}`)) continue;
        const still = shot.asset ? game.assets?.[shot.asset] : undefined;
        const id = checkedId(`vid/shot/${node.id}/${shot.id}`);
        if (!still || still.kind !== "image" || !still.hash || !nonEmptyFile(join(gameDir, still.src))) {
          if (shot.prompt) failures.push({ id, node: node.id, message: "çekimin görseli yok; önce görseli üretin (--gorsel comfyui)" });
          continue;
        }
        const req = {
          prompt: joinPrompt(shot.motionPrompt ?? joinPrompt(MOTION[shot.motion ?? "subtle"], shot.prompt), "no text"),
          negative: v.negative,
          width: v.width,
          height: v.height,
          frames: v.frames,
          fps: v.fps,
          seed: seedFrom(`video/${node.id}/${shot.id}`, style.seed),
        };
        const image = join(gameDir, still.src);
        const durationMs = Math.round((1000 * v.frames) / v.fps);
        const shotId = shot.id;
        jobs.push({
          id,
          node: node.id,
          kind: "video",
          key: { p: providerKey, ...req, image: still.hash },
          run: async (outBase) => ({ ...(await videoProvider.generate({ id, image, ...req, outBase })), durationMs }),
          apply: (g, assetId) => {
            const target = g.nodes.find((n) => n.id === node.id)?.visual?.shots.find((s) => s.id === shotId);
            if (target) target.video = assetId;
          },
        });
      }
    }
    log(`video: ${jobs.length} klip (${v.width}x${v.height}, ${v.frames} kare, ${v.fps} fps; kapsam: ${opts.videoScope === "key" ? "önemli anlar" : "bütün çekimler"})`);
    await runAll(jobs, opts.concurrency ?? 1);
  };

  const settled = await Promise.allSettled([images().then(videos), speech()]);
  for (const s of settled) {
    if (s.status === "rejected") failures.push({ id: "(hat)", message: (s.reason as Error)?.message ?? String(s.reason) });
  }
  if (failures.length > 0) throw new UretimHatasi(game, failures);
  return game;
}

const KIND_LABEL: Record<Asset["kind"], string> = { image: "görsel", audio: "ses", video: "video", font: "yazı tipi" };

/** Image-to-video prompt when the visual director wrote no `motionPrompt`. */
const MOTION: Record<"static" | "subtle" | "full", string> = {
  static: "almost still scene, only slight natural movement such as breathing, drifting dust and flickering light, locked-off camera",
  subtle: "subtle natural movement, people move slightly and naturally, gentle slow camera push-in, smooth motion",
  full: "dynamic natural movement, people move and react expressively, smooth tracking camera motion",
};

function joinPrompt(...parts: (string | undefined)[]): string {
  return parts
    .map((p) => p?.trim())
    .filter((p): p is string => !!p)
    .join(", ");
}

function fillTemplate(template: string, c: Character): string {
  return template.replace(/\{(name|appearance|role)\}/g, (_m, key: "name" | "appearance" | "role") =>
    key === "appearance" ? (c.appearancePrompt ?? c.appearance) : c[key],
  );
}

function narratorSpec(voices: VoiceConfig): VoiceSpec {
  const n = voices.narrator;
  return {
    profile: n.profile,
    ...(n.rate !== undefined ? { tts: { pitch: 1, rate: n.rate } } : {}),
    ...(n.elevenlabs ? { providerVoice: n.elevenlabs } : {}),
  };
}

function speakerOf(beat: Beat, characters: Map<string, Character>, narrator: VoiceSpec): Pick<VoiceRequest, "voice" | "speaker"> {
  if (beat.type === "narration") return { voice: narrator, speaker: "narrator" };
  return { voice: characters.get(beat.speaker)?.voice ?? { profile: beat.speaker }, speaker: beat.speaker };
}

// ---------------------------------------------------------------------------
// Housekeeping
// ---------------------------------------------------------------------------

/**
 * Deletes files under `<gameDir>/assets/{img,voice,vid}` that no entry of
 * `game.assets` points to (old versions left by regenerations) and drops their
 * cache entries. Returns the removed paths, relative to gameDir.
 */
export function pruneAssets(game: Game, gameDir: string, { dryRun = false } = {}): string[] {
  const root = resolve(gameDir);
  const used = new Set(Object.values(game.assets ?? {}).map((a) => a.src));
  const removed: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!used.has(toSrc(root, full))) removed.push(toSrc(root, full));
    }
  };
  walk(join(root, "assets", "img"));
  walk(join(root, "assets", "voice"));
  walk(join(root, "assets", "vid"));
  if (!dryRun) {
    for (const src of removed) rmSync(join(root, src), { force: true });
    const manifest = loadManifest(root);
    const gone = new Set(removed);
    for (const [hash, entry] of Object.entries(manifest.entries)) if (gone.has(entry.src)) delete manifest.entries[hash];
    if (existsSync(join(root, MANIFEST))) saveManifest(root, manifest);
  }
  return removed;
}

export type { StyleConfig };

/**
 * Measured on an RTX 4060 Laptop (8 GB): Z-Image/SDXL ~27 s per image, FLUX.2 klein ~10 s
 * (`COMFYUI_GORSEL=klein`), Wan 2.2 14B ~7 min per 5 s clip and ~4.5 min per 3 s clip.
 */
export const DEFAULT_RATES = { imageSeconds: 30, kleinImageSeconds: 12, clipSeconds: 420 };

export interface ProductionEstimate {
  images: number;
  clips: number;
  /** Upper bound: cached requests are skipped and take no time. */
  seconds: number;
}

/**
 * How long a production would take at most, before running it. Rates come from the arguments,
 * else URETIM_GORSEL_SN / URETIM_KLIP_SN, else `DEFAULT_RATES`.
 */
export function estimateProduction(
  game: Game,
  opts: { image: ImageMode; video?: VideoMode; videoScope?: VideoScope; only?: string[] },
  env: NodeJS.ProcessEnv = process.env,
): ProductionEstimate {
  const rate = (v: string | undefined, f: number) => (v && Number(v) > 0 ? Number(v) : f);
  const imageSeconds = rate(env.URETIM_GORSEL_SN, env.COMFYUI_GORSEL?.trim().toLowerCase() === "klein" ? DEFAULT_RATES.kleinImageSeconds : DEFAULT_RATES.imageSeconds);
  const clipSeconds = rate(env.URETIM_KLIP_SN, DEFAULT_RATES.clipSeconds);
  const only = opts.only ? new Set(opts.only) : undefined;
  const nodes = game.nodes.filter((n) => !only || only.has(n.id));
  const shots = nodes.flatMap((n) => (n.visual?.shots ?? []).filter((s) => s.prompt));
  const used = new Set(shots.flatMap((s) => s.characters ?? []));
  const portraits = only ? game.world.characters.filter((c) => used.has(c.id)).length : game.world.characters.length;
  const cover = game.meta.coverPrompt && (!only || only.has("cover")) ? 1 : 0;
  const images = opts.image === "threejs" ? 0 : portraits + shots.length + cover;
  const wanted = clipShots({ nodes }, opts.videoScope ?? "all");
  const clips = (opts.video ?? "none") === "none" ? 0 : [...wanted].length;
  // The rate is for 81-frame clips; 49 frames measured at ~0.64 of it.
  const frames = Number(env.COMFYUI_VIDEO_FRAMES) || 81;
  const perClip = clipSeconds * Math.max(0.25, (frames / 81) ** 0.9);
  return { images, clips, seconds: Math.round(images * imageSeconds + clips * perClip) };
}

/** "3 sa 20 dk", "12 dk". */
export function formatDuration(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m} dk` : `${Math.floor(m / 60)} sa${m % 60 ? ` ${m % 60} dk` : ""}`;
}
