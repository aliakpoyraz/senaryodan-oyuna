// Type-only imports: the player uses this module in the browser, so it must stay free of zod.
import type { Beat, GameNode, Shot } from "./game";

type ShotLike = Pick<Shot, "id" | "framing" | "characters">;

const FACE_RANK: Partial<Record<NonNullable<Shot["framing"]>, number>> = { close: 3, medium: 2 };

/** The shot shows this character near enough to see them speak. */
export function showsFace(shot: ShotLike | undefined, id: string): boolean {
  return !!shot && !!shot.characters?.includes(id) && (shot.framing === undefined || shot.framing in FACE_RANK);
}

/**
 * The node's best picture of a character speaking: a close or medium shot with them in it,
 * alone before in company, close before medium, and otherwise the next one after the shot on
 * screen. Undefined when the plan never shows their face.
 */
export function speakerShot(shots: readonly ShotLike[], speaker: string, current?: string): string | undefined {
  const from = Math.max(0, shots.findIndex((s) => s.id === current));
  let best: string | undefined;
  let bestScore = -1;
  shots.forEach((s, i) => {
    if (!showsFace(s, speaker)) return;
    const after = (i - from + shots.length) % shots.length;
    const score = (s.characters!.length === 1 ? 10 : 0) + (FACE_RANK[s.framing ?? "medium"] ?? 0) * 2 - after / shots.length;
    if (score > bestScore) {
      best = s.id;
      bestScore = score;
    }
  });
  return best;
}

/**
 * The shot on screen for one beat. The plan's own choice (`beat.shot`) always wins, then the shot
 * the line's lip-synced clip was made from. A spoken line without either moves to the speaker when
 * the shot on screen does not show them and another does, so a voice is never heard over somebody
 * else's picture. Every other beat keeps the shot.
 */
export function shotForBeat(shots: readonly ShotLike[], beat: Beat, current: string | undefined): string | undefined {
  const named = [beat.shot, beat.type === "line" ? beat.lipsync?.shot : undefined].find((id) => id && shots.some((s) => s.id === id));
  if (named || beat.type !== "line") return named ?? current;
  if (shots.find((s) => s.id === current)?.characters?.includes(beat.speaker)) return current;
  return speakerShot(shots, beat.speaker, current) ?? current;
}

export interface ShotBeat {
  beat: Beat;
  /** The shot on screen while the beat plays. */
  shot: string | undefined;
}

export interface NodeShots {
  main: ShotBeat[];
  /** One list per option outcome, intent outcome or spot that has beats. */
  branches: { id: string; list: ShotBeat[] }[];
}

/**
 * The shot on screen for every beat of a node, the way the player switches them. Outcome and
 * spot beats continue from the shot the node's own beats ended on. Conditions are ignored:
 * every beat counts. The player, the clip lengths and the picture checks all read this.
 */
export function nodeShots(node: GameNode): NodeShots {
  const shots = node.visual?.shots ?? [];
  const walk = (beats: readonly Beat[], start: string | undefined) => {
    let current = start;
    const list = beats.map((beat) => {
      current = shotForBeat(shots, beat, current);
      return { beat, shot: current };
    });
    return { list, end: current };
  };
  const main = walk(node.beats, shots[0]?.id);
  const branches: NodeShots["branches"] = [];
  if (node.type === "scene") {
    const i = node.interaction;
    const lists: [string, readonly Beat[]][] =
      i.type === "choice" ? i.options.map((o) => [o.id, o.outcome ?? []])
      : i.type === "freeText" ? i.intents.map((o) => [o.id, o.outcome ?? []])
      : i.type === "explore" ? i.spots.map((s) => [s.id, s.beats])
      : [];
    for (const [id, beats] of lists) if (beats.length) branches.push({ id, list: walk(beats, main.end).list });
  }
  return { main: main.list, branches };
}

/**
 * Turkish narration runs at about 14-15 characters a second; 13 plus a short pause per beat
 * keeps the estimate a little long, so a clip rarely ends before its shot does.
 */
const CHARS_PER_SECOND = 13;
const BEAT_PAUSE_SECONDS = 0.6;

/** How long a beat stays on screen when spoken, estimated from its text alone. */
export function speechSeconds(text: string): number {
  return text.replace(/\s+/g, " ").trim().length / CHARS_PER_SECOND + BEAT_PAUSE_SECONDS;
}
