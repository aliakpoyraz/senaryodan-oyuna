import { fold } from "./hash";

/**
 * Free text is matched in the browser, with no agent at play time: each intent carries sample
 * answers written at build time, and the node lists answers that fit nothing (`rejects`).
 * Turkish is agglutinative, so words are compared by stems (shared prefixes), with a guard for
 * negation suffixes ("ver" vs "verme").
 */

export interface IntentLike {
  id: string;
  description: string;
  examples?: readonly string[];
  /** Word stems that point to this intent on their own ("tebrik", "gurur", "aferin"). */
  keywords?: readonly string[];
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

// "-mek/-mak" (infinitive), "-meli/-malı" (necessity) and "-mesi" (verbal noun) are not negations.
const NEGATION = /^(m[ae](?!k|li|si)|m[iu]yor|m[ae]y[ae]c[ae]|m[ae]d[iu]|m[ae]z|m[ae]m)/;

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

/**
 * Keyword evidence, 0..0.9: one stem in a short answer is already a fair sign, more stems make
 * it stronger. A negated twin ("gitme" for "git") counts against the intent.
 */
export function keywordScore(text: string, keywords: readonly string[]): number {
  const words = tokens(text);
  const stems = keywords.flatMap((k) => tokens(k));
  if (words.length === 0 || stems.length === 0) return 0;
  let hits = 0;
  for (const w of words) {
    let best = 0;
    let worst = 0;
    for (const k of stems) {
      const s = wordScore(w, k);
      if (s > best) best = s;
      if (s < worst) worst = s;
    }
    if (worst < 0 && best < 1) return 0;
    if (best >= 0.75) hits++;
  }
  if (hits === 0) return 0;
  return Math.min(0.9, 0.45 + 0.15 * hits + 0.15 * (hits / words.length));
}

export function scoreIntents(text: string, intents: readonly IntentLike[]): { id: string; score: number }[] {
  return intents
    .map((intent) => {
      let score = similarity(text, intent.description) * 0.85;
      for (const example of intent.examples ?? []) score = Math.max(score, similarity(text, example));
      if (intent.keywords?.length) score = Math.max(score, keywordScore(text, intent.keywords));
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

/** Above this score a matched answer is close enough to be quoted back to the player later. */
export const ACCEPT_THRESHOLD = 0.55;

export interface LocalInterpretation {
  /** Null sends the player to the node's fallback. */
  intent: string | null;
  /** True only when the text may be quoted back (`{soz.<node>|…}`, the summary, the share card). */
  accepted: boolean;
  score: number;
}

/**
 * Interpretation without an agent. A text that looks more like one of the node's rejects than
 * like its best intent goes to the fallback; a match is accepted for quoting only when it is
 * clearly close and the text itself is fit to be shown again.
 */
export function interpretLocal(text: string, intents: readonly IntentLike[], rejects: readonly string[] = []): LocalInterpretation {
  const match = matchIntent(text, intents);
  if (!match.intent) return { intent: null, accepted: false, score: match.score };
  let reject = 0;
  for (const r of rejects) reject = Math.max(reject, similarity(text, r));
  if (reject >= match.score) return { intent: null, accepted: false, score: match.score };
  return { intent: match.intent, accepted: match.score >= ACCEPT_THRESHOLD && quotable(text), score: match.score };
}

/** Stems that must never be quoted back, folded to ASCII like `tokens`. */
const RUDE = ["amk", "aq", "sikt", "sikey", "sikim", "orospu", "yarra", "amina", "aminako", "pezeven", "kahpe", "serefsiz", "gavat", "pust", "ibne", "fuck", "shit"];

/** A text short and plain enough to show the player again in quotes. */
export function quotable(text: string): boolean {
  const t = text.trim();
  if (t.length < 3 || t.length > 140) return false;
  if (/https?:|www\.|[<>{}`]/i.test(t)) return false;
  const words = tokens(t);
  if (words.length === 0) return false;
  return !words.some((w) => RUDE.some((r) => w === r || (r.length >= 4 && w.startsWith(r))));
}
