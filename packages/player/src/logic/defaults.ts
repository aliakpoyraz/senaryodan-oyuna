import type { Character, Location, Look, MusicKind, PropKind, SfxKind, Soundscape, StageSet } from "@oyun/schema";
import { fold, hashStr, hsl, mix, pick, rng } from "./hash";

/**
 * Presentation defaults. A game may arrive without `set`, `look`, `soundscape`
 * or `voice.tts`; the player then derives them from ids and descriptive text,
 * deterministically, so the same game always looks and sounds the same.
 */

type Place = StageSet["props"][number]["place"];

function has(text: string, ...keys: string[]): boolean {
  return keys.some((key) => new RegExp(`(^|[^a-z])${key}`).test(text));
}

export interface SetContext {
  /** Clock times of the nodes played here ("23.40"); used to tell night from day. */
  times?: readonly string[];
}

function locationText(location: Location): string {
  return fold([location.name, location.description, location.visual ?? "", location.ambience ?? ""].join(" "));
}

function isNight(text: string, times: readonly string[]): boolean {
  if (has(text, "gece", "karanlik", "ay isig", "yildiz", "geceyarisi", "zifiri")) return true;
  for (const t of times) {
    const m = /(\d{1,2})[.:](\d{2})/.exec(t);
    if (m) {
      const h = Number(m[1]);
      if (h >= 20 || h < 6) return true;
    }
    if (has(fold(t), "gece", "aksam")) return true;
  }
  return false;
}

const PROP_RULES: { keys: string[]; kind: PropKind; count: number; place: Place; indoor?: boolean; outdoor?: boolean }[] = [
  { keys: ["iskele", "rampa", "rihtim"], kind: "pier", count: 1, place: "near", outdoor: true },
  { keys: ["vapur", "gemi", "feribot"], kind: "boat", count: 1, place: "far", outdoor: true },
  { keys: ["tekne", "sandal", "kayik"], kind: "boat", count: 3, place: "around", outdoor: true },
  { keys: ["turnike", "kupeste", "korkuluk", "cit", "parmaklik"], kind: "fence", count: 3, place: "line" },
  { keys: ["sodyum", "lamba", "fener", "isiklar", "floresan", "avize"], kind: "lamp", count: 4, place: "line" },
  { keys: ["sira", "bank"], kind: "bench", count: 4, place: "line" },
  { keys: ["koltuk", "sandalye", "tabure"], kind: "chair", count: 8, place: "line" },
  { keys: ["masa", "tezgah", "cay ocag"], kind: "table", count: 2, place: "near" },
  { keys: ["kapi"], kind: "door", count: 1, place: "far" },
  { keys: ["pencere", "camlar", "vitrin"], kind: "window", count: 4, place: "line", indoor: true },
  { keys: ["kopru"], kind: "bridge", count: 1, place: "far", outdoor: true },
  { keys: ["kule", "minare", "galata"], kind: "tower", count: 1, place: "far", outdoor: true },
  { keys: ["evler", "ev ", "kulube", "koy "], kind: "house", count: 4, place: "around", outdoor: true },
  { keys: ["bina", "apartman", "siluet", "kiyi", "sehir", "plaza", "galata"], kind: "building", count: 12, place: "far", outdoor: true },
  { keys: ["harabe", "yikik", "kalinti"], kind: "ruin", count: 3, place: "around" },
  { keys: ["duvar", "sur "], kind: "wall", count: 2, place: "line" },
  { keys: ["cam agac", "cam orman", "kozalak"], kind: "pine", count: 14, place: "around", outdoor: true },
  { keys: ["agac", "orman", "park", "bahce"], kind: "tree", count: 12, place: "around", outdoor: true },
  { keys: ["cali", "funda"], kind: "bush", count: 6, place: "around", outdoor: true },
  { keys: ["kaya", "tas "], kind: "rock", count: 5, place: "around", outdoor: true },
  { keys: ["dag", "tepe"], kind: "mountain", count: 3, place: "far", outdoor: true },
  { keys: ["ucurum", "yamac"], kind: "cliff", count: 2, place: "far", outdoor: true },
  { keys: ["heykel", "anit"], kind: "statue", count: 1, place: "near" },
  { keys: ["sandik", "kasa", "koli", "kutu"], kind: "crate", count: 4, place: "near" },
  { keys: ["fici", "varil"], kind: "barrel", count: 3, place: "near" },
  { keys: ["cadir", "kamp"], kind: "tent", count: 3, place: "around", outdoor: true },
  { keys: ["ates", "kamp ates", "somine", "ocak"], kind: "fire", count: 1, place: "near" },
  { keys: ["kuyu"], kind: "well", count: 1, place: "near", outdoor: true },
  { keys: ["ekran", "monitor", "televizyon"], kind: "screen", count: 2, place: "near" },
  { keys: ["buro", "ofis", "calisma masa", "yazihane", "gazete"], kind: "desk", count: 3, place: "line", indoor: true },
  { keys: ["raf", "kitap", "kutuphane", "arsiv"], kind: "shelf", count: 4, place: "line", indoor: true },
  { keys: ["yatak", "ranza"], kind: "bed", count: 1, place: "near", indoor: true },
  { keys: ["balon"], kind: "balloon", count: 2, place: "far", outdoor: true },
  { keys: ["araba", "taksi", "otomobil", "minibus", "kamyon"], kind: "car", count: 3, place: "around", outdoor: true },
  { keys: ["sutun", "kolon"], kind: "column", count: 4, place: "line" },
  { keys: ["kemer", "tak "], kind: "arch", count: 1, place: "near" },
];

export function deriveSet(location: Location, ctx: SetContext = {}): StageSet {
  const text = ` ${locationText(location)} `;
  const seed = hashStr(location.id);
  const r = rng(seed);
  const hue = r();

  const indoor = has(
    text,
    "salon", "oda", "ofis", "buro", "koridor", "mutfak", "kafe", "restoran", "kutuphane", "hastane", "sinif",
    "depo", "mahzen", "kabin", "kapali", "ic ", "icer", "dukkan", "magaza", "laboratuvar", "bodrum", "ev ici", "yazihane",
  );
  const night = isNight(text, ctx.times ?? []);
  const dusk = !night && has(text, "aksam", "gun bat", "alacakaranlik", "safak");
  const wet = has(text, "yagmur", "islak", "saganak", "firtina", "sirilsiklam");
  const snowy = has(text, "kar ", "karli", "buz", "kis ");
  const seaside = has(text, "deniz", "vapur", "iskele", "sahil", "liman", "bogaz", "dalga", "guverte", "gemi", "tekne", "rihtim");

  let terrain: StageSet["terrain"];
  if (indoor) terrain = "floor";
  else if (has(text, "guverte")) terrain = "deck";
  else if (snowy) terrain = "snow";
  else if (has(text, "kum", "col", "plaj")) terrain = "sand";
  else if (has(text, "orman", "cayir", "bahce", "park", "cimen", "tarla")) terrain = "grass";
  else if (has(text, "dag", "kaya", "magara", "ucurum")) terrain = "rock";
  else if (has(text, "sokak", "cadde", "meydan", "iskele", "beton", "kaldirim", "sehir", "liman", "istasyon", "rihtim", "asfalt")) terrain = "street";
  else if (has(text, "koy", "yol", "patika", "toprak")) terrain = "dirt";
  else if (seaside) terrain = "water";
  else terrain = pick(["grass", "dirt", "street"] as const, seed);

  // Light and sky.
  const sodium = has(text, "sodyum", "sari isik", "sari lamba", "turuncu isik");
  const fluorescent = has(text, "floresan", "neon", "beyaz isik");
  let sky: StageSet["sky"];
  let light: StageSet["light"];
  let ambient: string;
  let fogDensity: number;

  if (indoor) {
    const wall = hsl(hue, 0.12, night ? 0.16 : 0.3);
    sky = { top: mix(wall, "#000000", 0.45), bottom: wall };
    light = fluorescent
      ? { color: "#d6f2e4", intensity: 1.3, from: "above" }
      : { color: sodium ? "#ffb257" : "#ffd59a", intensity: 1.2, from: pick(["above", "left", "right"] as const, seed >> 3) };
    ambient = mix(wall, light.color, 0.25);
    fogDensity = 0.12;
  } else if (night) {
    const top = hsl(0.6 + hue * 0.08, 0.5, 0.04);
    const glow = seaside || has(text, "sehir", "kiyi", "isiklar") ? hsl(0.06, 0.35, 0.2) : hsl(0.62, 0.35, 0.13);
    sky = { top, bottom: glow };
    light = sodium
      ? { color: "#ffaa4c", intensity: 1.4, from: pick(["left", "right"] as const, seed) }
      : { color: "#9db5e0", intensity: 0.8, from: pick(["left", "right", "behind"] as const, seed) };
    ambient = hsl(0.62, 0.3, 0.12);
    fogDensity = wet ? 0.45 : 0.3;
  } else if (dusk) {
    sky = { top: hsl(0.68, 0.38, 0.22), bottom: hsl(0.05, 0.7, 0.6) };
    light = { color: "#ffb37a", intensity: 1.5, from: "low" };
    ambient = hsl(0.7, 0.25, 0.3);
    fogDensity = 0.2;
  } else if (wet) {
    sky = { top: hsl(0.58, 0.1, 0.32), bottom: hsl(0.58, 0.08, 0.62) };
    light = { color: "#dfe6ee", intensity: 1.0, from: "above" };
    ambient = hsl(0.58, 0.1, 0.45);
    fogDensity = 0.4;
  } else {
    sky = { top: hsl(0.58, 0.55, 0.55), bottom: hsl(0.55, 0.35, 0.86) };
    light = { color: "#fff1d6", intensity: 1.8, from: pick(["above", "left", "right"] as const, seed) };
    ambient = hsl(0.58, 0.3, 0.6);
    fogDensity = 0.12;
  }

  let weather: StageSet["weather"] = "none";
  if (!indoor && wet) weather = "rain";
  else if (!indoor && snowy) weather = "snow";
  else if (has(text, "ates bocek")) weather = "fireflies";
  else if (has(text, "yangin", "kor ", "kivilcim", "somine")) weather = "embers";
  else if (has(text, "sis", "pus")) weather = "mist";
  else if (has(text, "toz", "col", "kum firtina")) weather = "dust";
  else if (indoor && has(text, "eski", "terk", "tozlu", "buglu")) weather = "dust";
  else if (!indoor && night) weather = "stars";

  const props: StageSet["props"] = [];
  const seen = new Set<PropKind>();
  for (const rule of PROP_RULES) {
    if (props.length >= 10) break;
    if (seen.has(rule.kind)) continue;
    if (rule.indoor && !indoor) continue;
    if (rule.outdoor && indoor) continue;
    if (rule.kind === "boat" && terrain === "deck") continue;
    if (!has(text, ...rule.keys)) continue;
    seen.add(rule.kind);
    const color = rule.kind === "boat" && has(text, "beyaz") ? "#e7e4dc" : undefined;
    let place = rule.place;
    if (indoor && (rule.kind === "lamp" || rule.kind === "window")) place = "line";
    props.push({ kind: rule.kind, count: rule.count, place, ...(color ? { color } : {}) });
  }
  if (terrain === "deck" && !seen.has("fence")) props.push({ kind: "fence", count: 4, place: "line" });
  if (terrain === "deck" && !seen.has("building") && has(text, "kiyi", "isiklar", "sehir")) {
    props.push({ kind: "building", count: 14, place: "far" });
  }
  if (props.length === 0) {
    if (indoor) props.push({ kind: "table", count: 1, place: "near" }, { kind: "window", count: 3, place: "line" }, { kind: "shelf", count: 2, place: "line" });
    else if (terrain === "street") props.push({ kind: "lamp", count: 4, place: "line" }, { kind: "building", count: 12, place: "far" });
    else props.push({ kind: "tree", count: 10, place: "around" }, { kind: "rock", count: 4, place: "around" }, { kind: "mountain", count: 3, place: "far" });
  }

  return {
    kind: indoor ? "indoor" : "outdoor",
    terrain,
    sky,
    fog: { color: mix(sky.bottom, sky.top, 0.35), density: fogDensity },
    light,
    ambient,
    props: props.slice(0, 12),
    weather,
  };
}

export function resolveSet(location: Location, ctx?: SetContext): StageSet {
  return location.set ?? deriveSet(location, ctx);
}

// ---------------------------------------------------------------------------
// Characters
// ---------------------------------------------------------------------------

const COLOR_WORDS: [string, string][] = [
  ["lacivert", "#1f2a44"], ["haki", "#6b6a3f"], ["bordo", "#5c1a22"], ["kahverengi", "#5a3d2a"], ["kahve", "#5a3d2a"],
  ["siyah", "#1b1b1e"], ["beyaz", "#e3e1da"], ["kirmizi", "#8e2626"], ["mavi", "#2f5d8a"], ["yesil", "#2f5a3a"],
  ["bej", "#c3ab86"], ["krem", "#ded3bb"], ["sari", "#c9a13a"], ["turuncu", "#c46a2a"], ["mor", "#4c2f5e"],
  ["pembe", "#c77f94"], ["gri", "#6d6f73"], ["koyu renk", "#232428"], ["koyu", "#26272b"], ["acik renk", "#b9b4a8"],
];
const CLOTHES = ["mont", "yagmurluk", "palto", "ceket", "kazak", "gomlek", "tisort", "elbise", "hirka", "pardesu", "takim", "kaban", "yelek", "tulum", "cuppe", "onluk", "uniforma"];

function colorBefore(text: string, nouns: string[]): string | undefined {
  for (const noun of nouns) {
    const at = text.search(new RegExp(`(^|[^a-z])${noun}`));
    if (at < 0) continue;
    const before = text.slice(Math.max(0, at - 28), at);
    let best: { pos: number; color: string } | undefined;
    for (const [word, color] of COLOR_WORDS) {
      const pos = before.lastIndexOf(word);
      if (pos >= 0 && (!best || pos > best.pos)) best = { pos, color };
    }
    if (best) return best.color;
  }
  return undefined;
}

const SKINS = ["#e9c6a7", "#ddb08c", "#c99670", "#a86f4b", "#f1d5bd", "#7c5136"];
const HAIRS = ["#1c1512", "#2e2019", "#4a3222", "#3a2a22", "#151313"];
const TOPS = ["#3b4a5c", "#5b3b3b", "#3f5446", "#5a5146", "#2c3440", "#6a5a3c"];
const ACCENTS = ["#b8432f", "#d0a24a", "#3d7a8a", "#8a4e7a", "#c06a2b", "#5b7f3a"];

export function deriveLook(character: Character): Look {
  const text = ` ${fold(`${character.appearance} ${character.description}`)} `;
  const seed = hashStr(character.id);
  const r = rng(seed);

  const old = has(text, "elli", "altmis", "yetmis", "yasli", "ihtiyar");
  let hair = colorBefore(text, ["sac", "sakal"]) ?? pick(HAIRS, seed);
  if (has(text, "kir sac", "kir ", "kirlasmis", "ak sac", "beyaz sac")) hair = has(text, "beyaz sac", "ak sac") ? "#dcdad4" : "#8f8e8a";
  else if (has(text, "sarisin", "sari sac")) hair = "#cfae67";
  else if (has(text, "kizil")) hair = "#94401f";
  else if (has(text, "kumral")) hair = "#6b4a2e";
  else if (has(text, "koyu kahve")) hair = "#33221a";
  else if (old && !colorBefore(text, ["sac"])) hair = "#8f8e8a";

  let hairStyle: Look["hairStyle"];
  if (has(text, "kel", "dazlak")) hairStyle = "bald";
  else if (has(text, "sapka", "fotr", "kasket")) hairStyle = "hat";
  else if (has(text, "kapuson")) hairStyle = "hood";
  else if (has(text, "topuz", "at kuyrug")) hairStyle = "bun";
  else if (has(text, "kivircik", "bukle", "dalgali")) hairStyle = "curly";
  else if (has(text, "uzun sac", "omuz hizasinda", "omuzlarina", "belin")) hairStyle = "long";
  else if (has(text, "kisa", "kut", "tiras", "kesilmis")) hairStyle = "short";
  else hairStyle = r() < 0.5 ? "short" : "long";

  let accessory: Look["accessory"] = "none";
  if (has(text, "gozluk")) accessory = "glasses";
  else if (has(text, "atki", "sal ", "fular", "boyunluk")) accessory = "scarf";
  else if (has(text, "sakal")) accessory = "beard";
  else if (has(text, "palto", "yagmurluk", "pardesu", "kaban", "trenckot")) accessory = "coat";
  else if (has(text, "canta", "heybe")) accessory = "bag";
  else if (has(text, "bere", "kep")) accessory = "cap";
  else if (has(text, "baston")) accessory = "cane";

  const top = colorBefore(text, CLOTHES) ?? pick(TOPS, seed >> 4);
  const scarf = colorBefore(text, ["atki", "sal", "fular"]);
  const accent = scarf ?? colorBefore(text, ["canta", "kravat", "sapka", "bere"]) ?? pick(ACCENTS, seed >> 8);
  const bottom = colorBefore(text, ["pantolon", "etek", "kot"]) ?? (r() < 0.5 ? "#26282d" : "#2e3a52");

  const build: Look["build"] = has(text, "zayif", "ince", "narin", "cilimsiz")
    ? "slim"
    : has(text, "iri", "genis omuz", "yapili", "tombul", "sisman", "kilolu")
      ? "broad"
      : "average";
  const height: Look["height"] = has(text, "uzun boylu", "upuzun")
    ? "tall"
    : has(text, "kisa boylu", "ufak tefek", "minyon", "cocuk")
      ? "short"
      : has(text, "iri")
        ? "tall"
        : "average";

  return { skin: pick(SKINS, seed >> 12), hair, hairStyle, top, bottom, accent, build, height, accessory };
}

export function resolveLook(character: Character): Look {
  return character.look ?? deriveLook(character);
}

/** Characters present only as a voice (on the phone, over a radio): no figure on stage. */
export function isVoiceOnly(character: Character): boolean {
  if (character.presence) return character.presence === "voice";
  const text = fold(`${character.appearance} ${character.description} ${character.voice?.description ?? ""}`);
  return has(text, "yalnizca sesi", "sadece sesi", "telefon hattindan", "telsizden", "hoparlorden", "yalnizca ses");
}

export interface VoiceSettings {
  pitch: number;
  rate: number;
}

export function deriveVoice(character: Character, index: number): VoiceSettings {
  if (character.voice?.tts) return character.voice.tts;
  const text = fold(
    `${character.voice?.profile ?? ""} ${character.voice?.description ?? ""} ${character.description} ${character.appearance}`,
  ).replace(/_/g, " ");
  const male = has(text, "erkek", "adam", "bey ", "baba", "amca", "dede");
  const female = has(text, "kadin", "kiz", "hanim", "anne", "teyze", "nine");
  const spread = ((hashStr(character.id) % 7) - 3) * 0.025 + (index % 3) * 0.03;
  let pitch = male && !female ? 0.78 : female && !male ? 1.2 : 1.0;
  let rate = 1.0;
  pitch += spread;
  if (has(text, "tok", "kalin", "alcak", "boguk")) pitch -= 0.08;
  if (has(text, "ince", "keskin", "tiz")) pitch += 0.06;
  if (has(text, "yasli", "elli", "altmis", "orta yas")) rate -= 0.05;
  if (has(text, "kisik", "yorgun", "yavas", "acele etmeyen", "agir")) rate -= 0.08;
  if (has(text, "hizli", "aceleci", "telasli", "genc")) rate += 0.1;
  return {
    pitch: Math.round(Math.min(2, Math.max(0, pitch)) * 100) / 100,
    rate: Math.round(Math.min(2, Math.max(0.5, rate)) * 100) / 100,
  };
}

// ---------------------------------------------------------------------------
// Sound
// ---------------------------------------------------------------------------

export function deriveSoundscape(location: Location, set: StageSet): Soundscape[] {
  if (location.soundscape) return location.soundscape;
  const text = ` ${fold(`${locationText(location)} ${location.ambience ?? ""}`)} `;
  const out: Soundscape[] = [];
  const add = (s: Soundscape) => {
    if (!out.includes(s) && out.length < 3) out.push(s);
  };
  const outdoor = set.kind === "outdoor";
  if (has(text, "firtina")) add("storm");
  if (outdoor && (set.weather === "rain" || has(text, "yagmur"))) add("rain");
  if (outdoor && (set.terrain === "water" || set.terrain === "deck" || has(text, "deniz", "vapur", "iskele", "sahil", "liman", "dalga"))) add("sea");
  if (has(text, "motor", "makine", "fabrika", "sunucu", "jenerator", "vapur", "gemi")) add("machine");
  if (outdoor && (set.terrain === "deck" || has(text, "ruzgar", "tepe", "dag", "ucurum", "col"))) add("wind");
  if (has(text, "kalabalik", "yolcu", "pazar", "carsi", "meydan", "kafe", "restoran")) add("crowd");
  if (outdoor && has(text, "sehir", "sokak", "cadde", "trafik", "iskele")) add("city");
  if (has(text, "orman", "agac", "park", "bahce")) add("forest");
  if (has(text, "nehir", "dere", "irmak", "selale")) add("river");
  if (has(text, "ates", "somine", "ocak", "yangin")) add("fire");
  if (set.kind === "indoor") add("room");
  if (outdoor && out.length === 0) add(set.weather === "stars" ? "night" : "wind");
  return out;
}

const MOOD_WORDS: [string[], MusicKind][] = [
  [["gergin", "gerilim", "tedirgin", "kaygi", "endise", "panik"], "tense"],
  [["karanlik", "tehdit", "korku", "dehset", "ugursuz"], "dark"],
  [["huzun", "huzunlu", "keder", "yas ", "kayip", "ozlem", "aci"], "sad"],
  [["umut", "kurtulus", "zafer", "aydinlik", "ferah"], "hopeful"],
  [["gizem", "sir", "esrar", "merak", "ipucu"], "mystery"],
  [["kovalamaca", "aksiyon", "kacis", "catisma", "hiz"], "action"],
  [["huzur", "sakin", "dingin", "sessiz", "rahat"], "calm"],
  [["buyu", "hayret", "harika", "mucize", "ihtisam"], "wonder"],
];

export function deriveMusicKind(mood: string | undefined, tension: number, ending?: "main" | "mid"): MusicKind {
  if (mood) {
    const text = ` ${fold(mood)} `;
    for (const [keys, kind] of MOOD_WORDS) if (has(text, ...keys)) return kind;
  }
  if (ending === "mid") return "dark";
  if (ending === "main") return "sad";
  return (["calm", "mystery", "tense", "tense", "action"] as const)[Math.min(5, Math.max(1, tension)) - 1]!;
}

const SFX_WORDS: [string[], SfxKind][] = [
  [["kapi", "mentese"], "door"],
  [["adim", "ayak ses", "kosu"], "footsteps"],
  [["kalp", "nabiz"], "heartbeat"],
  [["telefon", "zil sesi", "titres"], "phone"],
  [["cam", "kirildi", "sise", "bardak"], "glass"],
  [["can ", "canlar", "zil", "duduk", "kilise"], "bell"],
  [["gok gurul", "yildirim", "simsek"], "thunder"],
  [["alarm", "siren"], "alarm"],
  [["kagit", "zarf", "sayfa", "dosya"], "paper"],
  [["motor", "makine", "pervane"], "engine"],
  [["silah", "kursun", "ates edil", "patla"], "shot"],
  [["su ", "sicra", "dalga", "suya"], "splash"],
  [["ruzgar"], "wind_gust"],
  [["kalabalik", "ciglik", "nefesler"], "crowd_gasp"],
  [["ocak", "brulor", "alev"], "burner"],
  [["darbe", "carpma", "dusus", "yumruk", "gumburt"], "impact"],
  [["tik", "tikirti", "klik", "kilit"], "click"],
];

export function deriveSfxKind(description: string): SfxKind {
  const text = ` ${fold(description)} `;
  for (const [keys, kind] of SFX_WORDS) if (has(text, ...keys)) return kind;
  return "whoosh";
}
