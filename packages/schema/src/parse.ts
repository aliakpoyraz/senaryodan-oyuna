import { Game } from "./game";

export interface SchemaIssue {
  /** Path with ids instead of array indexes where possible, e.g. `nodes[n05].interaction.options[b].next`. */
  path: string;
  node?: string;
  message: string;
}

export type ParseResult = { ok: true; game: Game } | { ok: false; issues: SchemaIssue[] };

export function parseGame(input: unknown): ParseResult {
  const result = Game.safeParse(input);
  if (result.success) return { ok: true, game: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((issue) => ({
      ...prettyPath(input, issue.path),
      message: issue.message,
    })),
  };
}

function prettyPath(input: unknown, path: readonly PropertyKey[]): { path: string; node?: string } {
  let current: unknown = input;
  let out = "";
  let node: string | undefined;
  path.forEach((key, depth) => {
    const next = isIndexable(current) ? current[key as keyof typeof current] : undefined;
    if (typeof key === "number") {
      const id = isIndexable(next) && typeof next["id"] === "string" ? next["id"] : key;
      out += `[${id}]`;
      if (depth === 1 && path[0] === "nodes" && typeof id === "string") node = id;
    } else {
      out += out ? `.${String(key)}` : String(key);
    }
    current = next;
  });
  return { path: out || "(kök)", node };
}

function isIndexable(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === "object" && value !== null;
}
