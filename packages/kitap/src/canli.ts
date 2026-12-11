import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Play-time agents (yorumcu, ozet) are defined in `.claude/agents/<name>.md`
 * like every other agent. They run as one-shot `claude -p` with the file's
 * body as the system prompt and its model, without settings or CLAUDE.md, so
 * the orchestrator's instructions never reach them. No tools.
 */
export function runLiveAgent<T>(studio: string, agent: string, input: unknown, schema: object, timeoutMs: number): Promise<T> {
  const { model, body } = readAgent(join(studio, ".claude", "agents", `${agent}.md`));
  const args = [
    "-p",
    "--model", model,
    "--system-prompt", body,
    "--tools", "",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--no-session-persistence",
    "--output-format", "json",
    "--json-schema", JSON.stringify(schema),
  ];
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  return new Promise((resolve, reject) => {
    // Windows: the native installer gives claude.exe, which spawn finds without a shell; CLAUDE_BIN overrides.
    const child = spawn(process.env.CLAUDE_BIN ?? "claude", args, { cwd: studio, env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (c: string) => (out += c));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", () => {
      clearTimeout(timer);
      try {
        const result = JSON.parse(out) as { is_error?: boolean; structured_output?: T; result?: string };
        if (result.is_error || result.structured_output === undefined) reject(new Error(result.result ?? "yanıt yok"));
        else resolve(result.structured_output);
      } catch {
        reject(new Error(`${agent} yanıt vermedi`));
      }
    });
    child.stdin.end(JSON.stringify(input, null, 2));
  });
}

export function readAgent(file: string): { model: string; body: string } {
  const text = readFileSync(file, "utf8");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error(`ajan dosyası okunamadı: ${file}`);
  const model = /^model:\s*(\S+)/m.exec(match[1]!)?.[1] ?? "haiku";
  return { model, body: match[2]!.trim() };
}

export const INTERPRET_SCHEMA = {
  type: "object",
  properties: { intent: { type: ["string", "null"] } },
  required: ["intent"],
  additionalProperties: false,
};

/** ozet: the final summary plus a short player profile for the share card. */
export const SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string", minLength: 1 },
    profil: {
      type: "object",
      properties: {
        baslik: { type: "string", minLength: 1, maxLength: 48 },
        cizgiler: { type: "array", items: { type: "string", minLength: 1, maxLength: 90 }, minItems: 3, maxItems: 3 },
      },
      required: ["baslik", "cizgiler"],
      additionalProperties: false,
    },
  },
  required: ["text", "profil"],
  additionalProperties: false,
};

export interface SummaryOutput {
  text: string;
  profil: { baslik: string; cizgiler: string[] };
}
