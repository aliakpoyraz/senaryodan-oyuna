import * as z from "zod";

/**
 * game.json: the compiled, playable output of the build pipeline.
 *
 * Two layers:
 *  - logic + text (nodes, interactions, conditions, effects): what the engine and
 *    the code gates (KK 2, KK 3, bot test) run on.
 *  - presentation (visual, audio, assets): filled in by the production stages.
 *    These fields are optional and stay additive until the pilot is approved.
 */
export const SCHEMA_VERSION = 1;

export const Id = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{0,47}$/,
    "kimlik küçük ASCII harfle başlamalı; yalnızca küçük harf, rakam ve alt çizgi (en çok 48 karakter)",
  );

export const AssetId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_./-]{0,119}$/, "varlık kimliği küçük harf, rakam ve _ . / - içerebilir");

const Text = z.string().min(1);

// ---------------------------------------------------------------------------
// Conditions and effects
// ---------------------------------------------------------------------------

export const CompareOp = z.enum(["gte", "gt", "lte", "lt", "eq", "neq"]);
export type CompareOp = z.infer<typeof CompareOp>;

export type Condition =
  | { type: "var"; var: string; op: CompareOp; value: number }
  | { type: "flag"; flag: string; is?: boolean }
  | { type: "visited"; node: string }
  | { type: "all"; of: Condition[] }
  | { type: "any"; of: Condition[] }
  | { type: "not"; of: Condition };

export const Condition: z.ZodType<Condition> = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("var"), var: Id, op: CompareOp, value: z.int() }),
  /** `is` defaults to true. */
  z.strictObject({ type: z.literal("flag"), flag: Id, is: z.boolean().optional() }),
  z.strictObject({ type: z.literal("visited"), node: Id }),
  z.strictObject({
    type: z.literal("all"),
    get of() {
      return z.array(Condition).min(1);
    },
  }),
  z.strictObject({
    type: z.literal("any"),
    get of() {
      return z.array(Condition).min(1);
    },
  }),
  z.strictObject({
    type: z.literal("not"),
    get of() {
      return Condition;
    },
  }),
]);

/** Variable values are clamped to the variable's [min, max] after every effect. */
export const Effect = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("add"), var: Id, by: z.int() }),
  z.strictObject({ type: z.literal("set"), var: Id, to: z.int() }),
  /** `value` defaults to true. */
  z.strictObject({ type: z.literal("flag"), flag: Id, value: z.boolean().optional() }),
]);
export type Effect = z.infer<typeof Effect>;

/** Where an exit leads: a node id, or the first case whose condition holds. */
export const Goto = z.union([
  Id,
  z.strictObject({
    cases: z.array(z.strictObject({ when: Condition, to: Id })).min(1),
    else: Id,
  }),
]);
export type Goto = z.infer<typeof Goto>;

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

/** kesme, çözülme, kararma, flashback, şok */
export const Transition = z.enum(["cut", "dissolve", "fade", "flashback", "shock"]);
export type Transition = z.infer<typeof Transition>;

export const Fx = z.enum(["shake", "flash", "pulse", "glitch"]);
export type Fx = z.infer<typeof Fx>;

export const VoiceTag = z
  .string()
  .regex(/^\[[a-z][a-z' -]{1,30}\]( \[[a-z][a-z' -]{1,30}\])?$/, 'bir ya da iki İngilizce ses etiketi: "[whispers]", "[sighs] [hesitates]"');

const beatCommon = {
  /** Shown only when the condition holds: how the text remembers earlier choices. */
  when: Condition.optional(),
  fx: Fx.optional(),
  /** Switch to this shot of the node's visual plan when the beat starts. */
  shot: Id.optional(),
  voice: AssetId.optional(),
  /**
   * Delivery for voice models that read audio tags (ElevenLabs v3/v4): one or two English tags
   * such as "[whispers]" or "[sighs] [hesitates]", spoken before the text. Never shown.
   */
  voiceTag: VoiceTag.optional(),
};

export const Beat = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("narration"), text: Text, ...beatCommon }),
  z.strictObject({
    type: z.literal("line"),
    speaker: Id,
    text: Text,
    emotion: Text.optional(),
    /**
     * Lip-synced clip of the speaker saying this line, made from `shot`'s still and the line's
     * voice file. The player plays it (muted, the voice file speaks) while that shot is on.
     */
    lipsync: z.strictObject({ video: AssetId, shot: Id }).optional(),
    ...beatCommon,
  }),
]);
export type Beat = z.infer<typeof Beat>;

const exitCommon = {
  effects: z.array(Effect),
  next: Goto,
  transition: Transition.optional(),
  /** Immediate reaction, shown after the pick and before the transition. */
  outcome: z.array(Beat).optional(),
  /** Short "X bunu hatırlayacak" notice. */
  remember: Text.optional(),
};

export const ChoiceOption = z.strictObject({
  id: Id,
  text: Text,
  /** Locked (shown but not selectable) while the condition is false. */
  requires: Condition.optional(),
  lockedHint: Text.optional(),
  /** Never listed; reachable only as the timer's `onTimeout` target. */
  hidden: z.boolean().optional(),
  ...exitCommon,
});
export type ChoiceOption = z.infer<typeof ChoiceOption>;

/** A branch the interpreter agent may map the player's free text onto. */
export const Intent = z.strictObject({
  id: Id,
  description: Text,
  examples: z.array(Text).optional(),
  /** Single-word stems that point to this intent on their own; matched in the browser with the examples. */
  keywords: z.array(Text).optional(),
  ...exitCommon,
});
export type Intent = z.infer<typeof Intent>;

export const Spot = z.strictObject({
  id: Id,
  label: Text,
  requires: Condition.optional(),
  beats: z.array(Beat).min(1),
  effects: z.array(Effect),
});
export type Spot = z.infer<typeof Spot>;

export const Interaction = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("choice"),
    prompt: Text.optional(),
    /** 2 to 4 listed options, plus at most one hidden timeout option. */
    options: z.array(ChoiceOption).min(2).max(5),
    timer: z.strictObject({ seconds: z.int().min(3).max(60), onTimeout: Id }).optional(),
  }),
  z.strictObject({
    type: z.literal("freeText"),
    prompt: Text,
    placeholder: Text.optional(),
    intents: z.array(Intent).min(2).max(4),
    /** Used when the text matches no intent. */
    fallback: Id,
    /**
     * Sample answers that fit no intent (off topic, nonsense, attempts to break the game). Written
     * at build time with the intents' examples; text close to these goes to the fallback and is
     * never quoted back.
     */
    rejects: z.array(Text).optional(),
  }),
  z.strictObject({
    type: z.literal("explore"),
    prompt: Text.optional(),
    /** Each spot can be examined once, in any order, before leaving. */
    spots: z.array(Spot).min(2).max(6),
    exit: z.strictObject({ text: Text, next: Goto, transition: Transition.optional() }),
  }),
  z.strictObject({
    type: z.literal("continue"),
    text: Text.optional(),
    next: Goto,
    transition: Transition.optional(),
  }),
]);
export type Interaction = z.infer<typeof Interaction>;

// ---------------------------------------------------------------------------
// Presentation (provisional until the pilot)
// ---------------------------------------------------------------------------

/**
 * Real-time stage: the player draws every location and character with Three.js
 * from these specs, so a game is playable before a single image is generated.
 * Generated images (`Shot.asset`) and audio files replace the drawn version
 * wherever they exist.
 */
export const Color = z.string().regex(/^#[0-9a-f]{6}$/, "renk #rrggbb biçiminde, küçük harfle olmalı");

export const PropKind = z.enum([
  "tree", "pine", "bush", "rock", "mountain", "cliff",
  "house", "building", "tower", "ruin", "wall", "fence", "door", "window", "arch", "column",
  "lamp", "bench", "table", "chair", "bed", "shelf", "crate", "barrel", "statue",
  "car", "boat", "balloon", "tent", "fire", "pier", "bridge", "well", "screen", "desk",
]);
export type PropKind = z.infer<typeof PropKind>;

export const StageSet = z.strictObject({
  kind: z.enum(["indoor", "outdoor"]),
  terrain: z.enum(["grass", "sand", "snow", "rock", "dirt", "street", "floor", "deck", "water"]),
  sky: z.strictObject({ top: Color, bottom: Color }),
  fog: z.strictObject({ color: Color, density: z.number().min(0).max(1) }),
  light: z.strictObject({
    color: Color,
    intensity: z.number().min(0).max(3),
    from: z.enum(["above", "left", "right", "behind", "front", "low"]),
  }),
  ambient: Color,
  props: z
    .array(
      z.strictObject({
        kind: PropKind,
        count: z.int().min(1).max(30),
        color: Color.optional(),
        /** near: beside the characters; around: ring; far: horizon; line: a row across. */
        place: z.enum(["near", "around", "far", "line"]),
      }),
    )
    .max(12),
  weather: z.enum(["none", "rain", "snow", "dust", "embers", "stars", "fireflies", "mist"]),
});
export type StageSet = z.infer<typeof StageSet>;

/** A stylised figure; the image pipeline uses `appearance` instead. */
export const Look = z.strictObject({
  skin: Color,
  hair: Color,
  hairStyle: z.enum(["short", "long", "bald", "bun", "curly", "hat", "hood"]),
  top: Color,
  bottom: Color,
  accent: Color,
  build: z.enum(["slim", "average", "broad"]),
  height: z.enum(["short", "average", "tall"]),
  accessory: z.enum(["none", "glasses", "scarf", "bag", "cap", "beard", "cane", "coat"]),
});
export type Look = z.infer<typeof Look>;

export const Soundscape = z.enum([
  "wind", "rain", "sea", "river", "city", "crowd", "forest", "night", "room", "machine", "fire", "storm", "silence",
]);
export type Soundscape = z.infer<typeof Soundscape>;

export const MusicKind = z.enum(["none", "calm", "tense", "dark", "sad", "hopeful", "mystery", "action", "wonder"]);
export type MusicKind = z.infer<typeof MusicKind>;

export const SfxKind = z.enum([
  "impact", "door", "footsteps", "heartbeat", "whoosh", "glass", "bell", "thunder", "phone",
  "click", "alarm", "paper", "engine", "burner", "splash", "crowd_gasp", "shot", "wind_gust",
]);
export type SfxKind = z.infer<typeof SfxKind>;

export const Shot = z.strictObject({
  id: Id,
  description: Text,
  characters: z.array(Id).optional(),
  framing: z.enum(["wide", "medium", "close", "detail", "pov"]).optional(),
  motion: z.enum(["static", "subtle", "full"]).optional(),
  /** Image-generation prompt (English works best for most models). */
  prompt: Text.optional(),
  /**
   * Image-to-video prompt in English, one flowing paragraph: how the camera moves (or that it
   * stays still), what changes in the frame in order, and what is heard (specific ambient
   * sounds, no speech, no music). The still (`asset`) is the first frame; without this the
   * pipeline derives a prompt from `prompt` and `motion`.
   */
  motionPrompt: Text.optional(),
  asset: AssetId.optional(),
  /**
   * A clip made from `asset`, about as long as the shot stays on (at most 10 s). It may carry
   * its own ambient sound (footsteps, wind), which the player mixes quietly under the voice.
   */
  video: AssetId.optional(),
  /**
   * Where the subtitles sit across the bottom while this shot is on: away from
   * the subject and the detail that matters. Absent: centre.
   */
  captionAlign: z.enum(["sol", "orta", "sag"]).optional(),
});
export type Shot = z.infer<typeof Shot>;

export const VisualPlan = z.strictObject({
  shots: z.array(Shot).min(1),
  /** Characters heard but not seen in this scene (on the phone, behind a door): their lines need no picture of them. */
  offscreen: z.array(Id).optional(),
});
export type VisualPlan = z.infer<typeof VisualPlan>;

export const AudioPlan = z.strictObject({
  ambience: AssetId.optional(),
  music: z
    .strictObject({
      mood: Text,
      kind: MusicKind.optional(),
      intensity: z.int().min(1).max(5).optional(),
      asset: AssetId.optional(),
    })
    .optional(),
  sfx: z
    .array(
      z.strictObject({
        id: Id,
        description: Text,
        kind: SfxKind.optional(),
        atBeat: z.int().min(0).optional(),
        asset: AssetId.optional(),
      }),
    )
    .optional(),
});
export type AudioPlan = z.infer<typeof AudioPlan>;

export const Asset = z.strictObject({
  kind: z.enum(["image", "video", "audio", "font"]),
  src: Text,
  durationMs: z.int().min(0).optional(),
  hash: Text.optional(),
});
export type Asset = z.infer<typeof Asset>;

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

const nodeCommon = {
  id: Id,
  title: Text,
  /** One-line beat-sheet summary from the structure stage. */
  summary: Text.optional(),
  /**
   * Who the player character meets in this scene, seen or only heard (structure stage; without the
   * player character). Empty: the player character is alone. The writer gives these people lines.
   */
  cast: z.array(Id).optional(),
  /** May be empty in a skeleton; KK 3 requires content in a finished game. */
  beats: z.array(Beat),
  onEnter: z.array(Effect).optional(),
  visual: VisualPlan.optional(),
  audio: AudioPlan.optional(),
  /**
   * Free-text nodes whose answer this node's text quotes back with
   * `{soz.<node>|fallback}`. Set by the structure stage; the writer fulfils it.
   */
  quotes: z.array(Id).optional(),
};

export const SceneNode = z.strictObject({
  type: z.literal("scene"),
  ...nodeCommon,
  act: z.int().min(1).max(3),
  location: Id,
  time: Text.optional(),
  tension: z.int().min(1).max(5),
  interaction: Interaction,
});
export type SceneNode = z.infer<typeof SceneNode>;

export const EndingNode = z.strictObject({
  type: z.literal("ending"),
  ...nodeCommon,
  /** `mid` endings send the player back to the `returnTo` checkpoint. */
  ending: z.enum(["main", "mid"]),
  returnTo: Id.optional(),
  location: Id.optional(),
});
export type EndingNode = z.infer<typeof EndingNode>;

export const GameNode = z.discriminatedUnion("type", [SceneNode, EndingNode]);
export type GameNode = z.infer<typeof GameNode>;

// ---------------------------------------------------------------------------
// World, state and the game itself
// ---------------------------------------------------------------------------

export const Character = z.strictObject({
  id: Id,
  name: Text,
  role: Text,
  description: Text,
  /** Fixed, concrete look: the reference for every generated image. */
  appearance: Text,
  speechStyle: Text,
  voice: z
    .strictObject({
      profile: Text,
      description: Text.optional(),
      /** Browser and local TTS: pitch 0-2 (1 normal), rate 0.5-2 (1 normal). */
      tts: z.strictObject({ pitch: z.number().min(0).max(2), rate: z.number().min(0.5).max(2) }).optional(),
      /** Voice id at the TTS provider, once one is chosen. */
      providerVoice: Text.optional(),
      /** English voice-design prompt (age, timbre, accent, pace); a provider that designs voices makes one from it. */
      design: Text.optional(),
    })
    .optional(),
  look: Look.optional(),
  /** "voice": heard but never seen (on the phone, over a radio); no figure is drawn. */
  presence: z.enum(["body", "voice"]).optional(),
  /** English version of `appearance` for image models. */
  appearancePrompt: Text.optional(),
  /** Reference image for consistent generated images. */
  portrait: AssetId.optional(),
});
export type Character = z.infer<typeof Character>;

export const Location = z.strictObject({
  id: Id,
  name: Text,
  description: Text,
  visual: Text.optional(),
  /** English description of the place, the same in every image made there (see VisualGlobal). */
  visualPrompt: Text.optional(),
  ambience: Text.optional(),
  set: StageSet.optional(),
  soundscape: z.array(Soundscape).max(3).optional(),
});
export type Location = z.infer<typeof Location>;

export const VariableDef = z.strictObject({
  id: Id,
  label: Text,
  description: Text.optional(),
  min: z.int(),
  max: z.int(),
  initial: z.int(),
  hidden: z.boolean().optional(),
});
export type VariableDef = z.infer<typeof VariableDef>;

export const FlagDef = z.strictObject({ id: Id, label: Text, description: Text.optional() });
export type FlagDef = z.infer<typeof FlagDef>;

/** Shown after a main ending when its condition holds. */
export const Epilogue = z.strictObject({
  id: Id,
  title: Text,
  text: Text,
  when: Condition.optional(),
  character: Id.optional(),
});
export type Epilogue = z.infer<typeof Epilogue>;

export const CodexEntry = z.strictObject({
  id: Id,
  title: Text,
  category: z.enum(["character", "location", "clue", "lore"]),
  text: Text,
  /** Absent: available from the start. */
  unlock: Condition.optional(),
});
export type CodexEntry = z.infer<typeof CodexEntry>;

/**
 * A value the player gives on the start screen (their name, someone close to
 * them). Text refers to it as `{id}`, in bare form only. Values are presentation:
 * they never enter conditions or the state key, so KK 2 is unaffected.
 */
export const Slot = z.strictObject({
  id: Id,
  /** Short name of the value, e.g. "Adın". */
  label: Text,
  /** The question on the start screen. */
  prompt: Text,
  /** Used when the player leaves the field empty. */
  default: Text,
  maxLength: z.int().min(1).max(80),
});
export type Slot = z.infer<typeof Slot>;

export const Personal = z.strictObject({ slots: z.array(Slot).min(1).max(6) });
export type Personal = z.infer<typeof Personal>;

// ---------------------------------------------------------------------------
// Interface theme: how this game's subtitles and choices look
// ---------------------------------------------------------------------------

/** A Google Fonts family; `kitap kontrol arayuz` downloads it into the package. */
export const UiFont = z.strictObject({
  family: z.string().regex(/^[A-Za-z0-9 ]{2,40}$/, "Google Fonts aile adı: harf, rakam ve boşluk (ör. \"IBM Plex Mono\")"),
  /** What shows while the font loads, and if it could not be downloaded. */
  fallback: z.enum(["serif", "sans", "mono", "hand"]),
});
export type UiFont = z.infer<typeof UiFont>;

/** One downloaded font file: one face, one character subset. Written by `kitap kontrol arayuz`. */
export const UiFace = z.strictObject({
  family: Text,
  style: z.enum(["normal", "italic"]),
  weight: z.int().min(100).max(900),
  unicodeRange: z.string().regex(/^[uU]\+[0-9a-fA-F?\-]+(, *[uU]\+[0-9a-fA-F?\-]+)*$/),
  asset: AssetId,
});
export type UiFace = z.infer<typeof UiFace>;

/**
 * The choice box as an object from the story (a label on a cassette, a scrap
 * of a hand-drawn map), written as a recipe the player draws. The designer
 * agent composes it; it never writes CSS.
 */
export const ChoiceBox = z.strictObject({
  /** What the box is in the story, in Turkish, e.g. "babanın kaset etiketi". */
  object: Text,
  surface: z.enum(["kagit", "ekran", "cam", "metal", "kumas", "ahsap"]),
  /** Surface colour. */
  fill: Color,
  /** Text colour on the surface. */
  ink: Color,
  /** Marks and the option under the hand. */
  accent: Color,
  pattern: z.enum(["yok", "cizgili", "kareli", "noktali", "tarama", "gren"]),
  edge: z.enum(["duz", "yuvarlak", "yirtik", "pahli", "pul"]),
  /** bant and raptiye are alternatives: at most one of them. */
  extras: z.array(z.enum(["bant", "raptiye", "serit", "cerceve", "dikis"])).max(3),
  /** Band colours across the top, for `serit`. */
  stripe: z.array(Color).min(1).max(3).optional(),
  /** Corner marks of the options in order: numbers, letters, or the object's own (A1, K, KNL 1). */
  keys: z.union([z.enum(["sayi", "harf"]), z.array(z.string().min(1).max(6)).min(2).max(8)]),
  keyStyle: z.enum(["etiket", "daire", "tus", "damga", "sekme"]),
  /** A small drawing on the box (cassette reels, a compass rose): SVG in currentColor. */
  ornament: z
    .strictObject({
      svg: z.string().min(20).max(2400),
      /** don: parts with class="don" turn; nabiz: it pulses; salinim: it rocks. Only on the option under the hand. */
      motion: z.enum(["yok", "don", "nabiz", "salinim"]),
    })
    .optional(),
  /** Paper lying slightly crooked. */
  tilt: z.boolean(),
  /** The option under the hand: lifts, glows, gets underlined, or fills with the accent. */
  active: z.enum(["kalk", "parla", "alti-cizili", "dolgu"]),
  /** The head of the free-text box (e.g. "VERİCİ", "NOT"). */
  freeLabel: z.string().min(1).max(16).optional(),
});
export type ChoiceBox = z.infer<typeof ChoiceBox>;

export const UiTheme = z.strictObject({
  /** Subtitle colours: the dark of the scrim, the text, the marks. */
  palette: z.strictObject({ ink: Color, paper: Color, accent: Color }),
  /** text: subtitles; label: speaker names and small marks; box: the options. */
  fonts: z.strictObject({ text: UiFont, label: UiFont, box: UiFont }),
  /** sinema: centred film subtitles; kayit: a transcript, wide and even; anlati: book prose, left. */
  caption: z.enum(["sinema", "kayit", "anlati"]),
  /** How a line appears: letter by letter, word by word, or fading in whole. */
  reveal: z.enum(["harf", "kelime", "sol"]),
  /** Over the whole picture. */
  texture: z.enum(["yok", "gren", "tarama", "kagit"]),
  box: ChoiceBox,
  /** Downloaded font files; filled by the check, never by the agent. */
  faces: z.array(UiFace).optional(),
});
export type UiTheme = z.infer<typeof UiTheme>;

export const Meta = z.strictObject({
  id: Id,
  title: Text,
  tagline: Text,
  genre: Text,
  tone: Text,
  language: z.literal("tr"),
  estimatedMinutes: z.int().min(1).optional(),
  cover: AssetId.optional(),
  coverPrompt: Text.optional(),
  /** Location the player draws behind the title when there is no cover image. */
  coverLocation: Id.optional(),
  /** This game's own subtitles and choice boxes. Absent: the player's plain look. */
  ui: UiTheme.optional(),
  /** The narrator's designed voice, like a character's `voice.design`. */
  narratorVoice: z.strictObject({ design: Text }).optional(),
});
export type Meta = z.infer<typeof Meta>;

/**
 * Final summary and player profile, written at build time so nothing is generated during play.
 * The player picks the ending's text and the phrases of the variables that ended highest and
 * lowest; `{ad}`-style personal slots may appear in the texts.
 */
export const SummaryKit = z.strictObject({
  endings: z.array(z.strictObject({ ending: Id, text: Text })).min(1),
  variables: z
    .array(
      z.strictObject({
        id: Id,
        /** Second-person line for when the value ended high / low ("Kenan sana sonuna kadar güvendi."). */
        high: Text,
        low: Text,
        /** One- or two-word traits for the profile title ("Merhametli" / "tedbirsiz"). */
        highTrait: Text,
        lowTrait: Text,
      }),
    )
    .min(1),
});
export type SummaryKit = z.infer<typeof SummaryKit>;

export const Game = z.strictObject({
  $schema: z.string().optional(),
  schemaVersion: z.literal(SCHEMA_VERSION),
  meta: Meta,
  world: z.strictObject({
    characters: z.array(Character).min(1),
    locations: z.array(Location).min(1),
  }),
  state: z.strictObject({
    variables: z.array(VariableDef).min(1),
    flags: z.array(FlagDef),
  }),
  start: Id,
  nodes: z.array(GameNode).min(2),
  epilogues: z.array(Epilogue).optional(),
  codex: z.array(CodexEntry).optional(),
  personal: Personal.optional(),
  summary: SummaryKit.optional(),
  assets: z.record(AssetId, Asset).optional(),
});
export type Game = z.infer<typeof Game>;
