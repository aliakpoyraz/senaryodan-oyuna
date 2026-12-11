import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Aliases the `claude` CLI understands; resolved to the newest model of each family. */
export type ModelName = "opus" | "sonnet" | "haiku";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ModelRequest {
  /** Who is asking; only used for logs and errors. */
  role: string;
  model: ModelName;
  effort?: Effort;
  system: string;
  prompt: string;
  /** JSON Schema the reply must match; the CLI enforces it with a hidden output tool. */
  schema: Record<string, unknown>;
  timeoutMs?: number;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ModelResponse {
  output: unknown;
  model: string;
  usage: Usage;
  /** List-price estimate the CLI reports; on a subscription nothing is billed per call. */
  costUsd: number;
  durationMs: number;
}

export interface ModelClient {
  call(req: ModelRequest): Promise<ModelResponse>;
}

export class ModelError extends Error {
  constructor(
    message: string,
    readonly role: string,
    /** Worth another try: timeouts, crashed processes, rate limits. */
    readonly transient: boolean,
  ) {
    super(message);
    this.name = "ModelError";
  }
}

export interface ClaudeCliOptions {
  /** At most this many `claude` processes at once; the subscription quota is shared. */
  concurrency?: number;
  timeoutMs?: number;
  bin?: string;
}

const DEFAULT_TIMEOUT_MS = 5 * 60_000;

/**
 * Runs each call as a one-shot `claude -p` on the user's subscription.
 *
 * The process gets no tools, no MCP servers, no settings and an empty working
 * directory, so nothing but our system prompt and input reaches the model. The
 * API key is stripped from its environment: an inherited key would bill the API
 * instead of the subscription.
 */
export class ClaudeCli implements ModelClient {
  private readonly bin: string;
  private readonly timeoutMs: number;
  private readonly limit: Semaphore;
  private readonly cwd: string;

  constructor(opts: ClaudeCliOptions = {}) {
    this.bin = opts.bin ?? "claude";
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.limit = new Semaphore(opts.concurrency ?? 3);
    this.cwd = join(tmpdir(), "oyun-claude-cwd");
    mkdirSync(this.cwd, { recursive: true });
  }

  call(req: ModelRequest): Promise<ModelResponse> {
    return this.limit.run(() => this.spawnOnce(req));
  }

  private spawnOnce(req: ModelRequest): Promise<ModelResponse> {
    const args = [
      "-p",
      "--model", req.model,
      "--system-prompt", req.system,
      "--json-schema", JSON.stringify(req.schema),
      "--output-format", "json",
      "--tools", "",
      "--strict-mcp-config",
      "--setting-sources", "",
      "--no-session-persistence",
    ];
    if (req.effort) args.push("--effort", req.effort);

    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;

    const started = Date.now();
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, { cwd: this.cwd, env, stdio: ["pipe", "pipe", "pipe"] });
      track(child);
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, req.timeoutMs ?? this.timeoutMs);

      child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(new ModelError(`claude başlatılamadı: ${error.message}`, req.role, false));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (timedOut) {
          reject(new ModelError(`zaman aşımı (${Math.round((Date.now() - started) / 1000)} sn)`, req.role, true));
          return;
        }
        try {
          resolve(parseResult(stdout, req.role, started));
        } catch (error) {
          const detail = stderr.trim().split("\n").slice(-3).join(" | ");
          const message = `${(error as Error).message}${code ? ` (çıkış ${code})` : ""}${detail ? `: ${detail}` : ""}`;
          reject(error instanceof ModelError ? new ModelError(message, req.role, error.transient) : new ModelError(message, req.role, true));
        }
      });
      child.stdin.end(req.prompt);
    });
  }
}

interface CliResult {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
  api_error_status?: number | null;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  modelUsage?: Record<string, unknown>;
}

function parseResult(stdout: string, role: string, started: number): ModelResponse {
  let result: CliResult;
  try {
    result = JSON.parse(stdout) as CliResult;
  } catch {
    throw new ModelError(`claude çıktısı JSON değil: ${stdout.slice(0, 200)}`, role, true);
  }
  if (result.is_error || result.subtype !== "success") {
    const status = result.api_error_status;
    const transient = status === undefined || status === null || status === 429 || status >= 500;
    throw new ModelError(`claude hata döndü (${result.subtype ?? "?"}): ${result.result ?? ""}`.trim(), role, transient);
  }
  if (result.structured_output === undefined) {
    throw new ModelError("yanıtta yapılandırılmış çıktı yok", role, true);
  }
  return {
    output: result.structured_output,
    model: Object.keys(result.modelUsage ?? {})[0] ?? "?",
    usage: {
      inputTokens: result.usage?.input_tokens ?? 0,
      outputTokens: result.usage?.output_tokens ?? 0,
      cacheReadTokens: result.usage?.cache_read_input_tokens ?? 0,
      cacheWriteTokens: result.usage?.cache_creation_input_tokens ?? 0,
    },
    costUsd: result.total_cost_usd ?? 0,
    durationMs: Date.now() - started,
  };
}

// Children die with us: an interrupted build must not leave `claude` processes behind.
const live = new Set<ChildProcess>();
let hooked = false;

function track(child: ChildProcess): void {
  live.add(child);
  child.on("exit", () => live.delete(child));
  if (hooked) return;
  hooked = true;
  const killAll = () => {
    for (const c of live) c.kill("SIGKILL");
  };
  process.on("exit", killAll);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      killAll();
      process.exit(130);
    });
  }
}

export class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly max: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    // A finishing task hands its slot straight to the next waiter, so a caller
    // arriving in between can never push the count past `max`.
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}
