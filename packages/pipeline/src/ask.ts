import * as z from "zod";
import { hashOf } from "./cache";
import type { Cache } from "./cache";
import type { EventLog } from "./events";
import { ModelError } from "./model";
import type { Effort, ModelClient, ModelName } from "./model";

export interface RoleConfig {
  model: ModelName;
  effort?: Effort;
}

/**
 * Model per role. Judges get the strong model; writers that run many times in
 * parallel get the fast one. Foundation writers (world, treatment) run once per
 * build, so they get the strong model too.
 */
export const DEFAULT_ROLES = {
  guard: { model: "sonnet" },
  world: { model: "opus" },
  treatment: { model: "opus" },
  kk1: { model: "sonnet" },
  approval1: { model: "opus" },
} satisfies Record<string, RoleConfig>;

export type RoleName = keyof typeof DEFAULT_ROLES;

export interface Ctx {
  model: ModelClient;
  cache: Cache;
  log: EventLog;
  roles?: Partial<Record<RoleName, RoleConfig>>;
}

export interface AskOptions<T> {
  role: RoleName;
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
}

const MAX_ATTEMPTS = 3;

/**
 * One structured model call: cached by its full input, validated against the
 * Zod schema, retried with the validation errors when the reply doesn't fit.
 */
export async function ask<T>(ctx: Ctx, opts: AskOptions<T>): Promise<T> {
  const config: RoleConfig = ctx.roles?.[opts.role] ?? DEFAULT_ROLES[opts.role];
  // The CLI's validator has no meta-schema registered, so `$schema` must go.
  const { $schema: _, ...jsonSchema } = z.toJSONSchema(opts.schema, { unrepresentable: "any" }) as Record<string, unknown>;
  const key = hashOf({ role: opts.role, ...config, system: opts.system, prompt: opts.prompt, schema: jsonSchema });

  const cached = ctx.cache.get(key);
  if (cached !== undefined) {
    const parsed = opts.schema.safeParse(cached);
    if (parsed.success) {
      ctx.log.emit({ type: "call.cached", role: opts.role });
      return parsed.data;
    }
  }

  let prompt = opts.prompt;
  let lastError = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    ctx.log.emit({ type: "call.start", role: opts.role, model: config.model, attempt });
    try {
      const res = await ctx.model.call({
        role: opts.role,
        model: config.model,
        effort: config.effort,
        system: opts.system,
        prompt,
        schema: jsonSchema,
      });
      ctx.log.emit({
        type: "call.done",
        role: opts.role,
        model: res.model,
        durationMs: res.durationMs,
        costUsd: res.costUsd,
        usage: res.usage,
      });
      const parsed = opts.schema.safeParse(res.output);
      if (parsed.success) {
        ctx.cache.set(key, parsed.data);
        return parsed.data;
      }
      lastError = z.prettifyError(parsed.error);
      prompt = `${opts.prompt}\n\n<onceki_yanit_hatasi>\nÖnceki yanıtın biçime uymadı. Şunları düzelterek baştan yanıt ver:\n${lastError}\n</onceki_yanit_hatasi>`;
    } catch (error) {
      if (!(error instanceof ModelError) || !error.transient) throw error;
      lastError = error.message;
    }
    if (attempt < MAX_ATTEMPTS) ctx.log.emit({ type: "call.retry", role: opts.role, attempt, reason: lastError });
  }
  throw new ModelError(`${MAX_ATTEMPTS} denemede geçerli yanıt alınamadı: ${lastError}`, opts.role, false);
}
