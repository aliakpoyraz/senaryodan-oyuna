import { statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { collectSites, type Asset, type Game } from "@oyun/schema";
import { spokenShots } from "./timing";
import { clipShots, type Finding, type ImageMode, type ProductionReport, type VideoMode, type VideoScope, type VoiceMode } from "./types";
import { hasPlaceholder } from "./util";

interface Ref {
  id: string;
  kind: Asset["kind"];
  /** Readable owner, e.g. `nodes[n01].visual.shots[s1].asset`. */
  path: string;
  node?: string;
}

/** Every asset id the game points at, with the kind it should have. */
function references(game: Game): Ref[] {
  const out: Ref[] = [];
  if (game.meta.cover) out.push({ id: game.meta.cover, kind: "image", path: "meta.cover" });
  for (const c of game.world.characters) {
    if (c.portrait) out.push({ id: c.portrait, kind: "image", path: `world.characters[${c.id}].portrait` });
  }
  for (const node of game.nodes) {
    const base = `nodes[${node.id}]`;
    for (const shot of node.visual?.shots ?? []) {
      if (shot.asset) out.push({ id: shot.asset, kind: "image", path: `${base}.visual.shots[${shot.id}].asset`, node: node.id });
      if (shot.video) out.push({ id: shot.video, kind: "video", path: `${base}.visual.shots[${shot.id}].video`, node: node.id });
    }
    const audio = node.audio;
    if (audio?.ambience) out.push({ id: audio.ambience, kind: "audio", path: `${base}.audio.ambience`, node: node.id });
    if (audio?.music?.asset) out.push({ id: audio.music.asset, kind: "audio", path: `${base}.audio.music.asset`, node: node.id });
    for (const sfx of audio?.sfx ?? []) {
      if (sfx.asset) out.push({ id: sfx.asset, kind: "audio", path: `${base}.audio.sfx[${sfx.id}].asset`, node: node.id });
    }
  }
  for (const { beat, site } of collectSites(game).beats) {
    if (beat.voice) out.push({ id: beat.voice, kind: "audio", path: `${site.path}.voice`, node: site.node });
    if (beat.type === "line" && beat.lipsync) out.push({ id: beat.lipsync.video, kind: "video", path: `${site.path}.lipsync.video`, node: site.node });
  }
  (game.meta.ui?.faces ?? []).forEach((face, i) => out.push({ id: face.asset, kind: "font", path: `meta.ui.faces[${i}].asset` }));
  return out;
}

/**
 * A lip-sync clip has a whole number of frame steps (8 frames at 24 fps: 1/3 s), counted so that
 * it never outlasts the voice; anything further apart means the voice changed after the clip.
 */
const LIPSYNC_TOLERANCE_MS = 400;

/**
 * KK 6 and the file half of KK 5: every referenced asset is registered and its
 * file exists and is not empty; audio has a duration. With a provider active,
 * everything that provider should have produced is there.
 */
export function checkProduction(
  game: Game,
  gameDir: string,
  { image, voice, video = "none", videoScope = "all" }: { image: ImageMode; voice: VoiceMode; video?: VideoMode; videoScope?: VideoScope },
): ProductionReport {
  const root = resolve(gameDir);
  const findings: Finding[] = [];
  const add = (severity: Finding["severity"], code: string, message: string, extra: Pick<Finding, "node" | "path"> = {}) =>
    findings.push({ code, severity, message, ...extra });

  const assets = game.assets ?? {};
  const fileChecked = new Set<string>();

  for (const ref of references(game)) {
    const where = { node: ref.node, path: ref.path };
    const asset = assets[ref.id];
    if (!asset) {
      add("error", "ASSET_UNREGISTERED", `Varlık assets listesinde yok: ${ref.id}`, where);
      continue;
    }
    if (asset.kind !== ref.kind) {
      const label = { image: "görsel", audio: "ses", video: "video", font: "yazı tipi" }[ref.kind];
      add("error", "ASSET_KIND", `${ref.id} ${label} olmalı, kayıtta ${asset.kind}.`, where);
    }
    if (fileChecked.has(ref.id)) continue;
    fileChecked.add(ref.id);
    checkFile(ref.id, asset, where);
  }

  // Registered but unreferenced assets still ship with the game: check them too.
  for (const [id, asset] of Object.entries(assets)) {
    if (fileChecked.has(id)) continue;
    add("warn", "ASSET_UNUSED", `Varlık kayıtlı ama hiçbir yerde kullanılmıyor: ${id}`, { path: `assets[${id}]` });
    checkFile(id, asset, { path: `assets[${id}]` });
  }

  function checkFile(id: string, asset: Asset, where: Pick<Finding, "node" | "path">) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(asset.src)) {
      add("error", "ASSET_REMOTE", `Varlık dosyası yerel olmalı, adres verilmiş: ${id} → ${asset.src}`, where);
      return;
    }
    const file = resolve(root, asset.src);
    const rel = relative(root, file);
    if (isAbsolute(asset.src) || rel.startsWith("..") || isAbsolute(rel)) {
      add("error", "ASSET_PATH", `Varlık yolu oyun klasörünün dışına çıkıyor: ${id} → ${asset.src}`, where);
      return;
    }
    const stat = statSync(join(root, rel), { throwIfNoEntry: false });
    if (!stat?.isFile()) add("error", "ASSET_FILE_MISSING", `Varlık dosyası yok: ${id} → ${asset.src}`, where);
    else if (stat.size === 0) add("error", "ASSET_FILE_EMPTY", `Varlık dosyası boş: ${id} → ${asset.src}`, where);
    if (asset.kind === "audio" && !asset.durationMs) {
      add("error", "AUDIO_DURATION_MISSING", `Ses varlığının süresi (durationMs) yok: ${id}`, where);
    }
  }

  if (voice !== "browser") {
    for (const { beat, site } of collectSites(game).beats) {
      // Beats with `{…}` slots are filled at play time and are never pre-recorded.
      if (!beat.voice && !hasPlaceholder(beat.text)) {
        const who = beat.type === "line" ? `${beat.speaker} repliği` : "Anlatım";
        add("error", "VOICE_MISSING", `${who} seslendirilmemiş: "${beat.text.slice(0, 60)}"`, { node: site.node, path: site.path });
      }
    }
  }

  if (image !== "threejs") {
    const inShots = new Set<string>();
    for (const node of game.nodes) {
      for (const shot of node.visual?.shots ?? []) {
        const path = `nodes[${node.id}].visual.shots[${shot.id}]`;
        shot.characters?.forEach((c) => inShots.add(c));
        if (shot.prompt && !shot.asset) {
          add("error", "SHOT_IMAGE_MISSING", `Çekimin görseli üretilmemiş: ${shot.id}`, { node: node.id, path });
        } else if (!shot.prompt && !shot.asset) {
          add("warn", "SHOT_PROMPT_MISSING", `Çekimde görsel istemi (prompt) yok, sahne Three.js ile çizilecek: ${shot.id}`, { node: node.id, path });
        }
      }
    }
    for (const c of game.world.characters) {
      if (inShots.has(c.id) && !c.portrait) {
        add("error", "PORTRAIT_MISSING", `Çekimlerde görünen karakterin portresi yok: ${c.name} (${c.id})`, {
          path: `world.characters[${c.id}].portrait`,
        });
      }
    }
    if (game.meta.coverPrompt && !game.meta.cover) {
      add("error", "COVER_MISSING", "Kapak istemi var ama kapak görseli üretilmemiş.", { path: "meta.cover" });
    }
  }

  // A lip-synced clip must be as long as the line it mouths, in the shot it was made from.
  for (const { beat, site } of collectSites(game).beats) {
    if (beat.type !== "line" || !beat.lipsync) continue;
    const where = { node: site.node, path: `${site.path}.lipsync` };
    const node = game.nodes.find((n) => n.id === site.node);
    if (!node?.visual?.shots.some((s) => s.id === beat.lipsync!.shot)) {
      add("error", "LIPSYNC_SHOT", `Dudak senkronu klibinin çekimi düğümde yok: ${beat.lipsync.shot}`, where);
    }
    const clip = assets[beat.lipsync.video];
    const voiceAsset = beat.voice ? assets[beat.voice] : undefined;
    if (!voiceAsset?.durationMs) {
      add("error", "LIPSYNC_NO_VOICE", `Dudak senkronu klibi var ama repliğin ses dosyası yok: "${beat.text.slice(0, 60)}"`, where);
    } else if (clip?.durationMs && Math.abs(clip.durationMs - voiceAsset.durationMs) > LIPSYNC_TOLERANCE_MS) {
      add(
        "error",
        "LIPSYNC_DURATION",
        `Dudak senkronu klibi ${(clip.durationMs / 1000).toFixed(2)} sn, replik ${(voiceAsset.durationMs / 1000).toFixed(2)} sn; ses değişmiş olabilir, klip yeniden üretilmeli.`,
        where,
      );
    }
  }

  if (video !== "none") {
    const wanted = clipShots(game, videoScope);
    for (const node of game.nodes) {
      const spoken = spokenShots(node, ({ beat, shot }) => beat.type === "line" && !!beat.lipsync && beat.lipsync.shot === shot);
      for (const shot of node.visual?.shots ?? []) {
        if (shot.asset && !shot.video && !spoken.has(shot.id) && wanted.has(`${node.id}/${shot.id}`)) {
          add("error", "SHOT_VIDEO_MISSING", `Çekimin videosu üretilmemiş: ${shot.id}`, { node: node.id, path: `nodes[${node.id}].visual.shots[${shot.id}]` });
        }
      }
    }
  }

  return { passed: !findings.some((f) => f.severity === "error"), findings };
}
