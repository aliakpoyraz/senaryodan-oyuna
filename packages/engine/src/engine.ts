import type {
  Beat,
  CodexEntry,
  Condition,
  Effect,
  Epilogue,
  Game,
  GameNode,
  Goto,
  Transition,
  VariableDef,
} from "@oyun/schema";
import { collectSites, leafConditions } from "@oyun/schema/walk";

/**
 * Pure game logic: no I/O, no DOM, no randomness. The web player, the code gates
 * and the bot test all run this same module, so what a gate verified is exactly
 * what the player gets.
 */

/** Reserved choice ids for interactions that have a single built-in exit. */
export const EXIT_ID = "exit";
export const CONTINUE_ID = "continue";

export interface GameIndex {
  readonly game: Game;
  readonly nodes: ReadonlyMap<string, GameNode>;
  readonly vars: ReadonlyMap<string, VariableDef>;
  readonly varOrder: readonly string[];
  readonly flagOrder: readonly string[];
  /** Nodes whose "was visited" fact some condition or checkpoint depends on. */
  readonly trackedVisits: readonly string[];
}

export interface PlayState {
  readonly node: string;
  readonly vars: Readonly<Record<string, number>>;
  readonly flags: Readonly<Record<string, boolean>>;
  /** Node ids in order of first visit; includes the current node. */
  readonly visited: readonly string[];
  /** Spots already examined in the current explore node. */
  readonly examined: readonly string[];
}

export type ChoiceKind = "option" | "intent" | "spot" | "exit" | "continue";

export interface ChoiceView {
  id: string;
  kind: ChoiceKind;
  text: string;
  locked: boolean;
  lockedHint?: string;
  /** Not listed to the player; taken only when the timer runs out. */
  hidden: boolean;
  /** Has a `requires` condition (whether or not it currently holds). */
  conditional: boolean;
}

export interface View {
  node: GameNode;
  mode: "choice" | "freeText" | "explore" | "continue" | "ending";
  beats: Beat[];
  prompt?: string;
  choices: ChoiceView[];
  timer?: { seconds: number; onTimeout: string };
  freeText?: { placeholder?: string; fallback: string };
  ending?: { kind: "main" | "mid"; returnTo?: string };
}

export interface StepResult {
  from: string;
  to: string;
  choice: string;
  state: PlayState;
  /** Reaction beats of the pick, already filtered by their conditions. */
  outcome: Beat[];
  /** Absent when the step stays in the same node (examining a spot). */
  transition?: Transition;
  /** Which branch a conditional exit took; absent for a plain node id. */
  routedCase?: number | "else";
  remember?: string;
}

export function buildIndex(game: Game): GameIndex {
  const tracked = new Set<string>();
  for (const { cond } of collectSites(game).conditions) {
    for (const leaf of leafConditions(cond)) if (leaf.type === "visited") tracked.add(leaf.node);
  }
  for (const node of game.nodes) {
    if (node.type === "ending" && node.returnTo) tracked.add(node.returnTo);
  }
  return {
    game,
    nodes: new Map(game.nodes.map((n) => [n.id, n])),
    vars: new Map(game.state.variables.map((v) => [v.id, v])),
    varOrder: game.state.variables.map((v) => v.id),
    flagOrder: game.state.flags.map((f) => f.id),
    trackedVisits: [...tracked].sort(),
  };
}

export function evalCondition(cond: Condition, state: PlayState): boolean {
  switch (cond.type) {
    case "var": {
      const value = state.vars[cond.var] ?? 0;
      switch (cond.op) {
        case "gte":
          return value >= cond.value;
        case "gt":
          return value > cond.value;
        case "lte":
          return value <= cond.value;
        case "lt":
          return value < cond.value;
        case "eq":
          return value === cond.value;
        case "neq":
          return value !== cond.value;
      }
    }
    case "flag":
      return (state.flags[cond.flag] ?? false) === (cond.is ?? true);
    case "visited":
      return state.visited.includes(cond.node);
    case "all":
      return cond.of.every((c) => evalCondition(c, state));
    case "any":
      return cond.of.some((c) => evalCondition(c, state));
    case "not":
      return !evalCondition(cond.of, state);
  }
}

export function applyEffects(
  index: GameIndex,
  state: PlayState,
  effects: readonly Effect[] | undefined,
): PlayState {
  if (!effects || effects.length === 0) return state;
  const vars = { ...state.vars };
  const flags = { ...state.flags };
  for (const effect of effects) {
    if (effect.type === "flag") {
      flags[effect.flag] = effect.value ?? true;
      continue;
    }
    const def = index.vars.get(effect.var);
    if (!def) throw new Error(`Bilinmeyen değişken: ${effect.var}`);
    const raw = effect.type === "add" ? (vars[effect.var] ?? def.initial) + effect.by : effect.to;
    vars[effect.var] = Math.min(def.max, Math.max(def.min, raw));
  }
  return { ...state, vars, flags };
}

export function resolveGoto(goto: Goto, state: PlayState): { to: string; routedCase?: number | "else" } {
  if (typeof goto === "string") return { to: goto };
  const hit = goto.cases.findIndex((c) => evalCondition(c.when, state));
  return hit >= 0 ? { to: goto.cases[hit]!.to, routedCase: hit } : { to: goto.else, routedCase: "else" };
}

function getNode(index: GameIndex, id: string): GameNode {
  const node = index.nodes.get(id);
  if (!node) throw new Error(`Bilinmeyen düğüm: ${id}`);
  return node;
}

function enter(index: GameIndex, state: PlayState, nodeId: string): PlayState {
  const node = getNode(index, nodeId);
  const visited = state.visited.includes(nodeId) ? state.visited : [...state.visited, nodeId];
  return applyEffects(index, { ...state, node: nodeId, visited, examined: [] }, node.onEnter);
}

export function start(index: GameIndex): PlayState {
  const vars: Record<string, number> = {};
  for (const def of index.game.state.variables) vars[def.id] = def.initial;
  const flags: Record<string, boolean> = {};
  for (const id of index.flagOrder) flags[id] = false;
  return enter(index, { node: "", vars, flags, visited: [], examined: [] }, index.game.start);
}

export function visibleBeats(beats: readonly Beat[] | undefined, state: PlayState): Beat[] {
  return (beats ?? []).filter((beat) => !beat.when || evalCondition(beat.when, state));
}

/** What the player sees and can do in the current state. */
export function view(index: GameIndex, state: PlayState): View {
  const node = getNode(index, state.node);
  const beats = visibleBeats(node.beats, state);

  if (node.type === "ending") {
    return { node, mode: "ending", beats, choices: [], ending: { kind: node.ending, returnTo: node.returnTo } };
  }

  const interaction = node.interaction;
  switch (interaction.type) {
    case "choice":
      return {
        node,
        mode: "choice",
        beats,
        prompt: interaction.prompt,
        timer: interaction.timer,
        choices: interaction.options.map((option) => ({
          id: option.id,
          kind: "option",
          text: option.text,
          locked: option.requires ? !evalCondition(option.requires, state) : false,
          lockedHint: option.lockedHint,
          hidden: option.hidden ?? false,
          conditional: option.requires !== undefined,
        })),
      };
    case "freeText":
      return {
        node,
        mode: "freeText",
        beats,
        prompt: interaction.prompt,
        freeText: { placeholder: interaction.placeholder, fallback: interaction.fallback },
        choices: interaction.intents.map((intent) => ({
          id: intent.id,
          kind: "intent",
          text: intent.description,
          locked: false,
          hidden: false,
          conditional: false,
        })),
      };
    case "explore":
      return {
        node,
        mode: "explore",
        beats,
        prompt: interaction.prompt,
        choices: [
          ...interaction.spots
            .filter((spot) => !state.examined.includes(spot.id))
            .map(
              (spot): ChoiceView => ({
                id: spot.id,
                kind: "spot",
                text: spot.label,
                locked: spot.requires ? !evalCondition(spot.requires, state) : false,
                hidden: false,
                conditional: spot.requires !== undefined,
              }),
            ),
          { id: EXIT_ID, kind: "exit", text: interaction.exit.text, locked: false, hidden: false, conditional: false },
        ],
      };
    case "continue":
      return {
        node,
        mode: "continue",
        beats,
        choices: [
          {
            id: CONTINUE_ID,
            kind: "continue",
            text: interaction.text ?? "Devam",
            locked: false,
            hidden: false,
            conditional: false,
          },
        ],
      };
  }
}

/**
 * Choice ids that can be taken right now. A hidden option counts: taking it
 * stands for letting the timer run out.
 */
export function legalChoices(v: View): string[] {
  return v.choices.filter((c) => !c.locked && (!c.hidden || v.timer?.onTimeout === c.id)).map((c) => c.id);
}

interface ExitDef {
  effects?: readonly Effect[];
  next: Goto;
  transition?: Transition;
  outcome?: readonly Beat[];
  remember?: string;
}

/**
 * Order of a step: the pick's effects, then routing (conditional exits see the
 * new values), then the target node's onEnter effects. Outcome beats are also
 * filtered against the state after the pick's effects.
 */
function takeExit(index: GameIndex, state: PlayState, exit: ExitDef, choice: string): StepResult {
  const after = applyEffects(index, state, exit.effects);
  const routed = resolveGoto(exit.next, after);
  return {
    from: state.node,
    to: routed.to,
    choice,
    state: enter(index, after, routed.to),
    outcome: visibleBeats(exit.outcome, after),
    transition: exit.transition ?? "cut",
    routedCase: routed.routedCase,
    remember: exit.remember,
  };
}

export function choose(index: GameIndex, state: PlayState, choiceId: string): StepResult {
  const current = view(index, state);
  const node = current.node;
  if (node.type === "ending") throw new Error(`Oyun bitti: ${node.id}`);
  if (!legalChoices(current).includes(choiceId)) {
    throw new Error(`Seçilemez: ${node.id} düğümünde "${choiceId}"`);
  }

  const interaction = node.interaction;
  switch (interaction.type) {
    case "choice":
      return takeExit(index, state, interaction.options.find((o) => o.id === choiceId)!, choiceId);
    case "freeText":
      return takeExit(index, state, interaction.intents.find((i) => i.id === choiceId)!, choiceId);
    case "continue":
      return takeExit(index, state, interaction, choiceId);
    case "explore": {
      if (choiceId === EXIT_ID) return takeExit(index, state, interaction.exit, choiceId);
      const spot = interaction.spots.find((s) => s.id === choiceId)!;
      const after = applyEffects(index, { ...state, examined: [...state.examined, spot.id] }, spot.effects);
      return { from: node.id, to: node.id, choice: choiceId, state: after, outcome: visibleBeats(spot.beats, after) };
    }
  }
}

/**
 * Identity of a state for search: two states with the same key behave the same
 * from here on. Visits are included only where some rule depends on them.
 */
export function stateKey(index: GameIndex, state: PlayState): string {
  const vars = index.varOrder.map((id) => state.vars[id] ?? 0).join(",");
  const flags = index.flagOrder.map((id) => (state.flags[id] ? "1" : "0")).join("");
  const visits = index.trackedVisits.map((id) => (state.visited.includes(id) ? "1" : "0")).join("");
  const examined = [...state.examined].sort().join(",");
  return `${state.node}|${vars}|${flags}|${visits}|${examined}`;
}

export function epiloguesFor(index: GameIndex, state: PlayState): Epilogue[] {
  return (index.game.epilogues ?? []).filter((e) => !e.when || evalCondition(e.when, state));
}

export function codexFor(index: GameIndex, state: PlayState): CodexEntry[] {
  return (index.game.codex ?? []).filter((e) => !e.unlock || evalCondition(e.unlock, state));
}
