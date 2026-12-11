import type { Condition, Effect, Game, Goto } from "@oyun/schema";
import { collectSites, gotoTargets, leafConditions, parseGame } from "@oyun/schema";
import { err, report, warn } from "./findings";
import type { Finding, GateReport } from "./findings";
import { checkIntegrity } from "./integrity";
import { checkPersonal } from "./personal";

export interface KK3Options {
  /** Structure-stage output: beats may still be empty. */
  skeleton?: boolean;
}

export type KK3Report = GateReport & { game?: Game };

/** A multi-way or timed choice is reserved for scenes at this tension or above. */
const DRAMATIC_TENSION = 4;
const OPTION_TEXT_MAX = 90;

/**
 * KK 3 · Şema ve mantık: the file has the right shape, references resolve,
 * values stay in range, scenes have content and choices are real choices,
 * placeholders and echoes resolve, and every act remembers something.
 */
export function runKK3(input: unknown, opts: KK3Options = {}): KK3Report {
  const parsed = parseGame(input);
  if (!parsed.ok) {
    return report(
      "KK3",
      parsed.issues.map((issue) => err("SCHEMA", issue.message, { path: issue.path, node: issue.node })),
    );
  }
  const game = parsed.game;
  const findings = [
    ...checkIntegrity(game),
    ...checkValues(game),
    ...checkContent(game, opts),
    ...checkPersonal(game, opts),
    ...checkEndingEntries(game, Boolean(opts.skeleton)),
  ];
  return { ...report("KK3", findings), game };
}

function checkValues(game: Game): Finding[] {
  const out: Finding[] = [];
  const vars = new Map(game.state.variables.map((v) => [v.id, v]));
  const sites = collectSites(game);

  for (const { effect, site } of sites.effects) {
    if (effect.type === "flag") continue;
    const def = vars.get(effect.var);
    if (!def) continue;
    if (effect.type === "set" && (effect.to < def.min || effect.to > def.max)) {
      out.push(err("SET_OUT_OF_RANGE", `${effect.var} değişkenine ${def.min}-${def.max} dışında değer atanıyor: ${effect.to}`, site));
    }
    if (effect.type === "add" && effect.by === 0) {
      out.push(warn("EFFECT_NOOP", `${effect.var} değişkenine 0 ekleniyor; etkisi yok.`, site));
    }
  }

  for (const { cond, site } of sites.conditions) {
    for (const leaf of leafConditions(cond)) {
      if (leaf.type !== "var") continue;
      const def = vars.get(leaf.var);
      if (!def) continue;
      const fixed = constantOutcome(leaf, def.min, def.max);
      if (fixed !== null) {
        out.push(warn("CONDITION_CONSTANT", `${leaf.var} ${def.min}-${def.max} aralığında olduğu için bu koşul her zaman ${fixed ? "doğru" : "yanlış"}.`, site));
      }
    }
  }
  return out;
}

function constantOutcome(
  cond: Extract<Condition, { type: "var" }>,
  min: number,
  max: number,
): boolean | null {
  const v = cond.value;
  switch (cond.op) {
    case "gte":
      return v <= min ? true : v > max ? false : null;
    case "gt":
      return v < min ? true : v >= max ? false : null;
    case "lte":
      return v >= max ? true : v < min ? false : null;
    case "lt":
      return v > max ? true : v <= min ? false : null;
    case "eq":
      return v < min || v > max ? false : null;
    case "neq":
      return v < min || v > max ? true : null;
  }
}

function checkContent(game: Game, opts: KK3Options): Finding[] {
  const out: Finding[] = [];

  for (const node of game.nodes) {
    const base = `nodes[${node.id}]`;
    if (!opts.skeleton && node.beats.length === 0) {
      out.push(err("EMPTY_BEATS", "Düğümde anlatım ya da replik yok.", { node: node.id, path: `${base}.beats` }));
    }
    if (node.type !== "scene") continue;

    const interaction = node.interaction;
    const ib = `${base}.interaction`;

    if (interaction.type === "choice") {
      const listed = interaction.options.filter((o) => !o.hidden);
      if (listed.length < 2) out.push(err("CHOICE_TOO_FEW", "Oyuncuya en az iki seçenek gösterilmeli.", { node: node.id, path: `${ib}.options` }));
      if (listed.length > 4) out.push(err("CHOICE_TOO_MANY", "Oyuncuya en çok dört seçenek gösterilir.", { node: node.id, path: `${ib}.options` }));

      const dramatic = node.tension >= DRAMATIC_TENSION;
      if (!dramatic && interaction.timer) {
        out.push(warn("DRAMATIC_ONLY", `Süreli seçim yalnızca gerilimi ${DRAMATIC_TENSION} ve üstü sahnelerde kullanılır (bu sahne ${node.tension}).`, { node: node.id, path: `${ib}.timer` }));
      }
      if (!dramatic && listed.length > 2) {
        out.push(warn("DRAMATIC_ONLY", `İkiden çok seçenek yalnızca gerilimi ${DRAMATIC_TENSION} ve üstü sahnelerde kullanılır (bu sahne ${node.tension}).`, { node: node.id, path: `${ib}.options` }));
      }

      for (const option of interaction.options) {
        const path = `${ib}.options[${option.id}]`;
        if (option.text.length > OPTION_TEXT_MAX) {
          out.push(warn("OPTION_TEXT_LONG", `Seçenek metni ${option.text.length} karakter; en çok ${OPTION_TEXT_MAX} olmalı.`, { node: node.id, path: `${path}.text` }));
        }
        if (option.lockedHint && !option.requires) {
          out.push(warn("HINT_WITHOUT_LOCK", "Kilit ipucu var ama seçeneğin koşulu yok.", { node: node.id, path: `${path}.lockedHint` }));
        }
      }
      out.push(...checkExits(interaction.options, node.id, `${ib}.options`, "Seçenek"));
    } else if (interaction.type === "freeText") {
      out.push(...checkExits(interaction.intents, node.id, `${ib}.intents`, "Niyet"));
    }
  }
  return out;
}

/**
 * An ending entered from two different exits must say which one the player
 * took. Otherwise a failed final choice (an `else` branch) drops the player into
 * an ending whose text contradicts what they just did. What can tell the exits
 * apart: a flag only some of them raise, or a source scene only some of them
 * leave from. In a skeleton only the first half is checked: is there anything
 * for the writers to condition on at all?
 */
function checkEndingEntries(game: Game, skeleton: boolean): Finding[] {
  const out: Finding[] = [];
  const entries = new Map<string, { node: string; exit: string; flags: Set<string> }[]>();
  for (const node of game.nodes) {
    if (node.type !== "scene") continue;
    const i = node.interaction;
    const exits: { id: string; effects?: readonly Effect[]; next: Goto }[] =
      i.type === "choice" ? i.options : i.type === "freeText" ? i.intents : i.type === "explore" ? [{ id: "exit", next: i.exit.next }] : [{ id: "continue", next: i.next }];
    for (const exit of exits) {
      const flags = new Set((exit.effects ?? []).flatMap((e) => (e.type === "flag" && (e.value ?? true) ? [e.flag] : [])));
      for (const target of new Set(gotoTargets(exit.next))) {
        entries.set(target, [...(entries.get(target) ?? []), { node: node.id, exit: exit.id, flags }]);
      }
    }
  }
  for (const node of game.nodes) {
    if (node.type !== "ending" || node.ending !== "main") continue;
    const from = entries.get(node.id) ?? [];
    if (from.length < 2) continue;
    const some = <T>(values: T[][]) => {
      const all = values.flat();
      return new Set(all.filter((v) => !values.every((list) => list.includes(v))));
    };
    const flags = some(from.map((e) => [...e.flags]));
    const sources = some(from.map((e) => [e.node]));
    const path = `nodes[${node.id}].beats`;
    const exits = from.map((e) => `${e.node}/${e.exit}`).join(", ");
    if (flags.size === 0 && sources.size === 0) {
      out.push(warn("ENDING_UNDISTINGUISHED", `Bu sona ${from.length} ayrı seçimden giriliyor (${exits}) ama onları ayıracak bir bayrak yok; son metni oyuncunun hangisini seçtiğini bilemez. Bu seçeneklere birer bayrak ekle ya da koşulu tutmayan dalı seçimi tanıyan başka bir sona gönder.`, { node: node.id, path }));
      continue;
    }
    if (skeleton) continue;
    const told = node.beats.some((b) =>
      b.when ? leafConditions(b.when).some((l) => (l.type === "flag" && flags.has(l.flag)) || (l.type === "visited" && sources.has(l.node))) : false,
    );
    if (!told) {
      const hint = [...[...flags].map((f) => `bayrak ${f}`), ...[...sources].map((n) => `visited ${n}`)].join(", ");
      out.push(warn("ENDING_UNDISTINGUISHED", `Bu sona ${from.length} ayrı seçimden giriliyor (${exits}) ama metninde onları ayıran koşullu cümle yok; oyuncu hangi seçimi yaptıysa son onu tanımalı. Şunlara bakan \`when\` koşullu parçalar ekle: ${hint}.`, { node: node.id, path }));
    }
  }
  return out;
}

/** İkilem kuralı, as far as code can see it: every pick changes something, and no two picks are the same pick. */
function checkExits(
  exits: readonly { id: string; effects: readonly Effect[]; next: Goto }[],
  node: string,
  path: string,
  what: string,
): Finding[] {
  const out: Finding[] = [];
  const signatures = new Map<string, string>();
  for (const exit of exits) {
    if (exit.effects.length === 0) {
      out.push(err("OPTION_NO_EFFECT", `${what} hiçbir değişkene ya da bayrağa dokunmuyor: ${exit.id}`, { node, path: `${path}[${exit.id}].effects` }));
    }
    const signature = JSON.stringify([exit.effects.map((e) => JSON.stringify(e)).sort(), exit.next]);
    const twin = signatures.get(signature);
    if (twin) {
      out.push(err("FAKE_BRANCH", `Sahte dallanma: ${twin} ile ${exit.id} aynı etkiyi yapıp aynı yere gidiyor.`, { node, path: `${path}[${exit.id}]` }));
    } else {
      signatures.set(signature, exit.id);
    }
  }
  return out;
}
