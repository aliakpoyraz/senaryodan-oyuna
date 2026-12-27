import { nodeShots, showsFace, speechSeconds } from "@oyun/schema";
import type { Beat, Game, GameNode, Shot, ShotBeat } from "@oyun/schema";
import { err, warn } from "./findings";
import type { Finding } from "./findings";

/**
 * Akış: does the game play like scenes between people? KK 2 and KK 3 say whether a game works;
 * these checks say whether it holds together as a film: people talk to each other, the one who
 * speaks is on screen, no empty or repeated picture, no picture held until it freezes.
 */

export interface FlowOptions {
  /** The player character, when known: they are always there and may be heard over the person they face. */
  player?: string;
}

/** A scene with somebody else in it is a conversation: at least this many spoken lines… */
export const MIN_LINES = 3;
/** …and at least this share of its beats spoken. */
export const MIN_LINE_SHARE = 0.4;
/** At most this share of scenes may leave the player character alone. */
export const MAX_SOLO_SHARE = 0.3;
/** Narration running longer than this without a word from anybody present. */
const MAX_NARRATION_RUN = 4;
/** Share of a scene's lines that may play over somebody else's picture (a listener's reaction). */
const MAX_OFFSCREEN_SHARE = 0.25;
/** Share of a scene's screen time without a person in the picture, with others there and alone. */
const MAX_EMPTY_SHARE = { people: 0.35, alone: 0.6 };
/** A clip lasts 10 s at most, then its last frame stands: longer on one shot looks frozen. */
export const MAX_HOLD_SECONDS = 22;
/** Two prompts sharing this much of their words draw the same picture. */
const SAME_PICTURE = 0.6;

const fold = (s: string) => s.toLocaleLowerCase("tr").replace(/[çğıöşü]/g, (c) => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" })[c] ?? c);
const wordsOf = (s: string) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3));

function overlap(a: string, b: string): number {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (x.size === 0 || y.size === 0) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

/** Every list of beats a scene can play: its own and each outcome or spot. */
function beatLists(node: GameNode): Beat[][] {
  const lists = [node.beats];
  if (node.type === "scene") {
    const i = node.interaction;
    if (i.type === "choice") lists.push(...i.options.map((o) => o.outcome ?? []));
    else if (i.type === "freeText") lists.push(...i.intents.map((o) => o.outcome ?? []));
    else if (i.type === "explore") lists.push(...i.spots.map((s) => s.beats));
  }
  return lists;
}

/**
 * Who the player character meets in a scene: the structure's `cast`, or for older games whoever
 * speaks there, is drawn there or is named in its one-line summary.
 */
export function othersIn(game: Game, node: GameNode, player?: string): string[] {
  if (node.cast) return node.cast.filter((id) => id !== player);
  const there = new Set([
    ...beatLists(node).flat().flatMap((b) => (b.type === "line" ? [b.speaker] : [])),
    ...(node.visual?.shots ?? []).flatMap((s) => s.characters ?? []),
  ]);
  const words = wordsOf(node.summary ?? "");
  return game.world.characters.filter((c) => c.id !== player && (there.has(c.id) || words.has(fold(c.name).split(/\s+/)[0] ?? ""))).map((c) => c.id);
}

/** Structure stage: enough scenes put the player character in front of somebody. */
export function checkCast(game: Game, { player }: FlowOptions = {}): Finding[] {
  const out: Finding[] = [];
  const ids = new Set(game.world.characters.map((c) => c.id));
  const scenes = game.nodes.filter((n) => n.type === "scene");
  for (const node of game.nodes) {
    if (!node.cast) {
      out.push(err("CAST_MISSING", "Sahnede oyuncu karakterinin karşısında kimin olduğu (cast) yazılmamış; yalnızsa boş dizi yaz.", { node: node.id }));
      continue;
    }
    for (const id of node.cast) if (!ids.has(id)) out.push(err("CAST_UNKNOWN", `cast alanında dünyada olmayan karakter: ${id}`, { node: node.id }));
  }
  const solo = scenes.filter((n) => n.cast && othersIn(game, n, player).length === 0);
  if (scenes.length && solo.length / scenes.length > MAX_SOLO_SHARE) {
    out.push(
      err(
        "SOLO_SCENES",
        `${scenes.length} sahnenin ${solo.length} tanesinde oyuncu karakteri yalnız (en çok %${Math.round(MAX_SOLO_SHARE * 100)}): ${solo.map((n) => n.id).join(", ")}. Yalnız sahnelerde diyalog olamaz; bir karakteri sahneye getir, telefonla bağla ya da iki yalnız sahneyi birleştir.`,
      ),
    );
  }
  return out;
}

/** Content stage: people who are in a scene speak to each other. */
export function checkDialogue(game: Game, { player }: FlowOptions = {}): Finding[] {
  const out: Finding[] = [];
  const names = new Map(game.world.characters.map((c) => [c.id, c.name]));
  for (const node of game.nodes) {
    const others = othersIn(game, node, player);
    if (others.length === 0 || node.beats.length === 0) continue;
    const who = others.map((id) => names.get(id) ?? id).join(", ");
    const lines = node.beats.filter((b) => b.type === "line");
    const wanted = node.type === "ending" ? MIN_LINES - 1 : MIN_LINES;
    const share = lines.length / node.beats.length;
    if (lines.length < wanted || share < MIN_LINE_SHARE) {
      out.push(
        err(
          "DIALOGUE_THIN",
          `Sahnede ${who} var ama ${node.beats.length} parçanın yalnızca ${lines.length} tanesi replik. En az ${wanted} replik ve parçaların en az %${Math.round(MIN_LINE_SHARE * 100)}'ı konuşma olmalı: anlatımda aktarılan sözleri replik yap, karakterler birbirine cevap versin.`,
          { node: node.id },
        ),
      );
    }
    let run = 0;
    let longest = 0;
    for (const b of node.beats) {
      run = b.type === "narration" ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    if (longest > MAX_NARRATION_RUN) {
      out.push(err("NARRATION_RUN", `Art arda ${longest} anlatım parçası var; ${who} oradayken en çok ${MAX_NARRATION_RUN}. Araya replik koy ya da anlatımı kısalt.`, { node: node.id }));
    }
    if (lines.length >= wanted && new Set(lines.map((b) => (b.type === "line" ? b.speaker : ""))).size < 2 && !beatLists(node).slice(1).some((l) => l.some((b) => b.type === "line"))) {
      out.push(warn("DIALOGUE_ONESIDED", `Bütün replikler tek kişinin; ${player ? "oyuncu karakteri kısa cevaplar versin" : "karşılıklı konuşma yok"}.`, { node: node.id }));
    }
  }
  return out;
}

/** The scenes a scene can lead to. */
function exitsOf(node: GameNode): string[] {
  if (node.type !== "scene") return [];
  const i = node.interaction;
  const nexts = i.type === "choice" ? i.options.map((o) => o.next) : i.type === "freeText" ? i.intents.map((o) => o.next) : i.type === "explore" ? [i.exit.next] : [i.next];
  return [...new Set(nexts.flatMap((n) => (typeof n === "string" ? [n] : [...n.cases.map((c) => c.to), n.else])))];
}

const empty = (shot: Shot | undefined) => !!shot && (shot.characters?.length ?? 0) === 0;

/** Picture stage: the shots on screen while the words are heard. */
export function checkPictures(game: Game, { player }: FlowOptions = {}): Finding[] {
  const out: Finding[] = [];
  const characters = new Map(game.world.characters.map((c) => [c.id, c]));
  const nodes = new Map(game.nodes.map((n) => [n.id, n]));
  for (const node of game.nodes) {
    const shots = node.visual?.shots ?? [];
    if (shots.length === 0) continue;
    const at = { node: node.id };
    const byId = new Map(shots.map((s) => [s.id, s]));
    const { main, branches } = nodeShots(node);
    const all: ShotBeat[] = [...main, ...branches.flatMap((b) => b.list)];
    const shotOf = (b: ShotBeat) => (b.shot ? byId.get(b.shot) : undefined);

    // The one who speaks is on screen.
    const heard = new Set(node.visual?.offscreen ?? []);
    const seen = (id: string) => characters.get(id)?.presence !== "voice" && !heard.has(id);
    const spoken = all.flatMap((b) => (b.beat.type === "line" && seen(b.beat.speaker) ? [{ ...b, speaker: b.beat.speaker, text: b.beat.text }] : []));
    const off = spoken.filter((b) => {
      const shot = shotOf(b);
      if (showsFace(shot, b.speaker)) return false;
      // The player character may be heard over the person they are looking at.
      return !(b.speaker === player && shot?.characters?.some((c) => showsFace(shot, c)));
    });
    const faceless = [...new Set(off.map((b) => b.speaker))].filter((id) => !shots.some((s) => showsFace(s, id)));
    if (faceless.length) {
      out.push(err("SPEAKER_UNSEEN", `${faceless.map((id) => characters.get(id)?.name ?? id).join(", ")} konuşuyor ama düğümde yüzünün göründüğü yakın ya da orta plan yok. Her konuşana kendi planını ver; sahnede yalnızca sesi duyuluyorsa kimliğini offscreen alanına yaz.`, at));
    }
    if (off.length && off.length / spoken.length > MAX_OFFSCREEN_SHARE) {
      const examples = off.slice(0, 3).map((b) => `"${b.text.slice(0, 40)}" (${characters.get(b.speaker)?.name ?? b.speaker}; ekrandaki plan: ${b.shot ?? "-"})`);
      out.push(err("SPEAKER_OFFSCREEN", `${spoken.length} repliğin ${off.length} tanesinde konuşan ekranda değil: ${examples.join("; ")}. Bu repliklerde konuşanın yakın ya da orta planına geç (beatShots).`, at));
    }

    // Empty pictures and pictures that stand still, over the scene's own beats.
    const others = othersIn(game, node, player);
    const seconds = main.map((b) => ({ shot: b.shot, s: speechSeconds(b.beat.text) }));
    const total = seconds.reduce((n, b) => n + b.s, 0);
    const bare = seconds.filter((b) => empty(byId.get(b.shot ?? ""))).reduce((n, b) => n + b.s, 0);
    const limit = others.length ? MAX_EMPTY_SHARE.people : MAX_EMPTY_SHARE.alone;
    if (total > 8 && bare / total > limit) {
      out.push(err("EMPTY_SHOTS", `Sahnenin %${Math.round((bare / total) * 100)}'inde ekranda kimse yok (en çok %${Math.round(limit * 100)}). ${others.length ? "Kişiler sahnedeyken boş mekân ve nesne planlarını kısalt, planlara karakterleri koy." : "Oyuncu karakterini planlara koy."}`, at));
    }
    let hold = { shot: "", s: 0 };
    let longest = hold;
    for (const b of seconds) {
      hold = b.shot === hold.shot ? { shot: hold.shot, s: hold.s + b.s } : { shot: b.shot ?? "", s: b.s };
      if (hold.s > longest.s) longest = hold;
    }
    if (longest.s > MAX_HOLD_SECONDS) {
      out.push(err("SHOT_HELD", `"${longest.shot}" planı aralıksız yaklaşık ${Math.round(longest.s)} sn ekranda kalıyor; klip en çok 10 sn sürer, sonra görüntü donar. En geç ${MAX_HOLD_SECONDS} sn'de bir plan değiştir.`, at));
    }

    // The same picture drawn twice.
    const text = (s: Shot) => s.prompt ?? s.description;
    const same = (a: Shot, b: Shot) => a.framing === b.framing && [...(a.characters ?? [])].sort().join() === [...(b.characters ?? [])].sort().join() && overlap(text(a), text(b)) >= SAME_PICTURE;
    shots.forEach((a, i) => {
      const twin = shots.slice(0, i).find((b) => same(a, b));
      if (twin) out.push(err("SHOT_REPEAT", `"${a.id}" planı "${twin.id}" planının neredeyse aynısı; aynı kare iki kez üretilmesin. Farklı bir an, açı ya da kişi göster.`, at));
    });
    const opening = byId.get(main[0]?.shot ?? "") ?? shots[0];
    for (const to of exitsOf(node)) {
      const next = nodes.get(to);
      const first = next?.visual?.shots.find((s) => s.id === nodeShots(next).main[0]?.shot) ?? next?.visual?.shots[0];
      if (!next || !first || next.id === node.id || next.location !== node.location) continue;
      if (empty(first) && (empty(opening) || shots.some((s) => same(s, first)))) {
        out.push(err("SHOT_REPEAT", `Bir önceki sahne (${node.id}) de aynı mekânda ${empty(opening) ? "boş bir planla açılıyor" : "bu kareyi gösteriyor"}; bu sahne de boş mekânla açılınca aynı görüntü tekrar ediyor. İlk planı bir kişiyle ya da yeni bir eylemle aç.`, { node: next.id }));
      }
    }

    if (node.type === "ending" || node.interaction.type !== "explore") {
      const used = new Set(all.map((b) => b.shot));
      const idle = shots.filter((s) => !used.has(s.id));
      if (idle.length) out.push(warn("SHOT_UNUSED", `Hiçbir parçada ekrana gelmeyen plan: ${idle.map((s) => s.id).join(", ")}; beatShots ile bir parçaya bağla ya da çıkar.`, at));
    }
  }
  // Two scenes can lead to the same one: say it once.
  const said = new Set<string>();
  return out.filter((f) => {
    const key = f.code === "SHOT_REPEAT" ? `${f.node}|${f.message.slice(0, 20)}` : `${f.node}|${f.code}|${f.message}`;
    return said.has(key) ? false : said.add(key);
  });
}

export interface FlowStats {
  scenes: number;
  /** Beats of the scenes themselves, and how many of them are spoken. */
  beats: number;
  lines: number;
  /** Scenes and endings without a single spoken line. */
  silent: string[];
  shots: number;
  emptyShots: number;
  /** Lines of characters who can be seen, and those heard while the speaker's face is not on screen. */
  seenLines: number;
  offscreenLines: number;
}

/** The numbers behind the checks, for a one-look comparison of two versions of a game. */
export function flowStats(game: Game): FlowStats {
  const stats: FlowStats = { scenes: 0, beats: 0, lines: 0, silent: [], shots: 0, emptyShots: 0, seenLines: 0, offscreenLines: 0 };
  const voices = new Set(game.world.characters.filter((c) => c.presence === "voice").map((c) => c.id));
  for (const node of game.nodes) {
    if (node.type === "scene") stats.scenes++;
    const all = beatLists(node).flat();
    const lines = all.filter((b) => b.type === "line").length;
    stats.beats += all.length;
    stats.lines += lines;
    if (lines === 0) stats.silent.push(node.id);
    const shots = node.visual?.shots ?? [];
    stats.shots += shots.length;
    stats.emptyShots += shots.filter(empty).length;
    if (shots.length === 0) continue;
    const { main, branches } = nodeShots(node);
    for (const { beat, shot } of [...main, ...branches.flatMap((b) => b.list)]) {
      if (beat.type !== "line" || voices.has(beat.speaker) || node.visual?.offscreen?.includes(beat.speaker)) continue;
      stats.seenLines++;
      if (!showsFace(shots.find((s) => s.id === shot), beat.speaker)) stats.offscreenLines++;
    }
  }
  return stats;
}
