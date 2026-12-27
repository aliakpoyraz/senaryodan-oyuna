import { existsSync, readdirSync } from "node:fs";
import { Personal, UiTheme } from "@oyun/schema";
import type { Asset, Beat, Game, GameNode } from "@oyun/schema";
import { Brief, Treatment, World } from "./book";
import { AudioGlobal, AudioNode, CastList, Direction, Extras, Ozet, ScenePatch, Structure, VisualGlobal, VisualNode, Yorum } from "./parts";
import type { Run } from "./run";

/**
 * Builds game.json from the run folder: the world, then the structure, then
 * every layer that exists. Each layer only fills fields the layers before it
 * left open, so no agent can change another agent's decisions.
 */

export interface Problem {
  node?: string;
  message: string;
}

export interface Layers {
  /** Defaults to the chosen `yapi.json`; a round file while checking that round. */
  structure?: string;
  direction?: string | null;
  scenes?: boolean;
  edits?: boolean;
  extras?: boolean;
  /** Free-text examples and rejects (yorum/<node>.json) and the summary kit (ozet.json). */
  play?: boolean;
  visuals?: boolean;
  audio?: boolean;
  /** The interface theme that passed `kitap kontrol arayuz` (arayuz/secili.json). */
  ui?: boolean;
}

export const ALL_LAYERS: Layers = { scenes: true, edits: true, extras: true, play: true, visuals: true, audio: true, ui: true };

/** The interface recipe that passed the code checks, with its downloaded font files. */
export interface Chosen {
  ui: UiTheme;
  assets: Record<string, Asset>;
}

export function readChosen(run: Run): Chosen | undefined {
  if (!run.has("arayuz/secili.json")) return undefined;
  const raw = run.read("arayuz/secili.json") as { ui?: unknown; assets?: Record<string, Asset> };
  const ui = UiTheme.safeParse(raw.ui);
  return ui.success ? { ui: ui.data, assets: raw.assets ?? {} } : undefined;
}

export function assemble(run: Run, layers: Layers = {}): { game: Game; problems: Problem[] } {
  const problems: Problem[] = [];
  const brief = Brief.parse(run.read("fikir.json"));
  const world = World.parse(run.read("dunya.json"));
  const treatment = Treatment.parse(run.read("tretman.json"));
  const structure = Structure.parse(run.read(layers.structure ?? "yapi.json"));

  const game: Game = {
    schemaVersion: 1,
    meta: {
      id: gameId(treatment.title),
      title: treatment.title,
      tagline: treatment.tagline,
      genre: brief.genre,
      tone: brief.tone,
      language: "tr",
    },
    world: {
      characters: world.characters.map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        description: c.description,
        appearance: c.appearance,
        speechStyle: c.speechStyle,
        voice: { profile: c.voice.profile, description: c.voice.description },
      })),
      locations: world.locations.map((l) => ({
        id: l.id,
        name: l.name,
        description: l.description,
        visual: l.visual,
        ambience: l.ambience,
      })),
    },
    state: {
      variables: world.variables.map((v) => ({ ...v })),
      flags: world.flags.map((f) => ({ ...f })),
    },
    start: structure.start,
    nodes: structuredClone(structure.nodes),
  };
  // Start-screen slots ({ad} and the like). Written before the structure stage;
  // writers see them in iskelet.md.
  if (run.has("kisisel.json")) {
    const personal = Personal.safeParse(run.read("kisisel.json"));
    if (personal.success) game.personal = personal.data;
    else problems.push({ message: `kisisel.json biçim hatası: ${personal.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` });
  }
  const nodes = new Map(game.nodes.map((n) => [n.id, n]));

  const direction = layers.direction === null ? undefined : layers.direction ?? (run.has("yonetim.json") ? "yonetim.json" : undefined);
  if (direction && run.has(direction)) applyDirection(Direction.parse(run.read(direction)), nodes, problems);

  if (run.has("kadro.json")) {
    const list = CastList.safeParse(run.read("kadro.json"));
    if (!list.success) problems.push({ message: "kadro.json biçim hatası" });
    else {
      for (const { id, cast } of list.data.nodes) {
        const node = nodes.get(id);
        if (node) node.cast = cast;
        else problems.push({ message: `kadro.json: "${id}" diye bir düğüm yok.` });
      }
    }
  }

  if (layers.scenes) {
    for (const node of game.nodes) {
      const edited = layers.edits && run.has(`duzelti/${node.id}.json`) ? `duzelti/${node.id}.json` : undefined;
      const file = edited ?? `sahneler/${node.id}.json`;
      if (!run.has(file)) {
        problems.push({ node: node.id, message: `${file} yok; sahne yazılmamış.` });
        continue;
      }
      const patch = ScenePatch.safeParse(run.read(file));
      if (!patch.success) {
        problems.push({ node: node.id, message: `${file} biçim hatası: ${patch.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` });
        continue;
      }
      problems.push(...applyScene(patch.data, node));
    }
  }

  if (layers.extras && run.has("ekler.json")) {
    const extras = Extras.parse(run.read("ekler.json"));
    game.epilogues = extras.epilogues;
    game.codex = extras.codex;
    game.meta.estimatedMinutes = extras.estimatedMinutes;
  }

  if (layers.play) applyPlay(run, game, problems);

  if (layers.visuals) applyVisuals(run, game, nodes, problems);
  if (layers.audio) applyAudio(run, game, nodes, problems);
  if (layers.ui) {
    const chosen = readChosen(run);
    if (chosen) {
      game.meta.ui = chosen.ui;
      if (Object.keys(chosen.assets).length) game.assets = { ...game.assets, ...chosen.assets };
    }
  }

  return { game, problems };
}

function gameId(title: string): string {
  const map: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" };
  const slug = title
    .toLocaleLowerCase("tr")
    .replace(/[çğıöşüâîû]/g, (c) => map[c] ?? c)
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(slug) ? slug : `oyun_${slug || "adsiz"}`;
}

/** The exit ids a node offers: option and intent ids, "exit" or "continue". */
export function exitIds(node: GameNode): string[] {
  if (node.type !== "scene") return [];
  const i = node.interaction;
  if (i.type === "choice") return i.options.map((o) => o.id);
  if (i.type === "freeText") return i.intents.map((o) => o.id);
  return i.type === "explore" ? ["exit"] : ["continue"];
}

function applyDirection(direction: Direction, nodes: Map<string, GameNode>, problems: Problem[]): void {
  for (const d of direction.nodes) {
    const node = nodes.get(d.id);
    if (!node) {
      problems.push({ message: `Yönetim, olmayan "${d.id}" düğümüne değer veriyor.` });
      continue;
    }
    if (node.type === "scene") {
      node.tension = d.tension;
      node.time = d.time;
    }
  }
  for (const node of nodes.values()) {
    if (node.type === "scene" && !direction.nodes.some((d) => d.id === node.id)) {
      problems.push({ node: node.id, message: `"${node.id}" sahnesine gerilim ve zaman verilmemiş.` });
    }
  }
  for (const t of direction.transitions) {
    const node = nodes.get(t.node);
    if (!node || node.type !== "scene") {
      problems.push({ message: `Geçiş, sahne olmayan "${t.node}" düğümüne yazılmış.` });
      continue;
    }
    const i = node.interaction;
    const exit =
      i.type === "choice" ? i.options.find((o) => o.id === t.choice)
      : i.type === "freeText" ? i.intents.find((o) => o.id === t.choice)
      : i.type === "explore" && t.choice === "exit" ? i.exit
      : i.type === "continue" && t.choice === "continue" ? i
      : undefined;
    if (!exit) problems.push({ node: node.id, message: `"${node.id}" düğümünde "${t.choice}" diye bir çıkış yok.` });
    else exit.transition = t.transition;
  }
}

function applyScene(patch: ScenePatch, node: GameNode): Problem[] {
  const out: Problem[] = [];
  const say = (message: string) => out.push({ node: node.id, message });
  if (patch.node !== node.id) say(`Dosya "${node.id}" için ama içinde node: "${patch.node}" yazıyor.`);
  node.title = patch.title;
  node.beats = patch.beats as Beat[];
  if (node.type !== "scene") return out;

  const i = node.interaction;
  const fill = <T extends { id: string }, P extends { id: string }>(items: T[], given: P[] | undefined, what: string, apply: (item: T, p: P) => void) => {
    const byId = new Map((given ?? []).map((p) => [p.id, p]));
    for (const item of items) {
      const p = byId.get(item.id);
      if (p) apply(item, p);
      else say(`${what} "${item.id}" için metin yok.`);
      byId.delete(item.id);
    }
    for (const id of byId.keys()) say(`İskelette olmayan ${what.toLocaleLowerCase("tr")} "${id}" yazılmış; kimlikleri değiştirme, yenisini ekleme.`);
  };

  if (i.type === "choice") {
    if (patch.prompt) i.prompt = patch.prompt;
    fill(i.options, patch.options, "Seçenek", (o, p) => {
      o.text = p.text;
      o.outcome = p.outcome as Beat[] | undefined;
      o.remember = p.remember;
      if (p.lockedHint && o.requires) o.lockedHint = p.lockedHint;
      else delete o.lockedHint;
    });
  } else if (i.type === "freeText") {
    if (patch.prompt) i.prompt = patch.prompt;
    if (patch.placeholder) i.placeholder = patch.placeholder;
    fill(i.intents, patch.intents, "Niyet", (o, p) => {
      o.description = p.description;
      o.examples = p.examples;
      o.outcome = p.outcome as Beat[] | undefined;
      o.remember = p.remember;
    });
  } else if (i.type === "explore") {
    if (patch.prompt) i.prompt = patch.prompt;
    fill(i.spots, patch.spots, "Keşif noktası", (s, p) => {
      s.label = p.label;
      s.beats = p.beats as Beat[];
    });
    if (patch.exitText) i.exit.text = patch.exitText;
  } else if (patch.continueText) {
    i.text = patch.continueText;
  }
  return out;
}

function nodeFiles(run: Run, dir: string): string[] {
  if (!existsSync(run.path(dir))) return [];
  return readdirSync(run.path(dir))
    .filter((f) => f.endsWith(".json") && f !== "genel.json" && !f.endsWith(".red.json"))
    .map((f) => `${dir}/${f}`);
}

function applyVisuals(run: Run, game: Game, nodes: Map<string, GameNode>, problems: Problem[]): void {
  const global = run.has("gorsel/genel.json") ? VisualGlobal.safeParse(run.read("gorsel/genel.json")) : undefined;
  if (global && !global.success) problems.push({ message: "gorsel/genel.json biçim hatası" });
  if (global?.success) {
    const g = global.data;
    for (const c of g.characters) {
      const character = game.world.characters.find((x) => x.id === c.id);
      if (character) {
        character.look = c.look;
        character.appearancePrompt = c.appearancePrompt;
        character.presence = c.presence;
      }
      else problems.push({ message: `Görsel planda olmayan karakter: ${c.id}` });
    }
    for (const l of g.locations) {
      const location = game.world.locations.find((x) => x.id === l.id);
      if (location) {
        location.set = l.set;
        if (l.setPrompt) location.visualPrompt = l.setPrompt;
      } else problems.push({ message: `Görsel planda olmayan mekân: ${l.id}` });
    }
    game.meta.coverPrompt = g.cover.prompt;
    if (game.world.locations.some((l) => l.id === g.cover.location)) game.meta.coverLocation = g.cover.location;
    else problems.push({ message: `Kapak mekânı tanımlı değil: ${g.cover.location}` });
  }
  const characters = new Set(game.world.characters.map((c) => c.id));
  for (const file of nodeFiles(run, "gorsel")) {
    const parsed = VisualNode.safeParse(run.read(file));
    if (!parsed.success) {
      problems.push({ node: file.slice(7, -5), message: `${file} biçim hatası` });
      continue;
    }
    const v = parsed.data;
    const node = nodes.get(v.node);
    if (!node) {
      problems.push({ message: `${file}: "${v.node}" diye bir düğüm yok.` });
      continue;
    }
    node.visual = { shots: v.shots, ...(v.offscreen?.length ? { offscreen: v.offscreen } : {}) };
    const shotIds = new Set(v.shots.map((s) => s.id));
    for (const c of v.offscreen ?? []) if (!characters.has(c)) problems.push({ node: node.id, message: `offscreen alanında tanımsız karakter: ${c}` });
    for (const shot of v.shots) {
      for (const c of shot.characters ?? []) if (!characters.has(c)) problems.push({ node: node.id, message: `"${shot.id}" planında tanımsız karakter: ${c}` });
    }
    for (const b of v.beatShots) {
      const beat = typeof b.beat === "number" ? node.beats[b.beat] : beatByKey(node, b.beat);
      if (!beat)
        problems.push({
          node: node.id,
          message: typeof b.beat === "number" ? `${b.beat}. anlatım parçası yok (düğümde ${node.beats.length} parça var).` : `"${b.beat}" diye bir sonuç ya da keşif parçası yok.`,
        });
      else if (!shotIds.has(b.shot)) problems.push({ node: node.id, message: `"${b.shot}" diye bir plan yok.` });
      else beat.shot = b.shot;
    }
    const spots = "interaction" in node && node.interaction.type === "explore" ? node.interaction.spots : [];
    for (const s of v.spotShots ?? []) {
      const spot = spots.find((x) => x.id === s.spot);
      if (!spot) problems.push({ node: node.id, message: `"${s.spot}" diye bir keşif noktası yok.` });
      else if (!shotIds.has(s.shot)) problems.push({ node: node.id, message: `"${s.shot}" diye bir plan yok.` });
      else spot.beats[0]!.shot = s.shot;
    }
  }
}

function applyAudio(run: Run, game: Game, nodes: Map<string, GameNode>, problems: Problem[]): void {
  const global = run.has("ses/genel.json") ? AudioGlobal.safeParse(run.read("ses/genel.json")) : undefined;
  if (global && !global.success) problems.push({ message: "ses/genel.json biçim hatası" });
  if (global?.success) {
    const a = global.data;
    for (const c of a.characters) {
      const character = game.world.characters.find((x) => x.id === c.id);
      if (character?.voice) {
        character.voice.tts = c.tts;
        if (c.design) character.voice.design = c.design;
      } else problems.push({ message: `Ses planında olmayan karakter: ${c.id}` });
    }
    if (a.narrator) game.meta.narratorVoice = { design: a.narrator.design };
    for (const l of a.locations) {
      const location = game.world.locations.find((x) => x.id === l.id);
      if (location) location.soundscape = l.soundscape;
      else problems.push({ message: `Ses planında olmayan mekân: ${l.id}` });
    }
  }
  for (const file of nodeFiles(run, "ses")) {
    const parsed = AudioNode.safeParse(run.read(file));
    if (!parsed.success) {
      problems.push({ node: file.slice(4, -5), message: `${file} biçim hatası` });
      continue;
    }
    const a = parsed.data;
    const node = nodes.get(a.node);
    if (!node) {
      problems.push({ message: `${file}: "${a.node}" diye bir düğüm yok.` });
      continue;
    }
    for (const s of a.sfx) {
      if (s.atBeat >= Math.max(1, node.beats.length)) problems.push({ node: node.id, message: `"${s.id}" efekti ${s.atBeat}. parçaya bağlı ama düğümde ${node.beats.length} parça var.` });
    }
    node.audio = { music: a.music, sfx: a.sfx };
    for (const t of a.tags ?? []) {
      const beat = beatByKey(node, t.beat);
      if (!beat) problems.push({ node: node.id, message: `"${t.beat}" ses etiketi olmayan bir parçaya bağlı.` });
      else beat.voiceTag = t.tag;
    }
  }
}

/** "b3" → the node's 4th beat; "<option>/o0" → that option's (or intent's) first outcome beat; "<spot>/s1" → the spot's 2nd beat. */
function beatByKey(node: GameNode, key: string): Beat | undefined {
  const own = /^b(\d+)$/.exec(key);
  if (own) return node.beats[Number(own[1])];
  const m = /^([a-z][a-z0-9_]*)\/([os])(\d+)$/.exec(key);
  if (!m || node.type !== "scene") return undefined;
  const [, id, kind, index] = m;
  const i = node.interaction;
  if (kind === "o") {
    const exits = i.type === "choice" ? i.options : i.type === "freeText" ? i.intents : [];
    return exits.find((e) => e.id === id)?.outcome?.[Number(index)];
  }
  return i.type === "explore" ? i.spots.find((s) => s.id === id)?.beats[Number(index)] : undefined;
}

/**
 * Free text and the summary work offline: each free-text node gets its intents' examples and
 * its rejects from yorum/<node>.json, and the game gets its summary kit from ozet.json. A
 * missing file leaves the node on the scene writer's own examples and the plain templates.
 */
function applyPlay(run: Run, game: Game, problems: Problem[]): void {
  for (const node of game.nodes) {
    if (node.type !== "scene" || node.interaction.type !== "freeText") continue;
    const file = `yorum/${node.id}.json`;
    if (!run.has(file)) continue;
    const parsed = Yorum.safeParse(run.read(file));
    if (!parsed.success) {
      problems.push({ node: node.id, message: `${file} biçim hatası: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` });
      continue;
    }
    const inter = node.interaction;
    for (const written of parsed.data.intents) {
      const intent = inter.intents.find((i) => i.id === written.id);
      if (!intent) {
        problems.push({ node: node.id, message: `${file}: "${written.id}" bu düğümün niyetlerinden biri değil (${inter.intents.map((i) => i.id).join(", ")}).` });
        continue;
      }
      intent.examples = unique([...(intent.examples ?? []), ...written.examples]);
      intent.keywords = unique(written.keywords);
    }
    inter.rejects = unique(parsed.data.rejects);
  }
  if (run.has("ozet.json")) {
    const parsed = Ozet.safeParse(run.read("ozet.json"));
    if (parsed.success) game.summary = parsed.data;
    else problems.push({ message: `ozet.json biçim hatası: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` });
  }
}

function unique(texts: readonly string[]): string[] {
  const seen = new Set<string>();
  return texts.map((t) => t.trim()).filter((t) => {
    const key = t.toLocaleLowerCase("tr");
    if (!t || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
