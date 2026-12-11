import type { Ctx } from "./ask";
import type { GameBook, Request } from "./book";
import { runStoryStage } from "./stages/story";

export interface Stage {
  id: string;
  run: (ctx: Ctx, book: GameBook) => Promise<GameBook>;
}

/** In order. Yapı, içerik and üretim join here as they are written. */
export const STAGES: Stage[] = [{ id: "hikaye", run: runStoryStage }];

export interface BuildOptions {
  runId: string;
  /** Stop after this stage. */
  until?: string;
  /** Called after every stage, so a crash keeps what was already done. */
  save?: (book: GameBook) => void;
}

/**
 * Runs the stages in order over one shared game book. Stages never call each
 * other; they read the book and add their part. Every model call is cached by
 * its input, so running the same request again resumes where it stopped.
 */
export async function build(ctx: Ctx, request: Request, opts: BuildOptions): Promise<GameBook> {
  const book: GameBook = { runId: opts.runId, request, gates: [] };
  ctx.log.emit({ type: "run.start", runId: opts.runId, input: request.idea });
  try {
    for (const stage of STAGES) {
      await stage.run(ctx, book);
      opts.save?.(book);
      if (book.stopped || stage.id === opts.until) break;
    }
  } catch (error) {
    book.stopped = { stage: "?", reason: (error as Error).message };
    opts.save?.(book);
    ctx.log.emit({ type: "run.done", runId: opts.runId, ok: false, reason: book.stopped.reason });
    throw error;
  }
  ctx.log.emit({ type: "run.done", runId: opts.runId, ok: !book.stopped, reason: book.stopped?.reason });
  return book;
}
