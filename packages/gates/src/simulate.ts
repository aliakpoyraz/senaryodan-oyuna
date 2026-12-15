import { legalChoices, Session } from "@oyun/engine";
import type { GameIndex } from "@oyun/engine";
import { err } from "./findings";
import type { Finding } from "./findings";

/**
 * Share of random bots each main ending must get. One constant for the
 * structure gate (stage 2) and the bot test (stage 5): an ending that almost
 * nobody reaches, or one that swallows most playthroughs, is a structure bug.
 */
export const ENDING_SHARE = { min: 0.1, max: 0.6, runs: 1000 } as const;

export interface SimulationOptions {
  runs?: number;
  seed?: number;
  /** Safety cap per run; a bot can bounce between a mid ending and its checkpoint. */
  maxSteps?: number;
}

export interface SimulationResult {
  runs: number;
  seed: number;
  /** Main ending id to number of runs that finished there. */
  endings: Record<string, number>;
  /** Mid ending id to number of times bots fell into it. */
  midEndings: Record<string, number>;
  /** Scenes per finished run, counting only the final timeline. */
  scenes: { min: number; avg: number; max: number };
  /** Runs that hit a dead end or the step cap. */
  stuck: number;
  /**
   * Where stuck runs stopped: the scene with no legal choice, or the checkpoint
   * a bot kept bouncing back to from mid endings.
   */
  stuckAt: Record<string, number>;
}

/**
 * The code half of the bot test (KK 7): bots that pick uniformly at random.
 * KK 2 already proves what is possible; this shows what is likely.
 */
export function simulate(index: GameIndex, opts: SimulationOptions = {}): SimulationResult {
  const runs = opts.runs ?? 50;
  const seed = opts.seed ?? 1;
  const maxSteps = opts.maxSteps ?? 500;
  const random = mulberry32(seed);

  const mainIds = index.game.nodes.filter((n) => n.type === "ending" && n.ending === "main").map((n) => n.id);
  const result: SimulationResult = {
    runs,
    seed,
    endings: Object.fromEntries(mainIds.map((id) => [id, 0])),
    midEndings: {},
    scenes: { min: 0, avg: 0, max: 0 },
    stuck: 0,
    stuckAt: {},
  };
  const lengths: number[] = [];

  for (let run = 0; run < runs; run++) {
    const session = new Session(index);
    let finished = false;
    let checkpoint: string | undefined;
    for (let step = 0; step < maxSteps; step++) {
      const current = session.view();
      if (current.ending?.kind === "main") {
        result.endings[current.node.id] = (result.endings[current.node.id] ?? 0) + 1;
        lengths.push(session.nodePath().filter((id) => index.nodes.get(id)?.type === "scene").length);
        finished = true;
        break;
      }
      if (current.ending?.kind === "mid") {
        result.midEndings[current.node.id] = (result.midEndings[current.node.id] ?? 0) + 1;
        if (!session.returnToCheckpoint()) break;
        checkpoint = session.view().node.id;
        continue;
      }
      const legal = legalChoices(current);
      if (legal.length === 0) {
        checkpoint = undefined; // a dead end: report the scene itself
        break;
      }
      session.choose(legal[Math.floor(random() * legal.length)]!);
    }
    if (!finished) {
      result.stuck++;
      const at = checkpoint ?? session.view().node.id;
      result.stuckAt[at] = (result.stuckAt[at] ?? 0) + 1;
    }
  }

  if (lengths.length > 0) {
    result.scenes = {
      min: Math.min(...lengths),
      avg: lengths.reduce((a, b) => a + b, 0) / lengths.length,
      max: Math.max(...lengths),
    };
  }
  return result;
}

/** Main ending ids with the share of bots that finished there, in game order. */
export function endingShares(sim: SimulationResult): { id: string; share: number }[] {
  return Object.entries(sim.endings).map(([id, count]) => ({ id, share: sim.runs ? count / sim.runs : 0 }));
}

/** "a %12.3, b %40.0": the distribution in one line, for gate notes and outlines. */
export function formatShares(sim: SimulationResult): string {
  return endingShares(sim)
    .map(({ id, share }) => `${id} %${(100 * share).toFixed(1)}`)
    .join(", ");
}

/**
 * The distribution gate: no bot may get stuck, and every main ending lies
 * between ENDING_SHARE.min and .max.
 */
export function checkEndingShares(sim: SimulationResult): Finding[] {
  const out: Finding[] = [];
  const pct = (x: number) => `%${(100 * x).toFixed(1)}`;
  // A share can look healthy while some states lead nowhere: check this first.
  for (const [node, count] of Object.entries(sim.stuckAt).sort((a, b) => b[1] - a[1])) {
    out.push(
      err(
        "ENDING_STUCK",
        `${sim.runs} rastgele oynanıştan ${count}'i bu düğümde takıldı ve hiçbir ana sona ulaşamadı. Ya seçilebilir seçenek kalmıyor ya da her seçenek bir ara sona düşüp buraya geri dönüyor (ör. bütün ana sonların koşulu aynı anda tutmuyor). Her durumda en az bir seçeneğin bir ana sona açık kalmasını sağla: bir seçeneğin koşulsuz bir ana son dalı olsun ya da ara sonların koşullarını birbirini kapatmayacak biçimde kur.`,
        { node },
      ),
    );
  }
  for (const { id, share } of endingShares(sim)) {
    if (share === 0) {
      out.push(err("ENDING_NEVER", `Rastgele oynayan ${sim.runs} bottan hiçbiri bu sona ulaşmadı.`, { node: id }));
    } else if (share < ENDING_SHARE.min) {
      out.push(err("ENDING_RARE", `Botların yalnızca ${pct(share)}'i bu sona ulaşıyor; en az ${pct(ENDING_SHARE.min)} olmalı. Sonun koşulunu gevşet (daha az koşul, başlangıca yakın eşik) ya da ona giden son seçimi her yoldan açık tut.`, { node: id }));
    } else if (share > ENDING_SHARE.max) {
      out.push(err("ENDING_DOMINANT", `Botların ${pct(share)}'i bu sona düşüyor; en çok ${pct(ENDING_SHARE.max)} olmalı. Bu son, ötekilerin koşulu tutmayınca düşülen bir "geri kalan her şey" sonu gibi çalışıyor; onu da kendi son seçimine bağla.`, { node: id }));
    }
  }
  return out;
}

/** Small seeded PRNG, so a simulation can be replayed exactly. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
