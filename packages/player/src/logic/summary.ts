/**
 * Body of POST /api/ozet and the local text used when the summarizer is
 * unavailable.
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
