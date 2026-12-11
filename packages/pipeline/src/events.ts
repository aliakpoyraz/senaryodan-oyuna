import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Usage } from "./model";

/**
 * Everything the build does, one record per line. The live panel and the build
 * report are both read from this log; agents never talk to each other directly.
 */
export type BuildEvent =
  | { type: "run.start"; runId: string; input: string }
  | { type: "run.done"; runId: string; ok: boolean; reason?: string }
  | { type: "stage.start"; stage: string }
  | { type: "stage.done"; stage: string }
  | { type: "call.start"; role: string; model: string; attempt: number }
  | { type: "call.cached"; role: string }
  | { type: "call.done"; role: string; model: string; durationMs: number; costUsd: number; usage: Usage }
  | { type: "call.retry"; role: string; attempt: number; reason: string }
  | { type: "gate"; gate: string; round: number; passed: boolean; score?: number; notes: string[] }
  | { type: "loop.round"; loop: string; round: number; passed: boolean; score: number }
  | { type: "loop.giveup"; loop: string; rounds: number; bestRound: number; score: number }
  | { type: "decision"; by: string; text: string };

export type Stamped = BuildEvent & { at: string };

export interface EventLog {
  emit(event: BuildEvent): void;
}

export class JsonlLog implements EventLog {
  constructor(
    private readonly file: string,
    private readonly onEvent?: (event: Stamped) => void,
  ) {
    mkdirSync(dirname(file), { recursive: true });
  }

  emit(event: BuildEvent): void {
    const stamped = { at: new Date().toISOString(), ...event } as Stamped;
    appendFileSync(this.file, `${JSON.stringify(stamped)}\n`);
    this.onEvent?.(stamped);
  }
}

export class MemoryLog implements EventLog {
  readonly events: BuildEvent[] = [];
  emit(event: BuildEvent): void {
    this.events.push(event);
  }
}
