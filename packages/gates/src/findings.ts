export type Severity = "error" | "warn";

/**
 * One problem a gate found. `code` is stable and machine-readable; `message`
 * is the Turkish reason sent back to the responsible agent and shown on the
 * panel. `node` tells the orchestrator whose work to return.
 */
export interface Finding {
  code: string;
  severity: Severity;
  message: string;
  node?: string;
  path?: string;
  /** Choices (`node:choice`) that reproduce the problem from the start. */
  example?: string[];
}

export interface GateReport<Stats = Record<string, unknown>> {
  gate: "KK2" | "KK3";
  passed: boolean;
  findings: Finding[];
  stats?: Stats;
}

type Extra = Pick<Finding, "node" | "path" | "example">;

export const err = (code: string, message: string, extra: Extra = {}): Finding => ({
  code,
  severity: "error",
  message,
  ...extra,
});

export const warn = (code: string, message: string, extra: Extra = {}): Finding => ({
  code,
  severity: "warn",
  message,
  ...extra,
});

export function report<Stats = Record<string, unknown>>(
  gate: GateReport["gate"],
  findings: Finding[],
  stats?: Stats,
): GateReport<Stats> {
  return { gate, passed: !findings.some((f) => f.severity === "error"), findings, stats };
}
