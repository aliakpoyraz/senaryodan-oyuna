import type { Shot } from "@oyun/schema";

const fold = (s: string) =>
  s
    .toLocaleLowerCase("tr")
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ş/g, "s")
    .replace(/ü/g, "u");

const words = (s: string) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3));

/**
 * The shot for a spot the player examined when its beats switch to none: the shot whose id (or,
 * weaker, prompt) shares the most words with the spot's id and label, else the next shot after
 * the one on screen that has not been shown yet. Every pick then changes the picture instead of
 * the scene looking stuck. Undefined when the node has fewer than two shots.
 */
export function spotShot(shots: readonly Pick<Shot, "id" | "prompt">[], current: string | undefined, used: ReadonlySet<string>, id: string, label: string): string | undefined {
  if (shots.length < 2) return undefined;
  const want = new Set([...words(id), ...words(label)]);
  let best: string | undefined;
  let bestScore = 0;
  for (const s of shots) {
    const own = words(s.id);
    const prompt = words(s.prompt ?? "");
    let score = 0;
    for (const w of want) score += own.has(w) ? 2 : prompt.has(w) ? 1 : 0;
    if (score > bestScore) {
      best = s.id;
      bestScore = score;
    }
  }
  if (best) return best;
  const start = Math.max(0, shots.findIndex((s) => s.id === current));
  for (let k = 1; k < shots.length; k++) {
    const s = shots[(start + k) % shots.length]!;
    if (!used.has(s.id)) return s.id;
  }
  return shots[(start + 1) % shots.length]!.id;
}
