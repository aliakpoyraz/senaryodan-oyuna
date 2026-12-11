// Type-only imports: this module must stay free of zod so the engine can use it in the browser.
import type { Beat, ChoiceOption, Condition, Effect, Game, Goto, Intent } from "./game";

export interface Site {
  node?: string;
  path: string;
}

export type ConditionRole = "beat" | "requires" | "case" | "epilogue" | "codex";

/**
 * When the player reads a text: in the node before acting ("node"), right after
 * a pick ("exit"), or outside the scene flow: epilogues and codex ("extra").
 */
export type TextPhase = "node" | "exit" | "extra";

export interface TextSite {
  text: string;
  site: Site;
  phase: TextPhase;
  /** Set for beat texts, so a check can look at the beat's voice. */
  beat?: Beat;
}

export interface Sites {
  conditions: { cond: Condition; role: ConditionRole; site: Site }[];
  effects: { effect: Effect; site: Site }[];
  gotos: { goto: Goto; from: string; site: Site }[];
  beats: { beat: Beat; site: Site }[];
  /** Every player-visible text the engine fills placeholders in (see `fillText`). */
  texts: TextSite[];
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
  const out: Sites = { conditions: [], effects: [], gotos: [], beats: [], texts: [] };

  const addText = (text: string | undefined, phase: TextPhase, site: Site) => {
    if (text !== undefined) out.texts.push({ text, site, phase });
  };
  const addCondition = (cond: Condition | undefined, role: ConditionRole, site: Site) => {
    if (cond) out.conditions.push({ cond, role, site });
  };
  const addBeats = (beats: readonly Beat[] | undefined, node: string, base: string, phase: TextPhase = "node") => {
    beats?.forEach((beat, i) => {
      const path = `${base}[${i}]`;
      out.beats.push({ beat, site: { node, path } });
      out.texts.push({ text: beat.text, site: { node, path: `${path}.text` }, phase, beat });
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
    if ("text" in exit) {
      addText(exit.text, "node", { node, path: `${base}.text` });
      addText(exit.lockedHint, "node", { node, path: `${base}.lockedHint` });
    }
    addEffects(exit.effects, node, `${base}.effects`);
    addBeats(exit.outcome, node, `${base}.outcome`, "exit");
    addText(exit.remember, "exit", { node, path: `${base}.remember` });
    addGoto(exit.next, node, `${base}.next`);
  };

  for (const node of game.nodes) {
    const base = `nodes[${node.id}]`;
    addBeats(node.beats, node.id, `${base}.beats`);
    addEffects(node.onEnter, node.id, `${base}.onEnter`);
    if (node.type !== "scene") continue;

    const interaction = node.interaction;
    const ib = `${base}.interaction`;
    if (interaction.type !== "continue") addText(interaction.prompt, "node", { node: node.id, path: `${ib}.prompt` });
    if (interaction.type === "freeText") addText(interaction.placeholder, "node", { node: node.id, path: `${ib}.placeholder` });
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
          addText(spot.label, "node", { node: node.id, path: `${sb}.label` });
          addBeats(spot.beats, node.id, `${sb}.beats`);
          addEffects(spot.effects, node.id, `${sb}.effects`);
        }
        addText(interaction.exit.text, "node", { node: node.id, path: `${ib}.exit.text` });
        addGoto(interaction.exit.next, node.id, `${ib}.exit.next`);
        break;
      case "continue":
        addText(interaction.text, "node", { node: node.id, path: `${ib}.text` });
        addGoto(interaction.next, node.id, `${ib}.next`);
        break;
    }
  }

  for (const epilogue of game.epilogues ?? []) {
    addCondition(epilogue.when, "epilogue", { path: `epilogues[${epilogue.id}].when` });
    addText(epilogue.title, "extra", { path: `epilogues[${epilogue.id}].title` });
    addText(epilogue.text, "extra", { path: `epilogues[${epilogue.id}].text` });
  }
  for (const entry of game.codex ?? []) {
    addCondition(entry.unlock, "codex", { path: `codex[${entry.id}].unlock` });
    addText(entry.title, "extra", { path: `codex[${entry.id}].title` });
    addText(entry.text, "extra", { path: `codex[${entry.id}].text` });
  }
  return out;
}
