import type { EventLog } from "./events";

export interface Verdict {
  passed: boolean;
  /** Higher is better; picks the best version when no round passes. */
  score: number;
  /** Why it failed, addressed to the producer. Empty when it passed. */
  feedback: string[];
}

export interface Round<T> {
  round: number;
  value: T;
  verdict: Verdict;
}

export interface LoopResult<T> {
  value: T;
  passed: boolean;
  rounds: Round<T>[];
}

export interface LoopOptions<T> {
  name: string;
  log: EventLog;
  maxRounds?: number;
  /** `previous` is the last rejected version and `feedback` why it was rejected. */
  produce: (previous: { value: T; feedback: string[] } | null) => Promise<T>;
  check: (value: T, round: number) => Promise<Verdict>;
}

/**
 * Produce, check, send the reasons back; at most `maxRounds` times. When no
 * round passes, the build goes on with the best-scoring version and the
 * give-up goes into the log for the build report.
 */
export async function reviseLoop<T>(opts: LoopOptions<T>): Promise<LoopResult<T>> {
  const maxRounds = opts.maxRounds ?? 3;
  const rounds: Round<T>[] = [];
  let previous: { value: T; feedback: string[] } | null = null;

  for (let round = 1; round <= maxRounds; round++) {
    const value = await opts.produce(previous);
    const verdict = await opts.check(value, round);
    rounds.push({ round, value, verdict });
    opts.log.emit({ type: "loop.round", loop: opts.name, round, passed: verdict.passed, score: verdict.score });
    if (verdict.passed) return { value, passed: true, rounds };
    previous = { value, feedback: verdict.feedback };
  }

  const best = rounds.reduce((a, b) => (b.verdict.score > a.verdict.score ? b : a));
  opts.log.emit({ type: "loop.giveup", loop: opts.name, rounds: maxRounds, bestRound: best.round, score: best.verdict.score });
  return { value: best.value, passed: false, rounds };
}
