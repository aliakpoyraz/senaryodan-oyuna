import type { Ctx } from "../ask";
import type { GameBook, GateRecord, Treatment, World } from "../book";
import { reviseLoop } from "../loop";
import type { Verdict } from "../loop";
import {
  buildWorld,
  checkTreatment,
  checkWorld,
  guard,
  kk1Passed,
  runApproval1,
  runKK1,
  writeTreatment,
} from "../roles/story";

/**
 * Stage 1 · Hikâye: girdi bekçisi → dünya kurucu → baş senarist ⇄ KK 1, Onay 1.
 * Fills `brief`, `world` and `treatment`, or sets `stopped`.
 */
export async function runStoryStage(ctx: Ctx, book: GameBook): Promise<GameBook> {
  ctx.log.emit({ type: "stage.start", stage: "hikaye" });
  const { request } = book;

  const brief = await guard(ctx, request);
  book.brief = brief;
  if (brief.verdict === "reject") {
    book.stopped = { stage: "hikaye", reason: brief.rejectReason || "Girdi bekçisi fikri reddetti." };
    return book;
  }
  for (const addition of brief.additions) ctx.log.emit({ type: "decision", by: "girdi bekçisi", text: `eklendi: ${addition}` });

  // The world is checked by code only. A world that still breaks the rules after
  // three rounds would break every later stage, so the build stops there.
  const world = await reviseLoop<World>({
    name: "dunya",
    log: ctx.log,
    produce: (previous) => buildWorld(ctx, request, brief, previous),
    check: async (value, round) => {
      const problems = checkWorld(value, request);
      record(ctx, book, { gate: "dunya_kod", round, passed: problems.length === 0, score: -problems.length, notes: problems });
      return { passed: problems.length === 0, score: -problems.length, feedback: problems };
    },
  });
  book.world = world.value;
  if (!world.passed) {
    book.stopped = { stage: "hikaye", reason: "Dünya 3 turda kurallara uymadı; ayrıntı karar günlüğünde." };
    return book;
  }

  const treatment = await reviseLoop<Treatment>({
    name: "tretman",
    log: ctx.log,
    produce: (previous) => writeTreatment(ctx, brief, world.value, previous),
    check: (value, round) => reviewTreatment(ctx, book, world.value, value, round),
  });
  book.treatment = treatment.value;
  if (!treatment.passed) {
    ctx.log.emit({ type: "decision", by: "orkestratör", text: "Tretman 3 turda onaylanmadı; en iyi sürümle devam ediliyor." });
  }

  ctx.log.emit({ type: "stage.done", stage: "hikaye" });
  return book;
}

/**
 * Code check, then KK 1, then Onay 1; each only if the one before passed, so
 * the expensive judge never reads a treatment the cheap checks already failed.
 * Score: 0 for a code failure, the KK 1 mean (1-5) up to the judge, plus the
 * judge's score after it.
 */
async function reviewTreatment(ctx: Ctx, book: GameBook, world: World, treatment: Treatment, round: number): Promise<Verdict> {
  const problems = checkTreatment(treatment, world);
  if (problems.length > 0) {
    record(ctx, book, { gate: "tretman_kod", round, passed: false, score: 0, notes: problems });
    return { passed: false, score: 0, feedback: problems };
  }

  const rubric = await runKK1(ctx, book.request, world, treatment);
  const kk1 = kk1Passed(rubric);
  const scoreNotes = Object.entries(rubric.scores).map(([k, v]) => `${k}: ${v}/5`);
  record(ctx, book, { gate: "KK1", round, passed: kk1.passed, score: kk1.mean, notes: [...scoreNotes, ...rubric.notes] });
  if (!kk1.passed) {
    const feedback = rubric.notes.length > 0 ? rubric.notes : [`KK 1 ortalaması ${kk1.mean.toFixed(1)}; en az 4 olmalı ve hiçbir ölçüt 3'ün altında kalmamalı.`];
    return { passed: false, score: kk1.mean, feedback };
  }

  const approval = await runApproval1(ctx, book.request, world, treatment, rubric);
  const passed = approval.decision === "pass";
  record(ctx, book, { gate: "Onay1", round, passed, score: approval.score, notes: [...approval.reasons, ...approval.fixes] });
  return {
    passed,
    score: kk1.mean + approval.score,
    feedback: approval.fixes.length > 0 ? approval.fixes : approval.reasons,
  };
}

function record(ctx: Ctx, book: GameBook, gate: GateRecord): void {
  book.gates.push(gate);
  ctx.log.emit({ type: "gate", gate: gate.gate, round: gate.round, passed: gate.passed, score: gate.score, notes: gate.notes });
}
