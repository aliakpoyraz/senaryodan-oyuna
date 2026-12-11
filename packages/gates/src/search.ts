import { choose, evalCondition, legalChoices, start, stateKey, view } from "@oyun/engine";
import type { GameIndex, PlayState } from "@oyun/engine";

export interface SearchOptions {
  /** Stop expanding after this many distinct states; the result is then partial. */
  maxStates?: number;
}

export interface Tally {
  yes: number;
  no: number;
}

export interface SearchResult {
  states: number;
  truncated: boolean;
  reachedNodes: Set<string>;
  /** Ending id to one sequence of choices that reaches it. */
  endings: Map<string, string[]>;
  /** Node id to one sequence of choices that leaves the player with nothing to pick. */
  deadEnds: Map<string, string[]>;
  /** `node/choice` to how often the lock was open (yes) or closed (no). */
  locks: Map<string, Tally>;
  /** `node/choice#case` for every conditional-exit branch that was taken. */
  casesTaken: Set<string>;
  /** `nodes[id].beats[i]` to how often a conditional beat was shown or skipped. */
  beats: Map<string, Tally>;
  /** Mid endings reached without having passed their checkpoint. */
  returnViolations: Map<string, string[]>;
  /** Scenes in the shortest and longest complete playthrough to a main ending. */
  play: { min: number; max: number } | null;
}

interface Record_ {
  state: PlayState;
  parent: string | null;
  choice: string | null;
  children: { key: string; entersScene: boolean }[];
  terminal: "main" | "mid" | "dead" | null;
}

/**
 * Exhaustive walk over every state a player can reach. Because variables are
 * bounded and branches merge, the reachable set stays small, so the answers
 * are exact rather than sampled.
 */
export function searchStateSpace(index: GameIndex, opts: SearchOptions = {}): SearchResult {
  const maxStates = opts.maxStates ?? 200_000;
  const result: SearchResult = {
    states: 0,
    truncated: false,
    reachedNodes: new Set(),
    endings: new Map(),
    deadEnds: new Map(),
    locks: new Map(),
    casesTaken: new Set(),
    beats: new Map(),
    returnViolations: new Map(),
    play: null,
  };

  const records = new Map<string, Record_>();
  const first = start(index);
  const firstKey = stateKey(index, first);
  records.set(firstKey, { state: first, parent: null, choice: null, children: [], terminal: null });
  const queue = [firstKey];

  const pathTo = (key: string): string[] => {
    const path: string[] = [];
    for (let rec = records.get(key); rec?.parent; rec = records.get(rec.parent)) {
      path.push(`${records.get(rec.parent)!.state.node}:${rec.choice}`);
    }
    return path.reverse();
  };
  const tally = (map: Map<string, Tally>, key: string, yes: boolean) => {
    const entry = map.get(key) ?? { yes: 0, no: 0 };
    if (yes) entry.yes++;
    else entry.no++;
    map.set(key, entry);
  };

  for (let head = 0; head < queue.length; head++) {
    const key = queue[head]!;
    const rec = records.get(key)!;
    const state = rec.state;
    const current = view(index, state);
    result.reachedNodes.add(state.node);

    current.node.beats.forEach((beat, i) => {
      if (beat.when) tally(result.beats, `nodes[${state.node}].beats[${i}]`, evalCondition(beat.when, state));
    });

    if (current.node.type === "ending") {
      rec.terminal = current.node.ending;
      if (!result.endings.has(state.node)) result.endings.set(state.node, pathTo(key));
      const returnTo = current.node.returnTo;
      if (current.node.ending === "mid" && returnTo && !state.visited.includes(returnTo)) {
        if (!result.returnViolations.has(state.node)) result.returnViolations.set(state.node, pathTo(key));
      }
      continue;
    }

    for (const choice of current.choices) {
      if (choice.conditional) tally(result.locks, `${state.node}/${choice.id}`, !choice.locked);
    }

    const legal = legalChoices(current);
    if (legal.length === 0) {
      rec.terminal = "dead";
      if (!result.deadEnds.has(state.node)) result.deadEnds.set(state.node, pathTo(key));
      continue;
    }

    for (const choiceId of legal) {
      const step = choose(index, state, choiceId);
      if (step.routedCase !== undefined) result.casesTaken.add(`${state.node}/${choiceId}#${step.routedCase}`);
      const nextKey = stateKey(index, step.state);
      const entersScene = step.to !== step.from && index.nodes.get(step.to)?.type === "scene";
      rec.children.push({ key: nextKey, entersScene });
      if (records.has(nextKey)) continue;
      if (records.size >= maxStates) {
        result.truncated = true;
        continue;
      }
      records.set(nextKey, { state: step.state, parent: key, choice: choiceId, children: [], terminal: null });
      queue.push(nextKey);
    }
  }

  result.states = records.size;
  result.play = playSpan(records, firstKey);
  return result;
}

/** Shortest and longest scene count over complete paths; null if none exists or the state graph loops. */
function playSpan(records: Map<string, Record_>, firstKey: string): { min: number; max: number } | null {
  type Span = { min: number; max: number } | null;
  const memo = new Map<string, Span>();
  const open = new Set<string>();
  let loops = false;

  const span = (key: string): Span => {
    if (memo.has(key)) return memo.get(key)!;
    const rec = records.get(key);
    if (!rec) return null;
    if (rec.terminal === "main") return { min: 0, max: 0 };
    if (rec.terminal) return null;
    if (open.has(key)) {
      loops = true;
      return null;
    }
    open.add(key);
    let best: Span = null;
    for (const child of rec.children) {
      const sub = span(child.key);
      if (!sub) continue;
      const add = child.entersScene ? 1 : 0;
      best = best
        ? { min: Math.min(best.min, sub.min + add), max: Math.max(best.max, sub.max + add) }
        : { min: sub.min + add, max: sub.max + add };
    }
    open.delete(key);
    memo.set(key, best);
    return best;
  };

  const total = span(firstKey);
  // The start scene itself is not "entered" by any step, so count it here.
  return total && !loops ? { min: total.min + 1, max: total.max + 1 } : null;
}
