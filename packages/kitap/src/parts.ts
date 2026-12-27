import * as z from "zod";
import {
  CodexEntry,
  Condition,
  Fx,
  Epilogue,
  GameNode,
  Id,
  Look,
  MusicKind,
  SfxKind,
  Shot,
  Soundscape,
  StageSet,
  SummaryKit,
  Transition,
  VoiceTag,
} from "@oyun/schema";
import { Approval } from "./book";

/**
 * Files the stage 2-5 agents write. Structure and logic belong to the
 * structure stage; later agents only fill text and presentation, and these
 * schemas leave them no field to change anything else.
 */

const Text = z.string().min(1);

// ---------------------------------------------------------------------------
// Aşama 2 · Yapı
// ---------------------------------------------------------------------------

/** Yapı mimarı: the node graph. Beats stay empty; texts are short drafts. */
export const Structure = z.strictObject({
  start: Id,
  nodes: z.array(GameNode).min(2),
});
export type Structure = z.infer<typeof Structure>;

/**
 * kadro.json: who the player character meets in each node, for a run whose structure was drawn
 * before nodes carried `cast`. Written once while repairing such a run (kitap denetle).
 */
export const CastList = z.strictObject({
  nodes: z.array(z.strictObject({ id: Id, cast: z.array(Id) })).min(1),
});
export type CastList = z.infer<typeof CastList>;

/** Yönetmen: tension, time of day, a note for the writer, and how each exit cuts. */
export const Direction = z.strictObject({
  nodes: z
    .array(
      z.strictObject({
        id: Id,
        tension: z.int().min(1).max(5),
        time: Text,
        /** Tempo and mood, for the scene writer. */
        note: Text,
      }),
    )
    .min(1),
  transitions: z.array(
    z.strictObject({
      node: Id,
      /** Option or intent id; "exit" for an explore scene, "continue" for a continue scene. */
      choice: Id,
      transition: Transition,
    }),
  ),
});
export type Direction = z.infer<typeof Direction>;

// ---------------------------------------------------------------------------
// Aşama 3 · İçerik
// ---------------------------------------------------------------------------

/** No `shot` or `voice` on a writer's beat: those come from the production stage. */
export const WriterBeat = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("narration"), text: Text, when: Condition.optional(), fx: Fx.optional() }),
  z.strictObject({
    type: z.literal("line"),
    speaker: Id,
    text: Text,
    emotion: Text.optional(),
    when: Condition.optional(),
    fx: Fx.optional(),
  }),
]);
export type WriterBeat = z.infer<typeof WriterBeat>;

/** Sahne yazarı and Türkçe editör: the words of one node, keyed by the skeleton's ids. */
export const ScenePatch = z.strictObject({
  node: Id,
  title: Text,
  beats: z.array(WriterBeat).min(1),
  prompt: Text.optional(),
  placeholder: Text.optional(),
  options: z
    .array(
      z.strictObject({
        id: Id,
        text: Text,
        outcome: z.array(WriterBeat).optional(),
        remember: Text.optional(),
        lockedHint: Text.optional(),
      }),
    )
    .optional(),
  intents: z
    .array(
      z.strictObject({
        id: Id,
        description: Text,
        examples: z.array(Text).min(2),
        outcome: z.array(WriterBeat).optional(),
        remember: Text.optional(),
      }),
    )
    .optional(),
  spots: z.array(z.strictObject({ id: Id, label: Text, beats: z.array(WriterBeat).min(1) })).optional(),
  exitText: Text.optional(),
  continueText: Text.optional(),
});
export type ScenePatch = z.infer<typeof ScenePatch>;

/** KK 4 · Süreklilik ve bütünlük: what reading whole playthroughs against the treatment revealed. */
export const Continuity = z.strictObject({
  score: z.int().min(1).max(5),
  issues: z.array(
    z.strictObject({
      node: Id,
      /** sureklilik: the story contradicts itself; butunluk: a thread, a setup or the theme is left unpaid. */
      kind: z.enum(["sureklilik", "butunluk"]).optional(),
      severity: z.enum(["ciddi", "hafif"]),
      problem: Text,
      fix: Text,
    }),
  ),
});
export type Continuity = z.infer<typeof Continuity>;

/**
 * İlk okur: a reader who knows only what the player sees (the playthroughs), never the
 * world or the treatment, says where a first-time player loses the story.
 */
export const Reading = z.strictObject({
  score: z.int().min(1).max(5),
  /** The story as this reader understood it, in their own words: the judge compares it with the idea. */
  story: Text,
  issues: z.array(
    z.strictObject({
      node: Id,
      /** gecis: this scene does not follow from the one before; kim: who is this; ne: what happened; neden: why they act so; secim: what the choice is about; karsilik: a setup never paid off; son: the ending does not land. */
      kind: z.enum(["gecis", "kim", "ne", "neden", "secim", "karsilik", "son"]),
      severity: z.enum(["ciddi", "hafif"]),
      problem: Text,
      fix: Text,
    }),
  ),
});
export type Reading = z.infer<typeof Reading>;

/** Epilog ve kodeks yazarı. */
export const Extras = z.strictObject({
  epilogues: z.array(Epilogue).min(1),
  codex: z.array(CodexEntry).min(3),
  estimatedMinutes: z.int().min(1).max(120),
});
export type Extras = z.infer<typeof Extras>;

/**
 * yorum/<node>.json, one per free-text node: the sample answers the browser matches typed text
 * against, so no agent runs during play. Many short, varied answers per intent, and answers
 * that fit nothing, which send the player to the fallback.
 */
export const Yorum = z.strictObject({
  node: Id,
  intents: z
    .array(
      z.strictObject({
        id: Id,
        examples: z.array(z.string().min(2).max(140)).min(12).max(30),
        /** Single words (stems) that point to this intent alone: "tebrik", "gurur", "aferin". */
        keywords: z.array(z.string().regex(/^\p{L}{3,20}$/u, "tek kelime, 3-20 harf")).min(6).max(30),
      }),
    )
    .min(2)
    .max(4),
  rejects: z.array(z.string().min(1).max(140)).min(8).max(20),
});
export type Yorum = z.infer<typeof Yorum>;

/** ozet.json: the lines the final summary and the share card are built from in the browser. */
export const Ozet = SummaryKit;
export type Ozet = z.infer<typeof Ozet>;

// ---------------------------------------------------------------------------
// Aşama 4 · Görsel ve ses planı
// ---------------------------------------------------------------------------

export const VisualGlobal = z.strictObject({
  characters: z
    .array(z.strictObject({ id: Id, look: Look, appearancePrompt: Text, presence: z.enum(["body", "voice"]) }))
    .min(1),
  locations: z
    .array(
      z.strictObject({
        id: Id,
        set: StageSet,
        /**
         * The place in English, the same words in every picture made there: layout, walls, floor,
         * furniture, what stands where. No people, no time of day. Optional only so older runs
         * still build; `kitap kontrol gorsel` asks for it.
         */
        setPrompt: z.string().min(80).max(700).optional(),
      }),
    )
    .min(1),
  cover: z.strictObject({ prompt: Text, location: Id }),
});
export type VisualGlobal = z.infer<typeof VisualGlobal>;

const PlannedShot = Shot.omit({ asset: true, video: true });

export const VisualNode = z.strictObject({
  node: Id,
  shots: z.array(PlannedShot).min(1).max(8),
  /** Characters heard but not seen in this scene (on the phone, behind a door). */
  offscreen: z.array(Id).optional(),
  /**
   * Which shot each beat switches to: a beat index in the node's `beats`, or an outcome or spot
   * beat named as the audio plan names it ("<option>/o0", "<spot>/s1").
   */
  beatShots: z.array(z.strictObject({ beat: z.union([z.int().min(0), z.string().regex(/^[a-z][a-z0-9_]*\/[os]\d+$/)]), shot: Id })),
  /**
   * Explore nodes: the shot each examined spot switches to (its first beat), so the picture
   * changes with every spot instead of the scene looking stuck.
   */
  spotShots: z.array(z.strictObject({ spot: Id, shot: Id })).optional(),
});
export type VisualNode = z.infer<typeof VisualNode>;

/** English voice-design prompt: age, gender, timbre, accent, pace, character, recording quality. */
const VoiceDesign = z.string().min(60).max(800);

export const AudioGlobal = z.strictObject({
  characters: z
    .array(
      z.strictObject({
        id: Id,
        tts: z.strictObject({ pitch: z.number().min(0).max(2), rate: z.number().min(0.5).max(2) }),
        /** Optional only so older runs still build; `kitap kontrol ses` asks for it. */
        design: VoiceDesign.optional(),
      }),
    )
    .min(1),
  narrator: z.strictObject({ design: VoiceDesign }).optional(),
  locations: z.array(z.strictObject({ id: Id, soundscape: z.array(Soundscape).min(1).max(3) })).min(1),
});
export type AudioGlobal = z.infer<typeof AudioGlobal>;

/** A beat by position: "b3" (the node's beats), "<option>/o0" (an outcome), "<spot>/s1" (a spot). */
export const BeatKey = z.string().regex(/^(b\d+|[a-z][a-z0-9_]{0,47}\/[os]\d+)$/, 'parça anahtarı "b3", "<seçenek>/o0" ya da "<nokta>/s1" olmalı');

export const AudioNode = z.strictObject({
  node: Id,
  music: z.strictObject({ mood: Text, kind: MusicKind, intensity: z.int().min(1).max(5) }),
  sfx: z
    .array(z.strictObject({ id: Id, description: Text, kind: SfxKind, atBeat: z.int().min(0) }))
    .max(4),
  /** Audio tags for the voice model: only where the text alone would be read wrong. */
  tags: z.array(z.strictObject({ beat: BeatKey, tag: VoiceTag })).max(8).optional(),
});
export type AudioNode = z.infer<typeof AudioNode>;

/**
 * KK 5 · Görsel: consistency of generated images (only when an image provider ran), and of the
 * clips through three frames each: "gorsel" the still, "klip" the shot's clip, "dudak" a lip-synced line.
 */
export const VisualReview = z.strictObject({
  issues: z.array(z.strictObject({ node: Id, shot: Id, kind: z.enum(["gorsel", "klip", "dudak"]).optional(), problem: Text, fix: Text })),
});
export type VisualReview = z.infer<typeof VisualReview>;

/** Onay 4 names who must fix what it rejects. */
export const ReleaseApproval = Approval.extend({
  target: z.enum(["yok", "yapi", "icerik", "gorsel", "ses"]),
});
export type ReleaseApproval = z.infer<typeof ReleaseApproval>;
