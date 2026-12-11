import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Key-sorted JSON, so the same value always hashes the same. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

export function hashOf(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex").slice(0, 32);
}

export interface Cache {
  get(key: string): unknown | undefined;
  set(key: string, value: unknown): void;
}

/**
 * Content-addressed store under `<dir>/<key>.json`. A step whose inputs hash
 * the same returns its earlier output: a crashed build resumes where it
 * stopped, and changing one scene re-runs only what depends on it.
 */
export class DiskCache implements Cache {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  get(key: string): unknown | undefined {
    try {
      return (JSON.parse(readFileSync(this.path(key), "utf8")) as { value: unknown }).value;
    } catch {
      return undefined;
    }
  }

  set(key: string, value: unknown): void {
    const tmp = `${this.path(key)}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), value }));
    renameSync(tmp, this.path(key));
  }

  private path(key: string): string {
    return join(this.dir, `${key}.json`);
  }
}

export class MemoryCache implements Cache {
  readonly entries = new Map<string, unknown>();
  get(key: string): unknown | undefined {
    return this.entries.get(key);
  }
  set(key: string, value: unknown): void {
    this.entries.set(key, value);
  }
}

/** For `--onbelleksiz`: reads always miss, writes still land for the next run. */
export class WriteOnlyCache implements Cache {
  constructor(private readonly inner: Cache) {}
  get(): undefined {
    return undefined;
  }
  set(key: string, value: unknown): void {
    this.inner.set(key, value);
  }
}
