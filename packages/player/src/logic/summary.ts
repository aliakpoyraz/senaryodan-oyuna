/**
 * Body of POST /api/ozet, its answer, and the local text and profile used when
 * the summarizer is unavailable.
 */

export interface SummaryStep {
  node: string;
  title: string;
  /** Text of the pick that left this node; null for the ending itself. */
  choice: string | null;
}

export interface SummaryRequest {
  title: string;
  path: SummaryStep[];
  ending: { id: string; title: string };
  variables: { id: string; label: string; value: number; min: number; max: number }[];
  /** The player's own free-text answers that the interpreter accepted. */
  said?: { node: string; title: string; text: string }[];
  /** Start-screen values (name and the like). */
  personal?: { id: string; label: string; value: string }[];
}

/** "Merhametli ama tedbirsiz" and three short lines about how the player played. */
export interface Profile {
  baslik: string;
  cizgiler: [string, string, string];
}

export interface Summary {
  text: string;
  profil: Profile;
}

function quote(text: string): string {
  const trimmed = text.trim().replace(/[.!?…]+$/u, "");
  return `“${trimmed}”`;
}

function level(v: SummaryRequest["variables"][number]): string {
  const span = v.max - v.min || 1;
  const t = (v.value - v.min) / span;
  if (t >= 0.8) return "doruktaydı";
  if (t >= 0.55) return "yüksek kaldı";
  if (t >= 0.3) return "ortalarda kaldı";
  return "dibe vurdu";
}

export function fallbackSummary(req: SummaryRequest): string {
  const choices = req.path.filter((s) => s.choice);
  const parts: string[] = [];
  const scenes = req.path.length;
  parts.push(`${req.title}: ${scenes} durak, ${choices.length} karar.`);
  if (choices.length > 0) {
    const first = choices[0]!;
    parts.push(`Her şey “${first.title}” anında ${quote(first.choice!)} demenle başladı.`);
  }
  if (choices.length > 2) {
    const turning = choices[Math.floor(choices.length / 2)]!;
    parts.push(`“${turning.title}” sahnesinde ${quote(turning.choice!)} yolunu seçtin.`);
  }
  if (choices.length > 1) {
    const last = choices[choices.length - 1]!;
    parts.push(`Son kararın ${quote(last.choice!)} oldu.`);
  }
  const vars = req.variables.slice(0, 3).map((v) => `${v.label} ${level(v)}`);
  if (vars.length > 0) parts.push(`${vars.join(", ")}.`);
  parts.push(`Hikâye “${req.ending.title}” sonuyla kapandı.`);
  return parts.join(" ");
}

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

/** Validates the summarizer's answer; a missing or malformed profile comes back as undefined. */
export function readSummary(body: unknown): { text?: string; profil?: Profile } {
  if (typeof body !== "object" || body === null) return {};
  const b = body as { text?: unknown; profil?: unknown };
  const text = typeof b.text === "string" && b.text.trim() ? b.text.trim() : undefined;
  const p = b.profil as { baslik?: unknown; cizgiler?: unknown } | undefined;
  const lines = Array.isArray(p?.cizgiler) ? p.cizgiler.filter((l): l is string => typeof l === "string" && l.trim() !== "") : [];
  const profil =
    p && typeof p.baslik === "string" && p.baslik.trim() && lines.length >= 3
      ? { baslik: clip(p.baslik.trim(), 60), cizgiler: lines.slice(0, 3).map((l) => clip(l.trim(), 110)) as Profile["cizgiler"] }
      : undefined;
  return { text, profil };
}

const lower = (s: string) => s.toLocaleLowerCase("tr");
const upperFirst = (s: string) => s.charAt(0).toLocaleUpperCase("tr") + s.slice(1);

/**
 * Template profile, chosen in code from the final variable values: the
 * strongest and the weakest value set the title, the lines say how each ended
 * and quote the player once if they said something that was kept.
 */
export function fallbackProfile(req: SummaryRequest): Profile {
  const scored = req.variables
    .map((v) => ({ ...v, t: (v.value - v.min) / (v.max - v.min || 1) }))
    .sort((a, b) => b.t - a.t);
  const top = scored[0];
  const bottom = scored.length > 1 ? scored[scored.length - 1] : undefined;

  let baslik: string;
  if (!top) baslik = "Kendi yolunu çizen";
  else if (bottom && top.t >= 0.6 && bottom.t <= 0.4) baslik = `${upperFirst(top.label)} önde, ${lower(bottom.label)} geride`;
  else if (scored.every((v) => v.t >= 0.6)) baslik = "Sonuna kadar giden";
  else if (scored.every((v) => v.t <= 0.4)) baslik = "Geri durmayı seçen";
  else baslik = "Dengesini koruyan";

  const lines: string[] = [];
  if (top) lines.push(`${upperFirst(top.label)} ${level(top)}.`);
  if (bottom) lines.push(`${upperFirst(bottom.label)} ${level(bottom)}.`);
  const said = req.said?.[0];
  if (said) lines.push(clip(`Kendi sözünle konuştun: “${said.text}”`, 90));
  const decisions = req.path.filter((s) => s.choice).length;
  if (lines.length < 3) lines.push(`${decisions} karar verdin, ${req.path.length} duraktan geçtin.`);
  if (lines.length < 3) lines.push(`Hikâyeyi “${req.ending.title}” sonuyla kapattın.`);
  if (lines.length < 3) lines.push("Başka bir yol hep açıktı.");
  return { baslik, cizgiler: lines.slice(0, 3) as Profile["cizgiler"] };
}
