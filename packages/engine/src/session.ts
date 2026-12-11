import { choose, start, view } from "./engine";
import type { GameIndex, PlayState, StepResult, View } from "./engine";

/**
 * One playthrough: the engine's pure states kept on a timeline, so rewinding
 * and returning to a checkpoint are just truncations.
 */
export class Session {
  private timeline: { state: PlayState; choice: string | null }[];

  constructor(readonly index: GameIndex) {
    this.timeline = [{ state: start(index), choice: null }];
  }

  get state(): PlayState {
    return this.timeline[this.timeline.length - 1]!.state;
  }

  view(): View {
    return view(this.index, this.state);
  }

  choose(choiceId: string): StepResult {
    const result = choose(this.index, this.state, choiceId);
    this.timeline.push({ state: result.state, choice: choiceId });
    return result;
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
    return this.timeline.slice(1).map((entry, i) => `${this.timeline[i]!.state.node}:${entry.choice}`);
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
