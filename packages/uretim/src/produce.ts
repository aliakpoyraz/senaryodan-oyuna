import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { AssetId, collectSites, speechSeconds, type Asset, type Beat, type Character, type Game, type GameNode, type ShotBeat } from "@oyun/schema";
import { alignSpeech, spokenLine } from "./align";
import { defaultConfigDir, loadStyle, loadVoices, type StyleConfig, type VoiceConfig } from "./config";
import { createImageProvider, createLipsyncProvider, createVideoProvider, createVoiceProvider, lipsyncSettings, minimaxResolution, videoFrames, videoSettings } from "./providers";
import { MINIMAX_PRICE_PER_SECOND, MiniMaxVideoProvider } from "./providers/minimax";
import { beatShots, clipFrames, lipsyncFrames, longerClips, MAX_CLIP_SECONDS, shotSeconds, speakingFrames, spokenShots } from "./timing";
import {
  clipShots,
  type ImageMode,
  type ImageProvider,
  type VideoMode,
  type VideoProvider,
  type VideoScope,
  type VideoSettings,
  type VoiceCast,
  type VoiceMode,
  type VoiceProvider,
  type VoiceRequest,
  type VoiceSpec,
} from "./types";
import { hasPlaceholder, mapLimit, seedFrom, sha256, stableJson, type CommandRunner } from "./util";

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
  /** Longest clip in seconds (default 10); each clip is sized to how long its shot stays on. */
  maxClipSeconds?: number;
  /**
   * With a video provider: lip-synced clips for lines spoken in a close or medium shot of the
   * speaker, once the line has a voice file. Default true; off when no lip-sync workflow exists.
   */
  lipsync?: boolean;
  /** Only these node ids (plus the portraits their shots need). Add "cover" for the cover. */
  only?: string[];
  /** Requests in flight per provider. Default 1 for ComfyUI, 3 otherwise. */
  concurrency?: number;
  log?: (line: string) => void;
  /** Default: `$KITAP_STUDIO/uretim`, else `<repo>/studio/uretim`. */
  configDir?: string;
  env?: NodeJS.ProcessEnv;
  /** Ready-made providers; override what `image` / `voice` would build (tests, custom setups). */
  /** Runs ffmpeg when speaking clips are fitted to their voices. */
  runner?: CommandRunner;
  providers?: { image?: ImageProvider; voice?: VoiceProvider; video?: VideoProvider; lipsync?: VideoProvider };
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

/** Clips as the model spoke them, before they are fitted to the voice; not part of the game. */
const RAW_DIR = "ham";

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
  /** Keys of older files that serve as well: a finished game is repaired without drawing it all again. */
  same?: unknown[];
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
  const lipsyncProvider =
    videoMode === "none" || opts.lipsync === false ? undefined : (opts.providers?.lipsync ?? createLipsyncProvider(videoMode, providerEnv));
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
    const existing = game.assets?.[job.id];
    for (const key of [job.key, ...(job.same ?? [])]) {
      const hash = sha256(stableJson(key));
      const cached = manifest.entries[hash] ?? (existing?.hash === hash ? existing : undefined);
      if (cached && nonEmptyFile(join(gameDir, cached.src)) && (job.kind !== "audio" || cached.durationMs !== undefined)) {
        register(job, { src: cached.src, hash, durationMs: cached.durationMs });
        log(`${KIND_LABEL[job.kind]} ${job.id}: önbellekte`);
        return { file: join(gameDir, cached.src), hash };
      }
    }

    const hash = sha256(stableJson(job.key));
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
    const places = new Map(game.world.locations.map((l) => [l.id, l.visualPrompt]));

    const shots = game.nodes
      .filter((n) => selected(n.id))
      .flatMap((n) => (n.visual?.shots ?? []).filter((s) => s.prompt).map((shot) => ({ node: n.id, shot, place: places.get(n.location ?? "") })));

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
        run: (outBase) => imageProvider.generate({ id: `img/portrait/${charId}`, ...req, characters: [charId], outBase }),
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

    const shotJobs = shots.map(({ node, shot, place }): Job => {
      // The first characters listed (the director lists the most important first) go with the shot.
      const refChars = [...new Set(shot.characters ?? [])].filter((id) => characters.has(id)).slice(0, imageProvider.maxReferences);
      const names = refChars.map((id) => characters.get(id)!.name);
      // Character LoRAs know the faces without pictures: no "Picture 1" lead then.
      const lead = refChars.length === 0 || imageProvider.referenceImages === false ? undefined : (refChars.length === 1 ? style.reference.one : style.reference.two).replace(/\{(\d)\}/g, (_m, k: string) => names[Number(k) - 1] ?? "");
      const promptWith = (room: string | undefined) => joinPrompt(lead, shot.framing ? style.framing[shot.framing] : undefined, shot.prompt!, room, style.suffix);
      const room = placePrompt(place, shot.framing);
      const req = {
        prompt: promptWith(room),
        negative: style.negative,
        width: style.shot.width,
        height: style.shot.height,
        seed: seedFrom(`shot/${node}/${shot.id}`, style.seed),
      };
      const refs = refChars.map((id) => ({ id, done: portraitOf(id) }));
      const key = { p: providerKey, ...req, ref: refs.length ? refs.map((r) => r.done?.hash ?? null) : null };
      return {
        id: checkedId(`img/shot/${node}/${shot.id}`),
        node,
        kind: "image",
        key,
        // Drawn before its place had a fixed description: the picture still shows this shot.
        same: room ? [{ ...key, prompt: promptWith(undefined) }] : undefined,
        run: (outBase) => {
          const missing = refs.find((r) => !r.done);
          if (missing) throw new Error(`${missing.id} portresi yok, referanslı çekim üretilemez`);
          return imageProvider.generate({ id: `img/shot/${node}/${shot.id}`, ...req, references: refs.map((r) => r.done!.file), characters: refChars, outBase });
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
    const narrator = narratorSpec(voices, game);
    if (voiceProvider.prepare) await voiceProvider.prepare(voiceCast(game, characters, narrator), gameDir);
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
        ...(beat.voiceTag ? { tag: beat.voiceTag } : {}),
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

  /** The spoken line at a beat, when a clip of its speaker saying it can be made. */
  const spokenAt = (node: GameNode, { beat, shot: shotId }: ShotBeat) => {
    if (!lipsyncProvider || beat.type !== "line") return undefined;
    const v = lipsyncProvider.settings;
    const shot = node.visual?.shots.find((s) => s.id === shotId);
    const speaker = game.world.characters.find((c) => c.id === beat.speaker);
    const voice = beat.voice ? game.assets?.[beat.voice] : undefined;
    const still = shot?.asset ? game.assets?.[shot.asset] : undefined;
    if (!shot || !speaker || speaker.presence === "voice" || (shot.framing !== "close" && shot.framing !== "medium") || !(shot.characters ?? []).includes(speaker.id)) return undefined;
    if (voice?.kind !== "audio" || !voice.hash || !voice.durationMs || !nonEmptyFile(join(gameDir, voice.src))) return undefined;
    if (still?.kind !== "image" || !still.hash || !nonEmptyFile(join(gameDir, still.src))) return undefined;
    // A clip driven by the voice cannot be shorter than a few frame steps; one that speaks itself is cut to length.
    if (voice.durationMs < (lipsyncProvider.speaks ? 600 : 1000) || voice.durationMs > (1000 * (v.maxFrames - 1)) / v.fps) return undefined;
    return { shot, speaker, voice, still };
  };

  // -------------------------------------------------------------------------
  // Videos: each shot's still is the first frame of its clip, so after images.
  // -------------------------------------------------------------------------
  const videos = async () => {
    if (!videoProvider || !style) return;
    const providerKey = videoProvider.cacheKey();
    const v = videoProvider.settings;
    const fixed = videoFrames(opts.env ?? process.env, v);
    const jobs: Job[] = [];
    const wanted = clipShots(game, opts.videoScope ?? "all");
    let skipped = 0;
    for (const node of game.nodes) {
      if (!selected(node.id)) continue;
      const lips = (at: ShotBeat) => !!spokenAt(node, at);
      const onScreen = shotSeconds(node, lips);
      const spoken = spokenShots(node, lips);
      for (const shot of node.visual?.shots ?? []) {
        if (!wanted.has(`${node.id}/${shot.id}`)) continue;
        if (spoken.has(shot.id)) {
          skipped++;
          continue;
        }
        const still = shot.asset ? game.assets?.[shot.asset] : undefined;
        const id = checkedId(`vid/shot/${node.id}/${shot.id}`);
        if (!still || still.kind !== "image" || !still.hash || !nonEmptyFile(join(gameDir, still.src))) {
          if (shot.prompt) failures.push({ id, node: node.id, message: "çekimin görseli yok; önce görseli üretin (--gorsel comfyui|minimax)" });
          continue;
        }
        const frames = fixed ?? clipFrames(onScreen.get(shot.id) ?? 0, v, opts.maxClipSeconds ?? MAX_CLIP_SECONDS);
        const req = {
          prompt: clipPrompt(shot, v),
          negative: v.negative,
          width: v.width,
          height: v.height,
          frames,
          fps: v.fps,
          seed: seedFrom(`video/${node.id}/${shot.id}`, style.seed),
        };
        const image = join(gameDir, still.src);
        const durationMs = Math.round((1000 * frames) / v.fps);
        const shotId = shot.id;
        const key = { p: providerKey, ...req, image: still.hash };
        jobs.push({
          id,
          node: node.id,
          kind: "video",
          key,
          // The shot is on screen for less time than before: its longer clip is simply left earlier.
          same: longerClips(frames, v).map((longer) => ({ ...key, frames: longer })),
          run: async (outBase) => ({ ...(await videoProvider.generate({ id, image, ...req, outBase })), durationMs }),
          apply: (g, assetId) => {
            const target = g.nodes.find((n) => n.id === node.id)?.visual?.shots.find((s) => s.id === shotId);
            if (target) target.video = assetId;
          },
        });
      }
    }
    const seconds = jobs.reduce((sum, j) => sum + ((j.key as { frames: number }).frames - 1) / v.fps, 0);
    log(`video: ${jobs.length} klip, toplam ${Math.round(seconds)} sn (${v.width}x${v.height}, ${v.fps} fps, her klip çekimin ekranda kaldığı kadar; kapsam: ${opts.videoScope === "key" ? "önemli anlar" : "bütün çekimler"})${skipped ? `; ${skipped} çekim yalnızca konuşan klipleriyle görünüyor` : ""}`);
    // ComfyUI runs one clip at a time on this computer; MiniMax renders on its servers.
    await runAll(jobs, opts.concurrency ?? (videoProvider.name === "minimax" ? 2 : 1));
  };

  // -------------------------------------------------------------------------
  // Lip-sync: needs the shot's still and the line's voice file, so after both.
  // -------------------------------------------------------------------------
  const lipsync = async () => {
    if (!lipsyncProvider || !style) return;
    const providerKey = lipsyncProvider.cacheKey();
    const v = lipsyncProvider.settings;
    const { speaks } = lipsyncProvider;
    const characters = new Map(game.world.characters.map((c) => [c.id, c]));
    const jobs: Job[] = [];
    for (const node of game.nodes) {
      if (!selected(node.id)) continue;
      const { main, branches } = beatShots(node);
      for (const at of [...main, ...branches.flat()]) {
        const target = at.beat;
        if (target.type !== "line") continue;
        const spoken = spokenAt(node, at);
        if (!spoken) {
          // The line lost its voice or its shot: an older clip would show the wrong thing.
          delete target.lipsync;
          continue;
        }
        const { shot, speaker, voice, still } = spoken;
        const seconds = voice.durationMs! / 1000;
        const frames = speaks ? speakingFrames(seconds, v) : lipsyncFrames(seconds, v);
        const id = checkedId(target.voice!.replace(/^voice\//, "vid/lip/"));
        const req = {
          prompt: speaks ? speakingPrompt(shot, speaker, characters) : lipsyncPrompt(shot, speaker, characters),
          negative: v.negative,
          width: v.width,
          height: v.height,
          frames,
          fps: v.fps,
          seed: seedFrom(`lipsync/${id}`, style.seed),
        };
        const image = join(gameDir, still.src);
        const audio = join(gameDir, voice.src);
        const line = speaks ? spokenLine(target.text) : target.text;
        // What the model is asked for; a new recording of the same words only needs a new fit.
        const asked = { p: providerKey, ...req, image: still.hash, ...(speaks ? { line } : {}) };
        jobs.push({
          id,
          node: node.id,
          kind: "video",
          key: { ...asked, duration: seconds, audio: voice.hash, ...(speaks ? { fit: 1 } : {}) },
          // The words are not part of an audio-driven clip's key: the voice file's hash already changes with them.
          run: async (outBase) => {
            if (!speaks) return { ...(await lipsyncProvider.generate({ id, image, audio, line, ...req, duration: seconds, outBase })), durationMs: Math.round((1000 * frames) / v.fps) };
            const rawBase = join(gameDir, "assets", RAW_DIR, `${id.replace(/\//g, "-")}.${sha256(stableJson(asked)).slice(0, 16)}`);
            mkdirSync(dirname(rawBase), { recursive: true });
            const kept = [".mp4", ".webm", ".mov"].map((ext) => `${rawBase}${ext}`).find(nonEmptyFile);
            const raw = kept ?? (await lipsyncProvider.generate({ id, image, audio, line, ...req, duration: seconds, outBase: rawBase })).file;
            const file = `${outBase}.mp4`;
            const fit = await alignSpeech(raw, audio, { seconds, fps: v.fps, out: file, ffmpeg: (opts.env ?? process.env).FFMPEG_BIN, runner: opts.runner });
            if (!fit.heard) log(`uyarı ${id}: klipte konuşma duyulmadı, sese oturtulamadı (ağız hareketine bakın)`);
            return { file, durationMs: Math.round(1000 * seconds) };
          },
          apply: (_g, assetId) => {
            target.lipsync = { video: assetId, shot: shot.id };
          },
        });
      }
    }
    if (jobs.length) log(`dudak senkronu: ${jobs.length} replik klibi (${v.width}x${v.height}, ${v.fps} fps)`);
    await runAll(jobs, opts.concurrency ?? 1);
  };

  // Which shots need a clip of their own depends on the lines that get a speaking one, so voices come first then.
  const settled = await Promise.allSettled(lipsyncProvider ? [Promise.all([images(), speech()]).then(videos)] : [images().then(videos), speech()]);
  for (const s of settled) {
    if (s.status === "rejected") failures.push({ id: "(hat)", message: (s.reason as Error)?.message ?? String(s.reason) });
  }
  if (lipsyncProvider) {
    const done = await Promise.allSettled([lipsync()]);
    for (const s of done) {
      if (s.status === "rejected") failures.push({ id: "(dudak senkronu)", message: (s.reason as Error)?.message ?? String(s.reason) });
    }
  }
  if (failures.length > 0) throw new UretimHatasi(game, failures);
  return game;
}

/** The place's fixed description, so that its room looks the same in every shot of it. */
function placePrompt(place: string | undefined, framing: string | undefined): string | undefined {
  const text = place?.trim().replace(/[.\s]+$/, "");
  // A detail shot shows an object, not the room.
  if (!text || framing === "detail") return undefined;
  return framing === "close" ? `soft out-of-focus background of this place: ${text}` : `the place, always the same: ${text}`;
}

const KIND_LABEL: Record<Asset["kind"], string> = { image: "görsel", audio: "ses", video: "video", font: "yazı tipi" };

/** Image-to-video prompt when the visual director wrote no `motionPrompt`: LTX's plain, chronological style. */
const MOTION: Record<"static" | "subtle" | "full", string> = {
  static:
    "The camera stays locked off and still. Almost nothing moves: people breathe and blink, dust drifts slowly through the light and the light flickers faintly.",
  subtle:
    "The camera pushes in slowly and smoothly. People in the frame move a little and naturally, shifting their weight, turning their heads and breathing, while the light stays steady.",
  full:
    "The camera tracks smoothly with the action. People in the frame move and react with clear, natural motion, and the scene changes as they do.",
};

/** Clips with sound: what may be heard, so the model makes room tone rather than voices or a score. */
const CLIP_SOUND = "Only the natural ambient sound of the place is heard, with no speech, no voices and no music.";

/**
 * The clip's prompt: the visual director's `motionPrompt` (one LTX-style paragraph) or a
 * fallback from `motion` and the still's own prompt; text-free either way.
 */
function clipPrompt(shot: NonNullable<GameNode["visual"]>["shots"][number], v: VideoSettings): string {
  const body = shot.motionPrompt?.trim() || joinSentences(MOTION[shot.motion ?? "subtle"], shot.prompt ? `The scene: ${shot.prompt}.` : undefined);
  return joinSentences(body, v.audio && !/no music/i.test(body) ? CLIP_SOUND : undefined, "No text or captions appear.");
}

/** Lip-sync prompt: who speaks, how the face moves, and that the rest of the frame stays put. */
function lipsyncPrompt(shot: NonNullable<GameNode["visual"]>["shots"][number], speaker: Character, characters: Map<string, Character>): string {
  const who = shortLook(speaker);
  const listeners = (shot.characters ?? []).filter((id) => id !== speaker.id && characters.has(id)).map((id) => shortLook(characters.get(id)!));
  return joinSentences(
    `${shot.framing === "close" ? "A close-up" : "A medium shot"}; the camera stays still.`,
    `${capitalize(who)} speaks to someone near them in a natural, unhurried way: the lips, jaw and cheeks move in sync with the spoken words, with small natural head movements, blinks and breathing.`,
    listeners.length ? `${capitalize(listeners.join(" and "))} ${listeners.length > 1 ? "listen" : "listens"} quietly with small natural reactions.` : undefined,
    "The light, the clothes and the background stay exactly as in the first frame. No text or captions appear.",
  );
}

/**
 * Prompt of a clip in which the model speaks (MiniMax H3): one flowing paragraph that ends where
 * the workflow writes the words, with the speaker marked (S1) as H3's prompt format asks.
 */
function speakingPrompt(shot: NonNullable<GameNode["visual"]>["shots"][number], speaker: Character, characters: Map<string, Character>): string {
  const who = shortLook(speaker);
  const listeners = (shot.characters ?? []).filter((id) => id !== speaker.id && characters.has(id)).map((id) => shortLook(characters.get(id)!));
  return joinSentences(
    `${shot.framing === "close" ? "A close-up" : "A medium shot"}; the camera stays still, and the light, the clothes and the background stay exactly as in the first frame.`,
    listeners.length ? `${capitalize(listeners.join(" and "))} ${listeners.length > 1 ? "listen" : "listens"} with a closed mouth and small natural reactions.` : undefined,
    `${capitalize(who)} faces the person they are talking to, with natural blinks, breathing and small head movements`,
  ) + ` Right away, in a natural conversational voice, ${who} (S1) says,`;
}

/** "a woman in her sixties with short grey hair" from the English look, up to its first comma. */
function shortLook(c: Character): string {
  const first = (c.appearancePrompt ?? "").split(/[,.;]/)[0]?.trim();
  const words = first ? first.split(/\s+/).slice(0, 14).join(" ") : "";
  return words ? `the ${words.replace(/^(a|an|the)\s+/i, "")}` : "the person in the frame";
}

const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function joinSentences(...parts: (string | undefined)[]): string {
  return parts
    .map((p) => p?.trim())
    .filter((p): p is string => !!p)
    .map((p) => (/[.!?]$/.test(p) ? p : `${p}.`))
    .join(" ");
}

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

function narratorSpec(voices: VoiceConfig, game: Game): VoiceSpec {
  const n = voices.narrator;
  const design = game.meta.narratorVoice?.design ?? voices.elevenlabs.narratorDesign;
  return {
    profile: n.profile,
    ...(n.rate !== undefined ? { tts: { pitch: 1, rate: n.rate } } : {}),
    ...(n.elevenlabs ? { providerVoice: n.elevenlabs } : {}),
    ...(design ? { design } : {}),
  };
}

/** Every voice the selected text needs, with its longest lines as samples (for voice design). */
function voiceCast(game: Game, characters: Map<string, Character>, narrator: VoiceSpec): VoiceCast[] {
  const samples = new Map<string, string[]>();
  for (const { beat } of collectSites(game).beats) {
    if (hasPlaceholder(beat.text)) continue;
    const key = beat.type === "line" ? beat.speaker : "narrator";
    samples.set(key, [...(samples.get(key) ?? []), beat.text]);
  }
  const cast: VoiceCast[] = [];
  for (const [speaker, texts] of samples) {
    const voice = speaker === "narrator" ? narrator : (characters.get(speaker)?.voice ?? { profile: speaker });
    cast.push({ speaker, voice, samples: [...new Set(texts)].sort((a, b) => b.length - a.length) });
  }
  return cast;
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
 * Measured on an RTX 4060 Laptop (8 GB): Z-Image/SDXL ~27 s per image, FLUX.2 klein 4B ~10 s
 * (`COMFYUI_GORSEL=klein`), Wan 2.2 14B ~7 min per 5 s clip. klein 9B on 24 GB is a guess
 * (not measured). A video workflow's own `_defaults.clipSeconds` beats `clipSeconds` here.
 */
export const DEFAULT_RATES = { imageSeconds: 30, kleinImageSeconds: 12, klein9bImageSeconds: 20, clipSeconds: 420 };

export interface ProductionEstimate {
  images: number;
  clips: number;
  /** Lip-sync clips; counted only when voice files will exist. */
  lipsync: number;
  /** Seconds of video all clips add up to. */
  videoSeconds: number;
  /** Upper bound: cached requests are skipped and take no time. */
  seconds: number;
  /** MiniMax clips: what the video seconds cost at list price (USD); cached clips cost nothing. */
  videoCostUsd?: number;
}

type VisualShot = NonNullable<GameNode["visual"]>["shots"][number];

/** What earlier productions of the same run already hold, found by content: a shot or line that changed is not in it. */
function producedBefore(games: Game[]) {
  const stills = new Set<string>();
  const clips = new Map<string, number>();
  const lines = new Set<string>();
  const portraits = new Set<string>();
  const covers = new Set<string>();
  const still = (node: string, s: VisualShot) => stableJson([node, s.id, s.prompt, s.framing, s.characters ?? []]);
  const clip = (node: string, s: VisualShot) => `${still(node, s)}|${s.motionPrompt ?? ""}`;
  const line = (node: string, { beat, shot }: ShotBeat) => stableJson([node, shot, beat.type === "line" ? beat.speaker : null, beat.text]);
  for (const g of games) {
    for (const c of g.world.characters) if (c.portrait && g.assets?.[c.portrait]?.hash) portraits.add(`${c.id}|${c.appearancePrompt}`);
    if (g.meta.cover && g.meta.coverPrompt) covers.add(g.meta.coverPrompt);
    for (const n of g.nodes) {
      for (const s of n.visual?.shots ?? []) {
        if (s.asset && g.assets?.[s.asset]?.kind === "image") stills.add(still(n.id, s));
        const video = s.video ? g.assets?.[s.video] : undefined;
        if (video) clips.set(clip(n.id, s), Math.max(video.durationMs ?? 0, clips.get(clip(n.id, s)) ?? 0));
      }
      const { main, branches } = beatShots(n);
      for (const at of [...main, ...branches.flat()]) if (at.beat.type === "line" && at.beat.lipsync) lines.add(line(n.id, at));
    }
  }
  return {
    portrait: (c: Game["world"]["characters"][number]) => portraits.has(`${c.id}|${c.appearancePrompt}`),
    cover: (prompt: string) => covers.has(prompt),
    still: (node: string, s: VisualShot) => stills.has(still(node, s)),
    clip: (node: string, s: VisualShot, durationMs: number) => (clips.get(clip(node, s)) ?? -1) >= durationMs,
    spoken: (node: string, at: ShotBeat) => lines.has(line(node, at)),
  };
}

/**
 * How long a production would take at most, before running it. Rates come from the arguments,
 * else URETIM_GORSEL_SN / URETIM_KLIP_SN, else the video workflow's `_defaults.clipSeconds`,
 * else `DEFAULT_RATES`. Lip-sync clips are counted from the text, as if every line had a voice.
 */
export function estimateProduction(
  game: Game,
  opts: {
    image: ImageMode;
    video?: VideoMode;
    videoScope?: VideoScope;
    only?: string[];
    voice?: VoiceMode;
    maxClipSeconds?: number;
    lipsync?: boolean;
    configDir?: string;
    /** Games already produced from this run: shots and lines they share with it are not made again. */
    previous?: Game[];
  },
  env: NodeJS.ProcessEnv = process.env,
): ProductionEstimate {
  const rate = (v: string | undefined, f: number) => (v && Number(v) > 0 ? Number(v) : f);
  const preset = env.COMFYUI_GORSEL?.trim().toLowerCase();
  const imageDefault = preset === "klein9b" ? DEFAULT_RATES.klein9bImageSeconds : preset === "klein" ? DEFAULT_RATES.kleinImageSeconds : DEFAULT_RATES.imageSeconds;
  const imageSeconds = rate(env.URETIM_GORSEL_SN, imageDefault);
  const only = opts.only ? new Set(opts.only) : undefined;
  const nodes = game.nodes.filter((n) => !only || only.has(n.id));
  const shots = nodes.flatMap((n) => (n.visual?.shots ?? []).filter((s) => s.prompt));
  const used = new Set(shots.flatMap((s) => s.characters ?? []));
  const made = producedBefore(opts.previous ?? []);
  const portraits = game.world.characters.filter((c) => (!only || used.has(c.id)) && !made.portrait(c)).length;
  const cover = game.meta.coverPrompt && (!only || only.has("cover")) && !made.cover(game.meta.coverPrompt) ? 1 : 0;
  const drawn = nodes.reduce((sum, n) => sum + (n.visual?.shots ?? []).filter((s) => s.prompt && !made.still(n.id, s)).length, 0);
  const images = opts.image === "threejs" ? 0 : portraits + drawn + cover;
  if ((opts.video ?? "none") === "none") return { images, clips: 0, lipsync: 0, videoSeconds: 0, seconds: Math.round(images * imageSeconds) };

  const v = videoSettings({ env, configDir: opts.configDir, mode: opts.video });
  const clipRate = Number(env.URETIM_KLIP_SN) > 0 ? Number(env.URETIM_KLIP_SN) : undefined;
  const clipSeconds = clipRate ?? v.clipSeconds ?? DEFAULT_RATES.clipSeconds;
  // The rate is for a clip of the workflow's default length; shorter clips take less, not linearly.
  const cost = (frames: number) => clipSeconds * Math.max(0.25, (frames / v.frames) ** 0.9);
  const fixed = videoFrames(env, v);
  const wanted = clipShots({ nodes }, opts.videoScope ?? "all");
  let clips = 0;
  let lipsync = 0;
  let videoSeconds = 0;
  let seconds = images * imageSeconds;
  const characters = new Map(game.world.characters.map((c) => [c.id, c]));
  const minimax = opts.video === "minimax";
  // H3 bills whole seconds and at least 4 s, also for a clip cut shorter afterwards.
  let billed = 0;
  const bill = (frames: number) => (billed += minimax ? MiniMaxVideoProvider.seconds(frames, v.fps) : 0);
  const voiced =
    opts.lipsync !== false && opts.voice !== undefined && opts.voice !== "browser" && (!minimax || env.MINIMAX_DUDAK?.trim().toLowerCase() === "ac");
  const lip = voiced ? lipsyncSettings({ env, configDir: opts.configDir, mode: opts.video }) : undefined;
  for (const node of nodes) {
    const byId = new Map((node.visual?.shots ?? []).map((s) => [s.id, s]));
    const lips = ({ beat, shot: shotId }: ShotBeat) => {
      const shot = shotId ? byId.get(shotId) : undefined;
      const speaker = beat.type === "line" ? characters.get(beat.speaker) : undefined;
      if (!lip || !shot || !speaker || speaker.presence === "voice" || hasPlaceholder(beat.text)) return false;
      if ((shot.framing !== "close" && shot.framing !== "medium") || !(shot.characters ?? []).includes(speaker.id)) return false;
      return speechSeconds(beat.text) <= MAX_CLIP_SECONDS;
    };
    const onScreen = shotSeconds(node, lips);
    const spoken = spokenShots(node, lips);
    for (const shot of node.visual?.shots ?? []) {
      if (!wanted.has(`${node.id}/${shot.id}`) || (!shot.prompt && !shot.asset) || spoken.has(shot.id)) continue;
      const frames = fixed ?? clipFrames(onScreen.get(shot.id) ?? 0, v, opts.maxClipSeconds ?? MAX_CLIP_SECONDS);
      if (made.clip(node.id, shot, Math.round((1000 * frames) / v.fps))) continue;
      clips++;
      videoSeconds += (frames - 1) / v.fps;
      seconds += cost(frames);
      bill(frames);
    }
    if (!lip) continue;
    const { main, branches } = beatShots(node);
    for (const at of [...main, ...branches.flat()]) {
      if (!lips(at) || made.spoken(node.id, at)) continue;
      const s = speechSeconds(at.beat.text);
      const frames = lip.speaks ? speakingFrames(s, lip.settings) : lipsyncFrames(s, lip.settings);
      lipsync++;
      videoSeconds += (frames - 1) / lip.settings.fps;
      seconds += (clipRate ?? lip.settings.clipSeconds ?? clipSeconds) * Math.max(0.25, (frames / lip.settings.frames) ** 0.9);
      bill(frames);
    }
  }
  const videoCostUsd = minimax ? Math.round(billed * MINIMAX_PRICE_PER_SECOND[minimaxResolution(env)] * 100) / 100 : undefined;
  return { images, clips, lipsync, videoSeconds: Math.round(videoSeconds), seconds: Math.round(seconds), ...(videoCostUsd !== undefined ? { videoCostUsd } : {}) };
}

/** "3 sa 20 dk", "12 dk". */
export function formatDuration(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m} dk` : `${Math.floor(m / 60)} sa${m % 60 ? ` ${m % 60} dk` : ""}`;
}
