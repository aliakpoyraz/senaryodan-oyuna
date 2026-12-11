import * as z from "zod";
import { Id } from "@oyun/schema";

/**
 * The game book's parts. Each agent writes one of these as a JSON file in the
 * run folder; `kitap kontrol` validates it before the next agent may read it.
 */

const Text = z.string().min(1);

export const Length = z.enum(["tam", "hizli"]);
export type Length = z.infer<typeof Length>;

/** K1 · Oyuncu kartı: what the player tells about themselves, each field optional. */
export const CARD_FIELDS = ["ad", "yer", "esya", "korku", "yoldas"] as const;
export const CardField = z.enum(CARD_FIELDS);
export type CardField = z.infer<typeof CardField>;
const CardValue = z.string().trim().min(1).max(80);
export const Card = z.strictObject({
  ad: CardValue.optional(),
  yer: CardValue.optional(),
  esya: CardValue.optional(),
  korku: CardValue.optional(),
  yoldas: CardValue.optional(),
});
export type Card = z.infer<typeof Card>;

/** The card's filled fields, in a fixed order. */
export function cardEntries(card: Card | undefined): [CardField, string][] {
  return CARD_FIELDS.flatMap((field) => (card?.[field] ? [[field, card[field]] as [CardField, string]] : []));
}

/** What the user typed, before anyone touched it. */
export const Request = z.strictObject({
  idea: Text,
  genre: Text.optional(),
  tone: Text.optional(),
  length: Length,
  /** The player card (K1); absent when the player gave none. */
  kart: Card.optional(),
  /** Names and themes of recent runs, so a new run does not pour into the same mould. */
  kacinilacak: z
    .strictObject({ adlar: z.array(Text), temalar: z.array(Text) })
    .optional(),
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
  /** The player card as checked, with how each field could be used. Only when istek.json has a card. */
  kart: z
    .array(
      z.strictObject({
        alan: CardField,
        /** The value exactly as in istek.json. */
        deger: CardValue,
        /** One sentence: how the story could use it. */
        oneri: Text,
      }),
    )
    .optional()
    .describe("Yalnızca istek.json'da kart varsa: kartın her dolu alanı için bir kayıt; değer aynen kalır."),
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
  /** At most two characters have one; the player's is optional. */
  secret: Text.optional().describe("İsteğe bağlı. En çok iki karakterin sırrı olur; oyuncu karakterinin sırrı şart değil."),
  /** Fixed and concrete: the reference for every image of this character. */
  appearance: Text,
  speechStyle: Text,
  voice: z.strictObject({ profile: Id, description: Text }),
  /** The player character; exactly one per world. */
  isPlayer: z.boolean(),
  /** Which player-card field this character comes from: the player (ad) or their companion (yoldas). */
  kart: z.enum(["ad", "yoldas"]).optional().describe("Yalnızca oyuncu kartından gelen karakterde: oyuncu karakteri için \"ad\", karttaki yoldaş için \"yoldas\"."),
});
export type WorldCharacter = z.infer<typeof WorldCharacter>;

export const WorldLocation = z.strictObject({
  id: Id,
  name: Text,
  description: Text,
  visual: Text,
  ambience: Text,
  /** Set on the location made from the player card's `yer`. */
  kart: z.literal("yer").optional().describe("Yalnızca oyuncu kartındaki yerden kurulan mekânda: \"yer\"."),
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

/** A state condition on an ending, on top of the final choice; same shape as a game condition. */
export const EndingRequirement = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("flag"), flag: Id, is: z.boolean().optional() }),
  z.strictObject({ type: z.literal("var"), var: Id, op: z.enum(["gte", "lte"]), value: z.int() }),
]);
export type EndingRequirement = z.infer<typeof EndingRequirement>;

export const PlannedEnding = z.strictObject({
  id: Id,
  title: Text,
  /** The act-3 choice that leads here; each ending has its own. */
  choice: Text.describe("Bu sona götüren 3. perde seçimi, oyuncunun eylemi olarak tek cümle. Her sonun kendi seçimi olur."),
  /** In words; the structure stage turns it into a real condition. */
  condition: Text,
  /** State conditions on top of the final choice: at most two. */
  requires: z
    .array(EndingRequirement)
    .describe("Son seçimin yanında aranan durum koşulları: en çok 2. Eşik, değişkenin başlangıç değerinden en çok 2 uzakta olur. Boş dizi: yalnızca son seçim belirler."),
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
        /** What happens whichever side the player took in the previous act. */
        summary: Text.describe("Perdenin ortak omurgası: önceki perdede hangi taraf seçilmiş olursa olsun yaşanan olaylar. Önceki ikilemin bir tarafını varsaymaz."),
        /** The real dilemma of the act: two values that collide. */
        dilemma: Text,
        /** Acts 1-2: how the story goes on if the player picks side A / side B. */
        ifA: Text.optional().describe("1. ve 2. perdede zorunlu: oyuncu ikilemin A tarafını seçerse sonraki perde nasıl sürer. Oyun burada bitmez."),
        ifB: Text.optional().describe("1. ve 2. perdede zorunlu: oyuncu ikilemin B tarafını seçerse sonraki perde nasıl sürer. Oyun burada bitmez."),
      }),
    )
    .length(3),
  arcs: z.array(z.strictObject({ character: Id, arc: Text })).min(1),
  /** One per planned ending, same ids. */
  endings: z.array(z.strictObject({ id: Id, summary: Text })).min(2).max(4),
  /** K1: where each filled player-card field appears. Only when there is a card. */
  kisisel: z
    .array(
      z.strictObject({
        alan: CardField,
        /** How the story uses it (key object, branch theme, character, place). */
        nasil: Text,
        sahneler: z.array(z.strictObject({ perde: z.int().min(1).max(3), an: Text })).min(1),
      }),
    )
    .optional()
    .describe("Yalnızca oyuncu kartı varsa: kartın her dolu alanı için bir kayıt ve o öğenin geçtiği anlar."),
});
export type Treatment = z.infer<typeof Treatment>;

// ---------------------------------------------------------------------------
// Kapılar ve hakemler
// ---------------------------------------------------------------------------

export const RubricScore = z.int().min(1).max(5);

export const KK1_CRITERIA = ["theme", "conflict", "dilemmas", "endings", "fidelity", "tutarlilik", "dallanma"] as const;
type Criterion = (typeof KK1_CRITERIA)[number];
const perCriterion = <T extends z.ZodType>(value: T) =>
  z.strictObject(Object.fromEntries(KK1_CRITERIA.map((k) => [k, value])) as Record<Criterion, T>);

export const KK1Rubric = z.strictObject({
  scores: perCriterion(RubricScore),
  /** The sentence of the treatment each score rests on, quoted word for word. */
  quotes: perCriterion(Text).describe("Her ölçüt için puanın dayandığı tretman cümlesi, kelimesi kelimesine alıntı."),
  /** Always the three weakest points, each with a concrete fix for the writer. */
  notes: z.array(Text).min(3).describe("Puanlar ne olursa olsun tretmanın en zayıf 3 yeri; her biri yazara somut bir düzeltmeyle."),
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
