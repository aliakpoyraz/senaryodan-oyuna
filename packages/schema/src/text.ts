/**
 * Placeholders in player-visible text. Zod-free so the engine can use it in the
 * browser.
 *
 *  - `{ad}`: the value of a personal slot, in bare form (no Turkish suffix yet).
 *  - `{soz.n04|yedek metin}`: what the player typed in free-text node `n04`,
 *    in quotes; the fallback when nothing was kept for that node.
 *
 * Anything else between braces is malformed; KK 3 rejects it.
 */

export const ECHO_PREFIX = "soz.";

export type Placeholder =
  | { kind: "slot"; raw: string; id: string; suffix?: string }
  | { kind: "echo"; raw: string; node: string; fallback?: string }
  | { kind: "bad"; raw: string };

const BRACES = /\{([^{}]*)\}/g;
const ECHO = /^soz\.([a-z][a-z0-9_]*)(?:\|([\s\S]*))?$/;
const SLOT = /^([a-z][a-z0-9_]*)(?:\|([\s\S]*))?$/;

function parse(raw: string, inner: string): Placeholder {
  const echo = ECHO.exec(inner);
  if (echo) return { kind: "echo", raw, node: echo[1]!, fallback: echo[2] };
  const slot = SLOT.exec(inner);
  if (slot) return { kind: "slot", raw, id: slot[1]!, suffix: slot[2] };
  return { kind: "bad", raw };
}

export function scanPlaceholders(text: string): Placeholder[] {
  return [...text.matchAll(BRACES)].map((m) => parse(m[0], m[1]!));
}

export function hasPlaceholder(text: string): boolean {
  return scanPlaceholders(text).length > 0;
}

/**
 * Replaces every placeholder in one pass, so text that comes in from the
 * player is never parsed again. Unknown slots stay as written (KK 3 catches them).
 */
export function replacePlaceholders(text: string, value: (p: Placeholder) => string): string {
  if (!text.includes("{")) return text;
  return text.replace(BRACES, (raw, inner: string) => value(parse(raw, inner)));
}
