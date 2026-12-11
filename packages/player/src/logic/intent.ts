import { fold } from "./hash";

/**
 * Local fallback for free text: used when the interpreter endpoint is missing,
 * slow or fails. Turkish is agglutinative, so words are compared by stems
 * (shared prefixes), with a guard for negation suffixes ("ver" vs "verme").
 */

export interface IntentLike {
  id: string;
  description: string;
  examples?: readonly string[];
}

const STOP = new Set([
  "ve", "veya", "ya", "bir", "bu", "su", "o", "da", "de", "ki", "mi", "mu", "ile", "icin", "ben", "sen", "biz", "siz",
  "ona", "onu", "bana", "sana", "beni", "seni", "hem", "ama", "fakat", "cok", "daha", "en", "gibi", "kadar", "simdi",
  "hadi", "bence", "belki", "sey", "seyi", "bunu", "sunu", "the", "a", "an", "to",
]);

export function tokens(text: string): string[] {
  return fold(text)
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

const NEGATION = /^(m[ae]|m[iu]yor|m[ae]y[ae]c[ae]|m[ae]d[iu]|m[ae]z|m[ae]m)/;

function trigrams(word: string): Set<string> {
  const padded = ` ${word} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  return out;
}

/** 1 for the same stem, a partial score for near spellings, negative for a negated twin. */
export function wordScore(a: string, b: string): number {
  if (a === b) return 1;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 3 && long.startsWith(short)) {
    const rest = long.slice(short.length);
    if (NEGATION.test(rest) && short.length >= 2) return -0.6;
    return 0.9;
  }
  // Shared stem of at least four letters ("gidelim" / "gidiyorum").
  let common = 0;
  while (common < short.length && short[common] === long[common]) common++;
  if (common >= 4) return 0.75;
  if (common === 3 && short.length >= 5) return 0.55;
  const ta = trigrams(a);
  const tb = trigrams(b);
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const dice = (2 * inter) / (ta.size + tb.size);
  return dice >= 0.5 ? dice * 0.7 : 0;
}

/** Similarity of the player's words to one phrase, 0..1 (can dip below 0 on negation clashes). */
export function similarity(input: string, phrase: string): number {
  const a = tokens(input);
  const b = tokens(phrase);
  if (a.length === 0 || b.length === 0) return 0;
  const fa = ` ${a.join(" ")} `;
  const fb = ` ${b.join(" ")} `;
  if (fa === fb) return 1;
  let sumA = 0;
  for (const wa of a) {
    let best = 0;
    let worst = 0;
    for (const wb of b) {
      const s = wordScore(wa, wb);
      if (s > best) best = s;
      if (s < worst) worst = s;
    }
    sumA += best > 0 ? best : worst;
  }
  let sumB = 0;
  for (const wb of b) {
    let best = 0;
    for (const wa of a) best = Math.max(best, wordScore(wa, wb));
    sumB += best;
  }
  // Recall of the phrase matters more than precision of a chatty input.
  const precision = sumA / a.length;
  const recall = sumB / b.length;
  if (precision <= 0 || recall <= 0) return Math.min(precision, recall, 0);
  return (2 * precision * recall) / (precision + recall) * 0.4 + recall * 0.6;
}

export interface IntentMatch {
  intent: string | null;
  score: number;
}

export const MATCH_THRESHOLD = 0.42;

export function scoreIntents(text: string, intents: readonly IntentLike[]): { id: string; score: number }[] {
  return intents
    .map((intent) => {
      let score = similarity(text, intent.description) * 0.85;
      for (const example of intent.examples ?? []) score = Math.max(score, similarity(text, example));
      return { id: intent.id, score };
    })
    .sort((x, y) => y.score - x.score);
}

/** Best intent for the text, or null when nothing is close enough (the node's fallback then applies). */
export function matchIntent(text: string, intents: readonly IntentLike[], threshold = MATCH_THRESHOLD): IntentMatch {
  if (tokens(text).length === 0) return { intent: null, score: 0 };
  const [best, second] = scoreIntents(text, intents);
  if (!best || best.score < threshold) return { intent: null, score: best?.score ?? 0 };
  // A dead heat means the words do not decide; leave it to the fallback.
  if (second && best.score - second.score < 0.02) return { intent: null, score: best.score };
  return { intent: best.id, score: best.score };
}
