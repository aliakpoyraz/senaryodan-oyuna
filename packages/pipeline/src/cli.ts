import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DiskCache, WriteOnlyCache } from "./cache";
import { Length } from "./book";
import type { Request } from "./book";
import { JsonlLog } from "./events";
import type { Stamped } from "./events";
import { ClaudeCli } from "./model";
import { build } from "./orchestrator";

// Usage: npm run derle -- "<fikir>" [--dosya fikir.txt] [--tur T] [--ton T] [--uzunluk tam|hizli]
//                                   [--kosu <ad>] [--onbelleksiz] [--paralel N]

const USAGE =
  'Kullanım: npm run derle -- "<fikir>" [--dosya fikir.txt] [--tur T] [--ton T] [--uzunluk tam|hizli] [--kosu ad] [--onbelleksiz] [--paralel N]';
const VALUED = new Set(["--dosya", "--tur", "--ton", "--uzunluk", "--kosu", "--paralel"]);

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const positional = args.filter((a, i) => !a.startsWith("--") && !VALUED.has(args[i - 1] ?? ""));

const file = flag("--dosya");
const idea = (file ? readFileSync(file, "utf8") : positional.join(" ")).trim();
const length = Length.safeParse(flag("--uzunluk") ?? "tam");
if (!idea || !length.success) {
  console.error(USAGE);
  process.exit(2);
}

const request: Request = { idea, genre: flag("--tur"), tone: flag("--ton"), length: length.data };
const root = fileURLToPath(new URL("../../../", import.meta.url));
const runId = flag("--kosu") ?? `${stamp()}-${slug(idea)}`;
const runDir = join(root, "runs", runId);

const diskCache = new DiskCache(join(root, ".cache", "steps"));
const totals = { calls: 0, cached: 0, retries: 0, apiMs: 0, costUsd: 0 };
const ctx = {
  model: new ClaudeCli({ concurrency: Number(flag("--paralel") ?? 3) }),
  cache: args.includes("--onbelleksiz") ? new WriteOnlyCache(diskCache) : diskCache,
  log: new JsonlLog(join(runDir, "events.jsonl"), print),
};

console.log(`Koşu: ${runId}\nKlasör: ${runDir}\n`);
const started = Date.now();
try {
  const book = await build(ctx, request, {
    runId,
    save: (b) => writeFileSync(join(runDir, "book.json"), `${JSON.stringify(b, null, 2)}\n`),
  });
  console.log(
    `\n${book.stopped ? `DURDU (${book.stopped.stage}): ${book.stopped.reason}` : "Bitti."}` +
      `\n${totals.calls} çağrı, ${totals.cached} önbellekten, ${totals.retries} yeniden deneme · ` +
      `${seconds(Date.now() - started)} · liste fiyatıyla ~$${totals.costUsd.toFixed(2)} (abonelikte ayrıca ödenmez)` +
      `\nOyun kitabı: ${join(runDir, "book.json")}`,
  );
  if (book.treatment) console.log(`\n${book.treatment.title} · ${book.treatment.tagline}`);
  process.exit(book.stopped ? 1 : 0);
} catch (error) {
  console.error(`\nHATA: ${(error as Error).message}`);
  process.exit(1);
}

function print(e: Stamped): void {
  const t = new Date(e.at).toLocaleTimeString("tr-TR");
  switch (e.type) {
    case "stage.start":
      return console.log(`${t} ── aşama: ${e.stage}`);
    case "call.start":
      return console.log(`${t}    ${e.role} çalışıyor (${e.model}${e.attempt > 1 ? `, deneme ${e.attempt}` : ""})`);
    case "call.cached":
      totals.cached++;
      return console.log(`${t}    ${e.role} önbellekten`);
    case "call.done":
      totals.calls++;
      totals.apiMs += e.durationMs;
      totals.costUsd += e.costUsd;
      return console.log(`${t}    ${e.role} bitti · ${seconds(e.durationMs)} · ${e.usage.outputTokens} token`);
    case "call.retry":
      totals.retries++;
      return console.log(`${t}    ${e.role} yeniden deneniyor: ${e.reason.split("\n")[0]}`);
    case "gate": {
      const score = e.score === undefined ? "" : ` (${Number.isInteger(e.score) ? e.score : e.score.toFixed(1)})`;
      console.log(`${t}    ${e.gate} tur ${e.round}: ${e.passed ? "GEÇTİ" : "RET"}${score}`);
      if (!e.passed) for (const note of e.notes) console.log(`           - ${note}`);
      return;
    }
    case "loop.giveup":
      return console.log(`${t}    ${e.loop}: ${e.rounds} turda geçemedi, ${e.bestRound}. tur ile devam`);
    case "decision":
      return console.log(`${t}    [${e.by}] ${e.text}`);
    default:
      return;
  }
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} sn`;
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function slug(text: string): string {
  const map: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" };
  return (
    text
      .toLocaleLowerCase("tr")
      .replace(/[çğıöşü]/g, (c) => map[c] ?? c)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .split("-")
      .slice(0, 4)
      .join("-") || "kosu"
  );
}
