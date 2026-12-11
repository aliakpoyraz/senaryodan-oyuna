// Type-only imports: this module must stay free of zod so the engine can use it in the browser.
import type { Beat, ChoiceOption, Condition, Effect, Game, Goto, Intent } from "./game";

export interface Site {
  node?: string;
  path: string;
}

export type ConditionRole = "beat" | "requires" | "case" | "epilogue" | "codex";

export interface Sites {
  conditions: { cond: Condition; role: ConditionRole; site: Site }[];
  effects: { effect: Effect; site: Site }[];
  gotos: { goto: Goto; from: string; site: Site }[];
  beats: { beat: Beat; site: Site }[];
}

export type LeafCondition = Extract<Condition, { type: "var" | "flag" | "visited" }>;

export function leafConditions(cond: Condition): LeafCondition[] {
  switch (cond.type) {
    case "all":
    case "any":
      return cond.of.flatMap(leafConditions);
    case "not":
      return leafConditions(cond.of);
    default:
      return [cond];
  }
}

export function gotoTargets(goto: Goto): string[] {
  return typeof goto === "string" ? [goto] : [...goto.cases.map((c) => c.to), goto.else];
}

/** Every condition, effect, exit and beat in the game, each with a readable path. */
export function collectSites(game: Game): Sites {
  const out: Sites = { conditions: [], effects: [], gotos: [], beats: [] };

  const addCondition = (cond: Condition | undefined, role: ConditionRole, site: Site) => {
    if (cond) out.conditions.push({ cond, role, site });
  };
  const addBeats = (beats: readonly Beat[] | undefined, node: string, base: string) => {
    beats?.forEach((beat, i) => {
      const path = `${base}[${i}]`;
      out.beats.push({ beat, site: { node, path } });
      addCondition(beat.when, "beat", { node, path: `${path}.when` });
    });
  };
  const addEffects = (effects: readonly Effect[] | undefined, node: string, base: string) => {
    effects?.forEach((effect, i) => out.effects.push({ effect, site: { node, path: `${base}[${i}]` } }));
  };
  const addGoto = (goto: Goto, node: string, path: string) => {
    out.gotos.push({ goto, from: node, site: { node, path } });
    if (typeof goto !== "string") {
      goto.cases.forEach((c, i) => addCondition(c.when, "case", { node, path: `${path}.cases[${i}].when` }));
    }
  };
  const addExit = (exit: ChoiceOption | Intent, node: string, base: string) => {
    if ("requires" in exit) addCondition(exit.requires, "requires", { node, path: `${base}.requires` });
    addEffects(exit.effects, node, `${base}.effects`);
    addBeats(exit.outcome, node, `${base}.outcome`);
    addGoto(exit.next, node, `${base}.next`);
  };

  for (const node of game.nodes) {
    const base = `nodes[${node.id}]`;
    addBeats(node.beats, node.id, `${base}.beats`);
    addEffects(node.onEnter, node.id, `${base}.onEnter`);
    if (node.type !== "scene") continue;

    const interaction = node.interaction;
    const ib = `${base}.interaction`;
    switch (interaction.type) {
      case "choice":
        for (const option of interaction.options) addExit(option, node.id, `${ib}.options[${option.id}]`);
        break;
      case "freeText":
        for (const intent of interaction.intents) addExit(intent, node.id, `${ib}.intents[${intent.id}]`);
        break;
      case "explore":
        for (const spot of interaction.spots) {
          const sb = `${ib}.spots[${spot.id}]`;
          addCondition(spot.requires, "requires", { node: node.id, path: `${sb}.requires` });
          addBeats(spot.beats, node.id, `${sb}.beats`);
          addEffects(spot.effects, node.id, `${sb}.effects`);
        }
        addGoto(interaction.exit.next, node.id, `${ib}.exit.next`);
        break;
      case "continue":
        addGoto(interaction.next, node.id, `${ib}.next`);
        break;
    }
  }

  for (const epilogue of game.epilogues ?? []) {
    addCondition(epilogue.when, "epilogue", { path: `epilogues[${epilogue.id}].when` });
  }
  for (const entry of game.codex ?? []) {
    addCondition(entry.unlock, "codex", { path: `codex[${entry.id}].unlock` });
  }
  return out;
}
