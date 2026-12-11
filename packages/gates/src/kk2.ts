import { buildIndex, CONTINUE_ID, EXIT_ID } from "@oyun/engine";
import type { Game, GameNode, Goto } from "@oyun/schema";
import { collectSites, gotoTargets, leafConditions } from "@oyun/schema";
import { err, report, warn } from "./findings";
import type { Finding, GateReport } from "./findings";
import { checkIntegrity } from "./integrity";
import { searchStateSpace } from "./search";

/** Inclusive [min, max] ranges a game is expected to land in. */
export interface Targets {
  nodes?: [number, number];
  mainEndings?: [number, number];
  /** Scenes in a single playthrough, shortest to longest. */
  playScenes?: [number, number];
}

/** Defaults from the roadmap; `quick` is the 5-6 scene fast mode. */
export const TARGETS = {
  full: { nodes: [25, 30], mainEndings: [3, 4], playScenes: [12, 15] },
  quick: { nodes: [7, 10], mainEndings: [2, 3], playScenes: [5, 6] },
} satisfies Record<string, Targets>;

export interface KK2Options {
  targets?: Targets;
  maxStates?: number;
}

export interface KK2Stats {
  nodes: number;
  scenes: number;
  mainEndings: number;
  midEndings: number;
  states: number;
  truncated: boolean;
  playScenes: { min: number; max: number } | null;
}

/**
 * KK 2 · Grafik: no dead ends, every ending reachable, every planted flag
 * used, every lock openable. Runs on the structure-stage skeleton and again on
 * the finished game, since the writers' effects can change the answers.
 */
export function runKK2(game: Game, opts: KK2Options = {}): GateReport<KK2Stats> {
  const scenes = game.nodes.filter((n) => n.type === "scene").length;
  const mainEndings = game.nodes.filter((n) => n.type === "ending" && n.ending === "main").length;
  const stats: KK2Stats = {
    nodes: game.nodes.length,
    scenes,
    mainEndings,
    midEndings: game.nodes.length - scenes - mainEndings,
    states: 0,
    truncated: false,
    playScenes: null,
  };

  const broken = checkIntegrity(game).filter((f) => f.severity === "error");
  if (broken.length > 0) return report("KK2", broken, stats);

  const findings: Finding[] = [...checkStructure(game), ...checkUsage(game)];
  if (mainEndings === 0) findings.push(err("NO_MAIN_ENDING", "Oyunda hiç ana son yok."));

  const search = searchStateSpace(buildIndex(game), { maxStates: opts.maxStates });
  stats.states = search.states;
  stats.truncated = search.truncated;
  stats.playScenes = search.play;

  if (search.truncated) {
    findings.push(warn("SEARCH_TRUNCATED", `Durum uzayı ${search.states} durumda kesildi; aşağıdaki sonuçlar eksik olabilir.`));
  }
  for (const [node, example] of search.deadEnds) {
    findings.push(err("DEAD_END", "Bu düğümde seçilebilir hiçbir seçeneğin kalmadığı bir durum var.", { node, example }));
  }
  for (const [node, example] of search.returnViolations) {
    findings.push(err("RETURN_NOT_VISITED", "Bu ara sona, kontrol noktasından geçmeden ulaşılabiliyor.", { node, example }));
  }

  // Unless the search was cut short, "never seen" means "impossible".
  if (!search.truncated) {
    const orphans = new Set(findings.filter((f) => f.code === "NODE_ORPHAN").map((f) => f.node));
    for (const node of game.nodes) {
      if (search.reachedNodes.has(node.id) || orphans.has(node.id)) continue;
      const code = node.type === "ending" ? "ENDING_UNREACHABLE" : "NODE_UNREACHABLE";
      const what = node.type === "ending" ? "Bu sona" : "Bu sahneye";
      findings.push(err(code, `${what} hiçbir oynanışta ulaşılamıyor.`, { node: node.id }));
    }
    for (const [key, { yes, no }] of search.locks) {
      const [node, choice] = key.split("/") as [string, string];
      if (yes === 0) findings.push(err("LOCK_NEVER_OPENS", `Kilitli seçenek hiçbir oynanışta açılmıyor: ${choice}`, { node }));
      else if (no === 0) findings.push(warn("LOCK_ALWAYS_OPEN", `Seçeneğin koşulu her oynanışta sağlanıyor; kilit hiç görünmüyor: ${choice}`, { node }));
    }
    for (const node of game.nodes) {
      if (!search.reachedNodes.has(node.id)) continue;
      for (const exit of exitsOf(node)) {
        if (typeof exit.next === "string") continue;
        const taken = (branch: number | "else") => search.casesTaken.has(`${node.id}/${exit.id}#${branch}`);
        // An exit behind a lock that never opens is already reported above.
        if (!taken("else") && !exit.next.cases.some((_, i) => taken(i))) continue;
        exit.next.cases.forEach((c, i) => {
          if (!taken(i)) findings.push(warn("CASE_NEVER_TAKEN", `Koşullu çıkışın ${i + 1}. dalı (${c.to}) hiç seçilmiyor: ${exit.id}`, { node: node.id }));
        });
        if (!taken("else")) findings.push(warn("CASE_NEVER_TAKEN", `Koşullu çıkışın varsayılan dalı (${exit.next.else}) hiç seçilmiyor: ${exit.id}`, { node: node.id }));
      }
    }
    for (const [path, { yes, no }] of search.beats) {
      const node = path.slice("nodes[".length, path.indexOf("]"));
      if (yes === 0) findings.push(warn("BEAT_NEVER_SHOWN", "Koşullu metin hiçbir oynanışta gösterilmiyor.", { node, path }));
      else if (no === 0) findings.push(warn("BEAT_ALWAYS_SHOWN", "Koşullu metin her oynanışta gösteriliyor; koşul gereksiz.", { node, path }));
    }
  }

  findings.push(...checkTargets(stats, opts.targets));
  return report("KK2", findings, stats);
}

function exitsOf(node: GameNode): { id: string; next: Goto }[] {
  if (node.type !== "scene") return [];
  const interaction = node.interaction;
  switch (interaction.type) {
    case "choice":
      return interaction.options;
    case "freeText":
      return interaction.intents;
    case "explore":
      return [{ id: EXIT_ID, next: interaction.exit.next }];
    case "continue":
      return [{ id: CONTINUE_ID, next: interaction.next }];
  }
}

/** Shape of the node graph, ignoring state: nothing orphaned, nothing circular. */
function checkStructure(game: Game): Finding[] {
  const out: Finding[] = [];
  const edges = new Map<string, Set<string>>(game.nodes.map((n) => [n.id, new Set()]));
  for (const { goto, from } of collectSites(game).gotos) {
    for (const target of gotoTargets(goto)) edges.get(from)?.add(target);
  }

  const seen = new Set([game.start]);
  const stack = [game.start];
  while (stack.length > 0) {
    for (const next of edges.get(stack.pop()!) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  for (const node of game.nodes) {
    if (!seen.has(node.id)) out.push(err("NODE_ORPHAN", "Bu düğüme giden hiçbir bağlantı yok.", { node: node.id }));
  }

  // Depth-first colouring: meeting a node that is still open closes a loop.
  const done = new Set<string>();
  const open: string[] = [];
  let reported = false;
  const visit = (id: string): void => {
    if (done.has(id) || reported) return;
    const at = open.indexOf(id);
    if (at >= 0) {
      const loop = [...open.slice(at), id].join(" → ");
      out.push(err("CYCLE", `Grafikte döngü var: ${loop}. Oynanış süresi ölçülemez; dönüş için keşif sahnesi ya da ara son kullan.`, { node: id }));
      reported = true;
      return;
    }
    open.push(id);
    for (const next of edges.get(id) ?? []) visit(next);
    open.pop();
    done.add(id);
  };
  for (const node of game.nodes) visit(node.id);
  return out;
}

/** Every flag is both planted and paid off; every variable both moves and matters. */
function checkUsage(game: Game): Finding[] {
  const out: Finding[] = [];
  const sites = collectSites(game);

  const flagsRaised = new Set<string>();
  const varsChanged = new Set<string>();
  for (const { effect } of sites.effects) {
    if (effect.type === "flag") {
      if (effect.value ?? true) flagsRaised.add(effect.flag);
    } else if (effect.type === "set" || effect.by !== 0) {
      varsChanged.add(effect.var);
    }
  }
  const flagsRead = new Set<string>();
  const varsRead = new Set<string>();
  for (const { cond } of sites.conditions) {
    for (const leaf of leafConditions(cond)) {
      if (leaf.type === "flag") flagsRead.add(leaf.flag);
      else if (leaf.type === "var") varsRead.add(leaf.var);
    }
  }

  for (const flag of game.state.flags) {
    const path = `state.flags[${flag.id}]`;
    const raised = flagsRaised.has(flag.id);
    const read = flagsRead.has(flag.id);
    if (raised && !read) out.push(err("FLAG_NEVER_READ", `Bayrak ekiliyor ama hiçbir yerde kullanılmıyor: ${flag.id}`, { path }));
    else if (!raised && read) out.push(err("FLAG_NEVER_SET", `Bayrağa bakılıyor ama hiçbir seçim onu kaldırmıyor: ${flag.id}`, { path }));
    else if (!raised && !read) out.push(warn("FLAG_UNUSED", `Bayrak tanımlı ama kullanılmıyor: ${flag.id}`, { path }));
  }
  for (const variable of game.state.variables) {
    const path = `state.variables[${variable.id}]`;
    if (!varsRead.has(variable.id)) out.push(err("VAR_NEVER_READ", `Değişken hiçbir koşulu ya da sonu etkilemiyor: ${variable.id}`, { path }));
    if (!varsChanged.has(variable.id)) out.push(warn("VAR_NEVER_CHANGED", `Değişkeni hiçbir seçim değiştirmiyor: ${variable.id}`, { path }));
  }
  return out;
}

function checkTargets(stats: KK2Stats, targets: Targets | undefined): Finding[] {
  if (!targets) return [];
  const out: Finding[] = [];
  const outside = (value: number, [min, max]: [number, number]) => value < min || value > max;

  if (targets.nodes && outside(stats.nodes, targets.nodes)) {
    out.push(err("TARGET_NODES", `Düğüm sayısı ${stats.nodes}; hedef ${targets.nodes[0]}-${targets.nodes[1]}.`));
  }
  if (targets.mainEndings && outside(stats.mainEndings, targets.mainEndings)) {
    out.push(err("TARGET_ENDINGS", `Ana son sayısı ${stats.mainEndings}; hedef ${targets.mainEndings[0]}-${targets.mainEndings[1]}.`));
  }
  if (targets.playScenes && stats.playScenes) {
    const { min, max } = stats.playScenes;
    if (min < targets.playScenes[0] || max > targets.playScenes[1]) {
      out.push(err("TARGET_LENGTH", `Bir oynanış ${min}-${max} sahne sürüyor; hedef ${targets.playScenes[0]}-${targets.playScenes[1]}.`));
    }
  }
  return out;
}
