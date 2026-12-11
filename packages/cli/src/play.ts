import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { buildIndex, Session } from "@oyun/engine";
import type { View } from "@oyun/engine";
import { runKK3 } from "@oyun/gates";
import type { Beat, Game } from "@oyun/schema";

// Plain terminal player, for reading a game.json the way a player meets it.
// Usage: npm run play -- <game.json>
// Any time: "g" rewinds one step, "k" lists the codex, "d" shows hidden state, "q" quits.

const file = process.argv[2];
if (!file) {
  console.error("Kullanım: npm run play -- <game.json>");
  process.exit(2);
}
const checked = runKK3(JSON.parse(readFileSync(file, "utf8")));
if (!checked.game) {
  console.error("game.json şemaya uymuyor; önce `npm run check` çalıştır.");
  process.exit(1);
}

const game: Game = checked.game;
const names = new Map(game.world.characters.map((c) => [c.id, c.name]));
const locations = new Map(game.world.locations.map((l) => [l.id, l.name]));

// Read lines through an iterator so piped input (tests, scripts) works too.
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const ask = async (prompt: string): Promise<string | null> => {
  process.stdout.write(prompt);
  const next = await lines.next();
  return next.done ? null : next.value.trim();
};

const printBeats = (beats: readonly Beat[]) => {
  for (const beat of beats) {
    console.log(beat.type === "line" ? `\n  ${names.get(beat.speaker) ?? beat.speaker}: “${beat.text}”` : `\n  ${beat.text}`);
  }
};

console.log(`\n${game.meta.title.toUpperCase()}\n${game.meta.tagline}`);

// Start-screen slots; an empty answer keeps the default.
const slotValues: Record<string, string> = {};
for (const slot of game.personal?.slots ?? []) {
  const answer = await ask(`\n${slot.prompt} (boş: ${slot.default}) > `);
  if (answer) slotValues[slot.id] = answer;
}
const session = new Session(buildIndex(game), slotValues);

let shown: string | null = null;
let matched = false;
for (;;) {
  const current = session.view();
  const node = current.node;

  if (shown !== node.id) {
    const place = node.location ? locations.get(node.location) : undefined;
    const time = node.type === "scene" ? node.time : undefined;
    console.log(`\n— ${[node.title, place, time].filter(Boolean).join(" · ")} —`);
    printBeats(current.beats);
    shown = node.id;
  }

  if (current.ending?.kind === "main") {
    console.log(`\nSON: ${node.title}`);
    for (const card of session.epilogues()) console.log(`\n  [${card.title}] ${card.text}`);
    console.log(`\n${describeState()}`);
    break;
  }
  if (current.ending?.kind === "mid") {
    console.log(`\nARA SON: ${node.title}`);
    if ((await ask("\nKontrol noktasına dönmek için Enter (q: çık) > ")) === "q") break;
    if (!session.returnToCheckpoint()) break;
    shown = null;
    continue;
  }

  const listed = current.choices.filter((c) => !c.hidden);
  if (current.prompt) console.log(`\n${current.prompt}`);
  if (current.mode === "freeText") {
    console.log("(Yorumcu ajan henüz bağlı değil; yazdığın metin örnek cümlelerle eşleştirilir.)");
  } else {
    listed.forEach((choice, i) => {
      const lock = choice.locked ? ` [kilitli${choice.lockedHint ? `: ${choice.lockedHint}` : ""}]` : "";
      console.log(`  ${i + 1}) ${choice.text}${lock}`);
    });
  }
  if (current.timer) console.log(`(Süreli seçim: ${current.timer.seconds} sn. Boş Enter, sürenin dolması demek.)`);

  const answer = await ask("\n> ");
  if (answer === null || answer === "q") break;
  if (answer === "g") {
    session.rewind();
    shown = null;
    continue;
  }
  if (answer === "k") {
    for (const entry of session.codex()) console.log(`  [${entry.title}] ${entry.text}`);
    continue;
  }
  if (answer === "d") {
    console.log(describeState());
    continue;
  }

  const choiceId = pick(current, listed, answer);
  if (!choiceId) {
    console.log("Geçersiz seçim.");
    continue;
  }
  // The terminal has no interpreter; a text that matched an intent stands in for an accepted one.
  const said = current.mode === "freeText" && answer && matched ? answer : undefined;
  const step = session.choose(choiceId, said);
  printBeats(step.outcome);
  if (step.remember) console.log(`\n  » ${step.remember}`);
}
process.exit(0);

function pick(current: View, listed: View["choices"], answer: string): string | undefined {
  matched = false;
  if (current.mode === "freeText") return answer ? matchIntent(answer) : current.freeText?.fallback;
  if (answer === "") return current.timer?.onTimeout ?? (listed.length === 1 ? listed[0]!.id : undefined);
  const choice = listed[Number(answer) - 1];
  return choice && !choice.locked ? choice.id : undefined;
}

/** Stand-in for the interpreter agent: the intent whose examples share the most words with the text. */
function matchIntent(text: string): string {
  const node = session.view().node;
  if (node.type !== "scene" || node.interaction.type !== "freeText") throw new Error("freeText bekleniyordu");
  const words = (s: string) => new Set(s.toLocaleLowerCase("tr").split(/[^\p{L}]+/u).filter((w) => w.length > 2));
  const typed = words(text);
  let best = { id: node.interaction.fallback, score: 0 };
  for (const intent of node.interaction.intents) {
    const known = words((intent.examples ?? []).join(" "));
    const score = [...typed].filter((w) => known.has(w)).length;
    if (score > best.score) best = { id: intent.id, score };
  }
  matched = best.score > 0;
  console.log(`(eşleşen niyet: ${best.id})`);
  return best.id;
}

function describeState(): string {
  const state = session.state;
  const vars = game.state.variables.map((v) => `${v.label} ${state.vars[v.id]}/${v.max}`).join(" · ");
  const flags = game.state.flags.filter((f) => state.flags[f.id]).map((f) => f.id).join(", ");
  return `[${vars}${flags ? ` · ${flags}` : ""}]`;
}
