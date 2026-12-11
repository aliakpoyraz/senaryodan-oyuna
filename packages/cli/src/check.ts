import { readFileSync } from "node:fs";
import { buildIndex } from "@oyun/engine";
import { checkEndingShares, ENDING_SHARE, runKK2, runKK3, simulate, TARGETS } from "@oyun/gates";
import type { Finding, GateReport } from "@oyun/gates";

// Usage: npm run check -- <game.json> [--hedef tam|hizli] [--oynanis N] [--tohum N]

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const file = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!file) {
  console.error("Kullanım: npm run check -- <game.json> [--hedef tam|hizli] [--oynanis N] [--tohum N]");
  process.exit(2);
}

const targetName = flag("--hedef");
const targets = targetName === "tam" ? TARGETS.full : targetName === "hizli" ? TARGETS.quick : undefined;
if (targetName && !targets) {
  console.error(`Bilinmeyen hedef: ${targetName} (tam ya da hizli)`);
  process.exit(2);
}

let input: unknown;
try {
  input = JSON.parse(readFileSync(file, "utf8"));
} catch (error) {
  console.error(`Okunamadı: ${file}\n${(error as Error).message}`);
  process.exit(2);
}

const kk3 = runKK3(input);
printReport("KK 3 · Şema ve mantık", kk3);
if (!kk3.game) process.exit(1);

const game = kk3.game;
const kk2 = runKK2(game, { targets });
printReport("KK 2 · Grafik", kk2);

const stats = kk2.stats!;
const length = stats.playScenes ? `${stats.playScenes.min}-${stats.playScenes.max} sahne` : "ölçülemedi";
console.log(
  `\n${game.meta.title} · ${stats.nodes} düğüm (${stats.scenes} sahne, ${stats.mainEndings} ana son, ${stats.midEndings} ara son)` +
    ` · ${stats.states} durum · bir oynanış ${length}`,
);

let sharesPassed = true;
if (kk2.passed) {
  const sim = simulate(buildIndex(game), {
    runs: Number(flag("--oynanis") ?? 1000),
    seed: Number(flag("--tohum") ?? 1),
  });
  console.log(
    `\nBot testi · ${sim.runs} rastgele oynanış (tohum ${sim.seed}) · ortalama ${sim.scenes.avg.toFixed(1)} sahne` +
      (sim.stuck > 0 ? ` · ${sim.stuck} oynanış takıldı` : ""),
  );
  for (const [id, count] of Object.entries(sim.endings)) {
    console.log(`  ${id.padEnd(16)} %${((100 * count) / sim.runs).toFixed(1)}`);
  }
  for (const [id, count] of Object.entries(sim.midEndings)) {
    console.log(`  ${id.padEnd(16)} ${count} kez (ara son)`);
  }
  const shares = checkEndingShares(sim);
  sharesPassed = shares.length === 0;
  console.log(`\nSon dağılımı (her ana son %${100 * ENDING_SHARE.min}-%${100 * ENDING_SHARE.max}): ${sharesPassed ? "GEÇTİ" : "RET"}`);
  for (const finding of shares) printFinding(finding);
}

process.exit(kk3.passed && kk2.passed && sharesPassed ? 0 : 1);

function printReport(title: string, gate: GateReport<unknown>): void {
  const errors = gate.findings.filter((f) => f.severity === "error").length;
  const warnings = gate.findings.length - errors;
  console.log(`\n${title}: ${gate.passed ? "GEÇTİ" : "RET"} (${errors} hata, ${warnings} uyarı)`);
  for (const finding of gate.findings) printFinding(finding);
}

function printFinding(finding: Finding): void {
  const where = finding.path ?? (finding.node ? `nodes[${finding.node}]` : "");
  console.log(`  ${finding.severity === "error" ? "hata " : "uyarı"} ${finding.code}  ${where}`);
  console.log(`        ${finding.message}`);
  if (finding.example?.length) console.log(`        örnek yol: ${finding.example.join(" → ")}`);
}
