import * as z from "zod";
import { Id } from "@oyun/schema";

/**
 * The game book: the shared state every stage reads from and writes to. Each
 * stage adds its part; nothing is overwritten except by a revision loop.
 */

const Text = z.string().min(1);

export const Length = z.enum(["tam", "hizli"]);
export type Length = z.infer<typeof Length>;

/** What the user typed, before anyone touched it. */
export const Request = z.strictObject({
  idea: Text,
  genre: Text.optional(),
  tone: Text.optional(),
  length: Length,
});
export type Request = z.infer<typeof Request>;

/** Endings per length: the world builder plans them, the structure stage keeps to them. */
export const ENDINGS: Record<Length, [number, number]> = { tam: [3, 4], hizli: [2, 3] };

// ---------------------------------------------------------------------------
// Girdi bekçisi
// ---------------------------------------------------------------------------

export const Brief = z.strictObject({
  verdict: z.enum(["accept", "reject"]),
  /** Only when rejected: the reason, shown to the user. */
  rejectReason: z.string(),
  /** The idea, clarified. The user's intent stays; nothing new is hidden in it. */
  idea: Text,
  genre: Text,
  tone: Text,
  /** Everything the guard added that the user didn't write, one item each. */
  additions: z.array(Text),
});
export type Brief = z.infer<typeof Brief>;

// ---------------------------------------------------------------------------
// Dünya kurucu
// ---------------------------------------------------------------------------

export const WorldCharacter = z.strictObject({
  id: Id,
  name: Text,
  role: Text,
  description: Text,
  goal: Text,
  secret: Text,
  /** Fixed and concrete: the reference for every image of this character. */
  appearance: Text,
  speechStyle: Text,
  voice: z.strictObject({ profile: Id, description: Text }),
  /** The player character; exactly one per world. */
  isPlayer: z.boolean(),
});
export type WorldCharacter = z.infer<typeof WorldCharacter>;

export const WorldLocation = z.strictObject({
  id: Id,
  name: Text,
  description: Text,
  visual: Text,
  ambience: Text,
});
export type WorldLocation = z.infer<typeof WorldLocation>;

export const WorldVariable = z.strictObject({
  id: Id,
  label: Text,
  description: Text,
  min: z.int(),
  max: z.int(),
  initial: z.int(),
  hidden: z.boolean(),
});
export type WorldVariable = z.infer<typeof WorldVariable>;

export const WorldFlag = z.strictObject({
  id: Id,
  label: Text,
  description: Text,
});
export type WorldFlag = z.infer<typeof WorldFlag>;

export const PlannedEnding = z.strictObject({
  id: Id,
  title: Text,
  /** In words; the structure stage turns it into a real condition. */
  condition: Text,
  /** Variables and flags the condition rests on. */
  uses: z.array(Id).min(1),
});
export type PlannedEnding = z.infer<typeof PlannedEnding>;

export const World = z.strictObject({
  characters: z.array(WorldCharacter).min(2).max(8),
  locations: z.array(WorldLocation).min(1).max(10),
  variables: z.array(WorldVariable).min(1).max(6),
  flags: z.array(WorldFlag).max(10),
  endings: z.array(PlannedEnding).min(2).max(4),
});
export type World = z.infer<typeof World>;

// ---------------------------------------------------------------------------
// Baş senarist
// ---------------------------------------------------------------------------

export const Treatment = z.strictObject({
  title: Text,
  tagline: Text,
  theme: Text,
  conflict: Text,
  acts: z
    .array(
      z.strictObject({
        act: z.int().min(1).max(3),
        summary: Text,
        /** The real dilemma of the act: two values that collide. */
        dilemma: Text,
      }),
    )
    .length(3),
  arcs: z.array(z.strictObject({ character: Id, arc: Text })).min(1),
  /** One per planned ending, same ids. */
  endings: z.array(z.strictObject({ id: Id, summary: Text })).min(2).max(4),
});
export type Treatment = z.infer<typeof Treatment>;

// ---------------------------------------------------------------------------
// Kapılar ve hakemler
// ---------------------------------------------------------------------------

export const RubricScore = z.int().min(1).max(5);

export const KK1Rubric = z.strictObject({
  scores: z.strictObject({
    theme: RubricScore,
    conflict: RubricScore,
    dilemmas: RubricScore,
    endings: RubricScore,
    fidelity: RubricScore,
  }),
  /** One concrete fix per weak criterion, addressed to the writer. */
  notes: z.array(Text),
});
export type KK1Rubric = z.infer<typeof KK1Rubric>;

/** A judge's decision: score, reasons, and what the producer must change. */
export const Approval = z.strictObject({
  decision: z.enum(["pass", "reject"]),
  score: RubricScore,
  reasons: z.array(Text).min(1),
  fixes: z.array(Text),
});
export type Approval = z.infer<typeof Approval>;

export interface GateRecord {
  gate: string;
  round: number;
  passed: boolean;
  score: number;
  notes: string[];
}

export interface GameBook {
  runId: string;
  request: Request;
  brief?: Brief;
  world?: World;
  treatment?: Treatment;
  gates: GateRecord[];
  /** Set when a stage stops the build: rejected input, or a broken world. */
  stopped?: { stage: string; reason: string };
}
