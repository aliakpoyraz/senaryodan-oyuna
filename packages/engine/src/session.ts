import { choose, codexFor, epiloguesFor, fillText, resolveSlots, start, view } from "./engine";
import type { GameIndex, PlayState, SlotValues, StepResult, View } from "./engine";
import type { CodexEntry, Epilogue } from "@oyun/schema";

interface Entry {
  state: PlayState;
  choice: string | null;
  /** Free text kept at this step (only for an accepted free-text answer). */
  said?: string;
  /** The pick's "X bunu hatırlayacak" notice, already filled. */
  remember?: string;
}

/** One step of the current timeline, for saving and for the player's panels. */
export interface LogEntry {
  node: string;
  choice: string;
  said?: string;
  remember?: string;
}

/**
 * One playthrough: the engine's pure states kept on a timeline, so rewinding
 * and returning to a checkpoint are just truncations. The player's slot values
 * are fixed for the session and fill every text it hands out.
 */
export class Session {
  private timeline: Entry[];
  readonly slots: SlotValues;

  constructor(
    readonly index: GameIndex,
    slots?: Readonly<Record<string, string | undefined>>,
  ) {
    this.slots = resolveSlots(index, slots);
    this.timeline = [{ state: start(index), choice: null }];
  }

  get state(): PlayState {
    return this.timeline[this.timeline.length - 1]!.state;
  }

  view(): View {
    return view(this.index, this.state, this.slots);
  }

  /** `said`: the free text, passed only when the interpreter accepted it. */
  choose(choiceId: string, said?: string): StepResult {
    const result = choose(this.index, this.state, choiceId, { said, slots: this.slots });
    this.timeline.push({ state: result.state, choice: choiceId, said: result.said, remember: result.remember });
    return result;
  }

  /** Fills placeholders against the current state. */
  fill(text: string): string {
    return fillText(this.index, text, this.state, this.slots);
  }

  epilogues(): Epilogue[] {
    return epiloguesFor(this.index, this.state, this.slots);
  }

  codex(): CodexEntry[] {
    return codexFor(this.index, this.state, this.slots);
  }

  get canRewind(): boolean {
    return this.timeline.length > 1;
  }

  rewind(steps = 1): void {
    this.timeline.length = Math.max(1, this.timeline.length - steps);
  }

  /** From a mid ending, go back to the moment its checkpoint node was entered. */
  returnToCheckpoint(): boolean {
    const node = this.index.nodes.get(this.state.node);
    if (node?.type !== "ending" || node.ending !== "mid" || !node.returnTo) return false;
    const at = this.timeline.findIndex((entry) => entry.state.node === node.returnTo);
    if (at < 0) return false;
    this.timeline.length = at + 1;
    return true;
  }

  /** Choices of the current timeline, as `node:choice`. */
  choices(): string[] {
    return this.log().map((step) => `${step.node}:${step.choice}`);
  }

  /** Steps of the current timeline, in order. */
  log(): LogEntry[] {
    return this.timeline.slice(1).map((entry, i) => ({
      node: this.timeline[i]!.state.node,
      choice: entry.choice!,
      ...(entry.said !== undefined ? { said: entry.said } : {}),
      ...(entry.remember !== undefined ? { remember: entry.remember } : {}),
    }));
  }

  /** "Hatırlananlar": the remember notices of the current timeline, oldest first. */
  remembered(): { node: string; text: string }[] {
    return this.log().flatMap((step) => (step.remember ? [{ node: step.node, text: step.remember }] : []));
  }

  /** Nodes of the current timeline, in order, without repeats for in-node steps. */
  nodePath(): string[] {
    const path: string[] = [];
    for (const { state } of this.timeline) {
      if (path[path.length - 1] !== state.node) path.push(state.node);
    }
    return path;
  }
}
