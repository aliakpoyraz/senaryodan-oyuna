import { EXIT_ID } from "@oyun/engine";
import type { Game } from "@oyun/schema";
import { collectSites, gotoTargets, leafConditions } from "@oyun/schema";
import { err, warn } from "./findings";
import type { Finding } from "./findings";

/**
 * Referential integrity: every id is unique and everything referred to exists.
 * Both gates need this; KK 2 cannot search a graph with dangling references.
 */
export function checkIntegrity(game: Game): Finding[] {
  const out: Finding[] = [];

  const unique = (ids: string[], what: string, path: string, node?: string) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) out.push(err("DUPLICATE_ID", `${what} kimliği yineleniyor: ${id}`, { path, node }));
      seen.add(id);
    }
  };
  unique(game.nodes.map((n) => n.id), "Düğüm", "nodes");
  unique(game.world.characters.map((c) => c.id), "Karakter", "world.characters");
  unique(game.world.locations.map((l) => l.id), "Mekân", "world.locations");
  unique(game.state.variables.map((v) => v.id), "Değişken", "state.variables");
  unique(game.state.flags.map((f) => f.id), "Bayrak", "state.flags");
  unique((game.epilogues ?? []).map((e) => e.id), "Epilog", "epilogues");
  unique((game.codex ?? []).map((e) => e.id), "Kodeks", "codex");

  const nodes = new Map(game.nodes.map((n) => [n.id, n]));
  const characters = new Set(game.world.characters.map((c) => c.id));
  const locations = new Set(game.world.locations.map((l) => l.id));
  const vars = new Set(game.state.variables.map((v) => v.id));
  const flags = new Set(game.state.flags.map((f) => f.id));

  for (const v of game.state.variables) {
    const path = `state.variables[${v.id}]`;
    if (v.min >= v.max) out.push(err("VAR_RANGE", `${v.id}: min, max'tan küçük olmalı.`, { path }));
    else if (v.initial < v.min || v.initial > v.max) {
      out.push(err("VAR_INITIAL", `${v.id}: başlangıç değeri ${v.min}-${v.max} aralığının dışında.`, { path }));
    }
  }

  const startNode = nodes.get(game.start);
  if (!startNode) out.push(err("START_MISSING", `Başlangıç düğümü yok: ${game.start}`, { path: "start" }));
  else if (startNode.type !== "scene") {
    out.push(err("START_NOT_SCENE", "Oyun bir son düğümüyle başlayamaz.", { path: "start", node: game.start }));
  }

  const sites = collectSites(game);

  for (const { goto, site } of sites.gotos) {
    for (const target of gotoTargets(goto)) {
      if (!nodes.has(target)) out.push(err("TARGET_MISSING", `Hedef düğüm yok: ${target}`, site));
    }
  }
  for (const { cond, site } of sites.conditions) {
    for (const leaf of leafConditions(cond)) {
      if (leaf.type === "var" && !vars.has(leaf.var)) {
        out.push(err("VAR_MISSING", `Koşul tanımsız değişkene bakıyor: ${leaf.var}`, site));
      } else if (leaf.type === "flag" && !flags.has(leaf.flag)) {
        out.push(err("FLAG_MISSING", `Koşul tanımsız bayrağa bakıyor: ${leaf.flag}`, site));
      } else if (leaf.type === "visited" && !nodes.has(leaf.node)) {
        out.push(err("TARGET_MISSING", `Koşul olmayan bir düğüme bakıyor: ${leaf.node}`, site));
      }
    }
  }
  for (const { effect, site } of sites.effects) {
    if (effect.type === "flag") {
      if (!flags.has(effect.flag)) out.push(err("FLAG_MISSING", `Etki tanımsız bayrağı değiştiriyor: ${effect.flag}`, site));
    } else if (!vars.has(effect.var)) {
      out.push(err("VAR_MISSING", `Etki tanımsız değişkeni değiştiriyor: ${effect.var}`, site));
    }
  }
  for (const { beat, site } of sites.beats) {
    if (beat.type === "line" && !characters.has(beat.speaker)) {
      out.push(err("SPEAKER_MISSING", `Konuşan karakter tanımlı değil: ${beat.speaker}`, site));
    }
    if (beat.shot) {
      const shots = (site.node ? nodes.get(site.node)?.visual?.shots : undefined) ?? [];
      if (!shots.some((s) => s.id === beat.shot)) {
        out.push(err("SHOT_MISSING", `Düğümün çekim listesinde böyle bir plan yok: ${beat.shot}`, site));
      }
    }
    if (beat.voice && game.assets && !(beat.voice in game.assets)) {
      out.push(warn("ASSET_MISSING", `Ses varlığı listede yok: ${beat.voice}`, site));
    }
  }

  for (const node of game.nodes) {
    const base = `nodes[${node.id}]`;
    if (node.location !== undefined && !locations.has(node.location)) {
      out.push(err("LOCATION_MISSING", `Mekân tanımlı değil: ${node.location}`, { node: node.id, path: `${base}.location` }));
    }
    unique((node.visual?.shots ?? []).map((s) => s.id), "Plan", `${base}.visual.shots`, node.id);

    if (node.type === "ending") {
      const path = `${base}.returnTo`;
      if (node.ending === "mid") {
        const target = node.returnTo ? nodes.get(node.returnTo) : undefined;
        if (!node.returnTo) out.push(err("RETURN_MISSING", "Ara sonun dönülecek kontrol noktası (returnTo) yok.", { node: node.id, path }));
        else if (!target) out.push(err("TARGET_MISSING", `Kontrol noktası düğümü yok: ${node.returnTo}`, { node: node.id, path }));
        else if (target.type !== "scene") out.push(err("RETURN_NOT_SCENE", "Kontrol noktası bir sahne olmalı.", { node: node.id, path }));
      } else if (node.returnTo) {
        out.push(warn("RETURN_ON_MAIN", "Ana sonda returnTo kullanılmaz; yok sayılır.", { node: node.id, path }));
      }
      continue;
    }

    const interaction = node.interaction;
    const ib = `${base}.interaction`;
    if (interaction.type === "choice") {
      unique(interaction.options.map((o) => o.id), "Seçenek", `${ib}.options`, node.id);
      const timeout = interaction.timer?.onTimeout;
      const timeoutOption = interaction.options.find((o) => o.id === timeout);
      if (timeout && !timeoutOption) {
        out.push(err("TIMEOUT_MISSING", `Süre dolunca seçilecek seçenek yok: ${timeout}`, { node: node.id, path: `${ib}.timer.onTimeout` }));
      }
      if (timeoutOption?.requires) {
        out.push(err("TIMEOUT_LOCKED", "Süre dolunca seçilen seçenek kilitli olamaz.", { node: node.id, path: `${ib}.options[${timeoutOption.id}].requires` }));
      }
      for (const option of interaction.options) {
        if (option.hidden && option.id !== timeout) {
          out.push(err("HIDDEN_UNUSED", "Gizli seçenek yalnızca süre dolunca seçilen seçenek olabilir.", { node: node.id, path: `${ib}.options[${option.id}]` }));
        }
      }
    } else if (interaction.type === "freeText") {
      unique(interaction.intents.map((i) => i.id), "Niyet", `${ib}.intents`, node.id);
      if (!interaction.intents.some((i) => i.id === interaction.fallback)) {
        out.push(err("FALLBACK_MISSING", `Yedek niyet yok: ${interaction.fallback}`, { node: node.id, path: `${ib}.fallback` }));
      }
    } else if (interaction.type === "explore") {
      unique(interaction.spots.map((s) => s.id), "Keşif noktası", `${ib}.spots`, node.id);
      if (interaction.spots.some((s) => s.id === EXIT_ID)) {
        out.push(err("RESERVED_ID", `"${EXIT_ID}" kimliği çıkış için ayrılmıştır.`, { node: node.id, path: `${ib}.spots` }));
      }
      // With a visual plan, a spot with no shot of its own leaves the same picture on screen
      // for every spot: the scene looks stuck.
      if ((node.visual?.shots?.length ?? 0) >= 2) {
        for (const spot of interaction.spots) {
          if (!spot.beats.some((b) => b.shot)) {
            out.push(warn("SPOT_NO_SHOT", `Keşif noktası "${spot.id}" hiçbir plana geçmiyor; her seçimde aynı görüntü kalır. İlk beat'ine o noktayı gösteren bir shot ver.`, { node: node.id, path: `${ib}.spots[${spot.id}]` }));
          }
        }
      }
    }
  }

  for (const epilogue of game.epilogues ?? []) {
    if (epilogue.character && !characters.has(epilogue.character)) {
      out.push(err("SPEAKER_MISSING", `Epilog kartının karakteri tanımlı değil: ${epilogue.character}`, { path: `epilogues[${epilogue.id}].character` }));
    }
  }
  return out;
}
