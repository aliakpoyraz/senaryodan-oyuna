import { cardEntries, ENDINGS, KK1_CRITERIA } from "./book";
import type { Brief, Card, KK1Rubric, Length, Request, Treatment, World } from "./book";

/** State conditions an ending may need on top of its final choice. */
export const MAX_ENDING_CONDITIONS = 2;
/** How far an ending threshold may sit from the variable's initial value: two +1 choices. */
export const MAX_THRESHOLD_DISTANCE = 2;

/** World size per length: what fits in 5-6 scenes is not what fits in 12-15. */
export const WORLD_SIZE: Record<Length, { characters: [number, number]; locations: [number, number]; variables: [number, number]; flags: [number, number]; secrets: number }> = {
  hizli: { characters: [2, 3], locations: [2, 4], variables: [1, 2], flags: [2, 3], secrets: 2 },
  tam: { characters: [3, 5], locations: [3, 6], variables: [2, 3], flags: [3, 5], secrets: 2 },
};

/**
 * "When none of the other endings happen": an ending written as the leftover of
 * a priority chain. Such an ending swallows most playthroughs.
 */
const CATCH_ALL = /hiçbiri|sağlanmamışsa|sağlanmadıysa|sağlanmazsa|gerçekleşmemişse|gerçekleşmediyse|gerçekleşmezse|tutmazsa|tutmadıysa|geri kalan (her|bütün)/i;

const norm = (text: string) => text.toLocaleLowerCase("tr").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The code half of world review: things a model is bad at counting. */
export function checkWorld(world: World, request: Request): string[] {
  const out: string[] = [];
  const all = [
    ...world.characters.map((c) => ["karakter", c.id] as const),
    ...world.locations.map((l) => ["mekân", l.id] as const),
    ...world.variables.map((v) => ["değişken", v.id] as const),
    ...world.flags.map((f) => ["bayrak", f.id] as const),
    ...world.endings.map((e) => ["son", e.id] as const),
  ];
  const seen = new Map<string, string>();
  for (const [kind, id] of all) {
    const before = seen.get(id);
    if (before) out.push(`"${id}" kimliği iki kez kullanılmış (${before} ve ${kind}). Her kimlik tek olmalı.`);
    seen.set(id, kind);
  }

  const players = world.characters.filter((c) => c.isPlayer);
  if (players.length !== 1) out.push(`Tam olarak bir oyuncu karakteri olmalı; şu an ${players.length} tane var.`);

  for (const v of world.variables) {
    if (v.min >= v.max) out.push(`"${v.id}" değişkeninde min (${v.min}) max'tan (${v.max}) küçük olmalı.`);
    else if (v.initial < v.min || v.initial > v.max)
      out.push(`"${v.id}" değişkeninin başlangıç değeri (${v.initial}) ${v.min}-${v.max} aralığının dışında.`);
  }

  // -- size ------------------------------------------------------------------
  const size = WORLD_SIZE[request.length];
  const count = (what: string, n: number, [lo, hi]: [number, number]) => {
    if (n < lo || n > hi) out.push(`"${request.length}" uzunlukta ${lo === hi ? lo : `${lo}-${hi}`} ${what} olur; şu an ${n}. Kısa oyunda fazlası oyuncuya tanıtılamaz, yarım kalır.`);
  };
  count("karakter", world.characters.length, size.characters);
  count("mekân", world.locations.length, size.locations);
  count("değişken", world.variables.length, size.variables);
  count("bayrak", world.flags.length, size.flags);
  const secrets = world.characters.filter((c) => c.secret?.trim());
  if (secrets.length > size.secrets)
    out.push(`${secrets.length} karakterin sırrı var (${secrets.map((c) => c.id).join(", ")}); en çok ${size.secrets} olur. Sırları en çok işe yarayan ${size.secrets} karakterde bırak.`);

  // -- endings -----------------------------------------------------------------
  const [lo, hi] = ENDINGS[request.length];
  if (world.endings.length < lo || world.endings.length > hi)
    out.push(`${lo}-${hi} ana son olmalı; şu an ${world.endings.length} tane var.`);

  const vars = new Map(world.variables.map((v) => [v.id, v]));
  const flags = new Set(world.flags.map((f) => f.id));
  const used = new Set<string>();
  const choices = new Map<string, string>();
  for (const ending of world.endings) {
    const where = `"${ending.id}" sonu`;
    if (ending.requires.length > MAX_ENDING_CONDITIONS)
      out.push(`${where} ${ending.requires.length} koşula bağlı; son seçimin yanında en çok ${MAX_ENDING_CONDITIONS} koşul olur. Sonu asıl 3. perdedeki seçim belirlesin; koşulları azalt.`);
    if (CATCH_ALL.test(ending.condition))
      out.push(`${where} "öteki sonlar olmazsa" diye tanımlanmış; böyle bir son oynanışların çoğunu yutar. Her son kendi son seçimiyle açılsın, başka sonların koşuluna dayanmasın.`);
    const key = norm(ending.choice);
    const twin = choices.get(key);
    if (twin) out.push(`${where} ile "${twin}" sonu aynı son seçime bağlı ("${ending.choice}"). 3. perdenin seçenekleri sonlarla bire bir eşleşmeli.`);
    else choices.set(key, ending.id);

    for (const r of ending.requires) {
      if (r.type === "flag") {
        if (flags.has(r.flag)) used.add(r.flag);
        else out.push(`${where} tanımlı olmayan "${r.flag}" bayrağına dayanıyor.`);
        continue;
      }
      const v = vars.get(r.var);
      if (!v) {
        out.push(`${where} tanımlı olmayan "${r.var}" değişkenine dayanıyor.`);
        continue;
      }
      used.add(v.id);
      if (r.value < v.min || r.value > v.max) {
        out.push(`${where}: "${v.id}" eşiği (${r.value}) ${v.min}-${v.max} aralığının dışında.`);
        continue;
      }
      const distance = r.op === "gte" ? r.value - v.initial : v.initial - r.value;
      if (distance > MAX_THRESHOLD_DISTANCE)
        out.push(`${where}: "${v.id}" ${r.op === "gte" ? "en az" : "en çok"} ${r.value} isteniyor ama başlangıç değeri ${v.initial}; aradaki fark ${distance}. Eşik başlangıca en çok ${MAX_THRESHOLD_DISTANCE} uzak olmalı (iki seçimde varılabilsin).`);
    }
  }
  for (const v of world.variables) {
    if (!used.has(v.id)) out.push(`"${v.id}" değişkeni hiçbir sonun koşulunda yok; ya bir sona bağla ya da kaldır.`);
  }

  out.push(...checkWorldCard(world, request.kart));
  return out;
}

/** K1: the companion becomes a character, the place a location, the name the player. */
function checkWorldCard(world: World, card: Card | undefined): string[] {
  const out: string[] = [];
  const marked = (field: "ad" | "yoldas") => world.characters.filter((c) => c.kart === field);
  const player = world.characters.find((c) => c.isPlayer);
  const places = world.locations.filter((l) => l.kart === "yer");

  if (card?.ad) {
    if (!player || player.kart !== "ad") out.push(`Oyuncu kartında ad var ("${card.ad}"); oyuncu karakterine kart: "ad" yaz ve adını karttaki gibi kullan.`);
  }
  for (const c of marked("ad")) if (!c.isPlayer) out.push(`"${c.id}" kart: "ad" taşıyor ama oyuncu karakteri değil; "ad" yalnızca oyuncu karakterine yazılır.`);
  if (!card?.ad && marked("ad").length) out.push(`Oyuncu kartında ad yok; kart: "ad" alanını kaldır.`);

  const companions = marked("yoldas");
  if (card?.yoldas && companions.length !== 1) out.push(`Oyuncu kartındaki yoldaş ("${card.yoldas}") tam olarak bir karaktere dönüşmeli (kart: "yoldas"); şu an ${companions.length}.`);
  for (const c of companions) if (c.isPlayer) out.push(`Yoldaş oyuncu karakterinin kendisi olamaz: "${c.id}".`);
  if (!card?.yoldas && companions.length) out.push(`Oyuncu kartında yoldaş yok; kart: "yoldas" alanını kaldır.`);

  if (card?.yer && places.length !== 1) out.push(`Oyuncu kartındaki yer ("${card.yer}") tam olarak bir mekâna dönüşmeli (kart: "yer"); şu an ${places.length}.`);
  if (!card?.yer && places.length) out.push(`Oyuncu kartında yer yok; kart: "yer" alanını kaldır.`);
  return out;
}

/** Non-blocking notes on a world: names the last runs already used. */
export function worldWarnings(world: World, request: Request): string[] {
  const avoid = new Set((request.kacinilacak?.adlar ?? []).map((a) => a.toLocaleLowerCase("tr")));
  // A name the user or their card asked for is theirs to keep.
  const own = norm(`${request.idea} ${cardEntries(request.kart).map(([, v]) => v).join(" ")}`).split(" ");
  const out: string[] = [];
  for (const c of world.characters) {
    const repeated = nameTokens(c.name).filter((t) => avoid.has(t.toLocaleLowerCase("tr")) && !own.includes(t.toLocaleLowerCase("tr")));
    if (repeated.length) out.push(`uyarı: "${c.id}" karakterinin adı (${repeated.join(", ")}) son koşularda da kullanıldı; başka bir ad seç.`);
  }
  return out;
}

/** Titles and forms of address, not names. */
const TITLES = new Set(["bey", "hanım", "usta", "efendi", "ağa", "paşa", "hoca", "abla", "abi", "ağabey", "amca", "dayı", "teyze", "hala", "dede", "nine", "doktor", "komiser", "başkomiser", "çavuş", "başçavuş", "kaptan", "reis", "müdür", "hakim", "savcı", "avukat"]);

/** The capitalised words of a name: "Kerem Aydın (kendini Selim olarak tanıtıyor)" → Kerem, Aydın, Selim. */
export function nameTokens(name: string): string[] {
  return name
    .split(/[^\p{L}]+/u)
    .filter((t) => t.length >= 3 && t[0] === t[0]!.toLocaleUpperCase("tr") && t[0] !== t[0]!.toLocaleLowerCase("tr"))
    .filter((t) => !TITLES.has(t.toLocaleLowerCase("tr")));
}

export function checkTreatment(treatment: Treatment, world: World, card?: Card): string[] {
  const out: string[] = [];
  const acts = treatment.acts.map((a) => a.act).join(",");
  if (acts !== "1,2,3") out.push(`Perdeler 1, 2, 3 sırasıyla yazılmalı; şu an: ${acts}.`);
  for (const act of treatment.acts) {
    if (act.act === 3) continue;
    if (!act.ifA?.trim() || !act.ifB?.trim())
      out.push(`${act.act}. perdede ifA ve ifB ikisi de yazılmalı: ikilemin iki tarafı da oynanabilir bir sonraki perdeye götürür.`);
  }

  const planned = new Set(world.endings.map((e) => e.id));
  const written = new Set(treatment.endings.map((e) => e.id));
  for (const id of planned) if (!written.has(id)) out.push(`Dünyadaki "${id}" sonu için özet yok.`);
  for (const id of written) if (!planned.has(id)) out.push(`"${id}" sonu dünyada tanımlı değil; yalnızca dünyadaki son kimliklerini kullan.`);

  const characters = new Set(world.characters.map((c) => c.id));
  for (const arc of treatment.arcs) {
    if (!characters.has(arc.character)) out.push(`"${arc.character}" diye bir karakter yok; yay yalnızca dünyadaki karakterler için yazılır.`);
  }
  if (treatment.tagline.length > 120) out.push(`Tanıtım cümlesi ${treatment.tagline.length} karakter; en çok 120 olmalı.`);
  out.push(...checkTreatmentCard(treatment, card));
  return out;
}

/** K1, code half of KK 1: every filled card field is tied to at least one scene. */
export function checkTreatmentCard(treatment: Treatment, card: Card | undefined): string[] {
  const out: string[] = [];
  const filled = new Map(cardEntries(card));
  const linked = treatment.kisisel ?? [];
  for (const [field, value] of filled) {
    const entry = linked.find((k) => k.alan === field);
    if (!entry) out.push(`Oyuncu kartındaki "${field}" (${value}) tretmanda hiçbir sahneye bağlanmamış; kisisel listesine bir kayıt ve en az bir sahne ekle.`);
  }
  for (const entry of linked) {
    if (!filled.has(entry.alan)) out.push(`kisisel listesinde "${entry.alan}" var ama oyuncu kartında bu alan boş; kaydı kaldır.`);
  }
  const fields = linked.map((k) => k.alan);
  for (const f of new Set(fields)) if (fields.filter((x) => x === f).length > 1) out.push(`kisisel listesinde "${f}" iki kez geçiyor; tek kayıtta birleştir.`);
  return out;
}

/** The guard must keep the card as the player wrote it, and say how each field could be used. */
export function checkBriefCard(brief: Brief, card: Card | undefined): string[] {
  const out: string[] = [];
  const filled = cardEntries(card);
  const given = brief.kart ?? [];
  if (filled.length === 0) {
    if (given.length) out.push("istek.json'da oyuncu kartı yok; fikir.json'daki kart alanını kaldır.");
    return out;
  }
  for (const [field, value] of filled) {
    const entry = given.find((k) => k.alan === field);
    if (!entry) out.push(`Oyuncu kartının "${field}" alanı (${value}) fikir.json'da yok; her dolu alan için bir kayıt yaz.`);
    else if (entry.deger !== value) out.push(`Kartın "${field}" değeri değiştirilmiş ("${entry.deger}"); oyuncunun yazdığı gibi kalmalı: "${value}". Uygunsuzsa fikri reddet.`);
  }
  for (const entry of given) if (!filled.some(([f]) => f === entry.alan)) out.push(`Kartta "${entry.alan}" alanı boş; fikir.json'dan kaldır.`);
  return out;
}

/** KK 1 must quote the treatment word for word; a quote that is not in it was not read. */
export function checkKK1Quotes(rubric: KK1Rubric, treatment: Treatment): string[] {
  const flat = (text: string) => text.toLocaleLowerCase("tr").replace(/[\s"'“”‘’«».,;:!?…()-]+/g, " ").trim();
  const source = flat(JSON.stringify(Object.values(treatment).flat(3)).replace(/\\"/g, '"'));
  return KK1_CRITERIA.flatMap((k) => {
    const quote = flat(rubric.quotes[k]);
    if (quote.length < 12) return [`quotes.${k}: alıntı çok kısa; puanın dayandığı tretman cümlesini yaz.`];
    return source.includes(quote) ? [] : [`quotes.${k}: "${rubric.quotes[k].slice(0, 80)}" tretmanda geçmiyor; alıntıyı tretmandan kelimesi kelimesine kopyala.`];
  });
}

/**
 * Mean of the seven scores passes at 4 with nothing below 3; plausibility
 * (tutarlilik) and branching (dallanma) must each reach 4 on their own.
 */
export function kk1Passed(rubric: KK1Rubric): { passed: boolean; mean: number } {
  const scores = KK1_CRITERIA.map((k) => rubric.scores[k]);
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const passed = mean >= 4 && Math.min(...scores) >= 3 && rubric.scores.tutarlilik >= 4 && rubric.scores.dallanma >= 4;
  return { passed, mean };
}

/**
 * Brand and product names that image models draw as real logos. Only names that are not
 * ordinary words are listed, so a "monster" in a horror story or an "apple" on a table passes.
 */
/**
 * Only names that are not also everyday words: "steam" (a steamer's steam), "puma" (the animal),
 * "sprite", "converse", "supreme" and "Efes" (Ephesus) are left out, since a prompt uses them
 * innocently far more often than as brands.
 */
export const BRAND_NAMES = [
  "coca-cola", "coca cola", "pepsi", "red bull", "monster energy", "fanta", "nescafe", "nescafé", "starbucks",
  "mcdonald's", "mcdonalds", "burger king", "kfc", "heineken", "ülker", "marlboro",
  "nike", "adidas",
  "iphone", "ipad", "macbook", "airpods", "samsung", "playstation", "ps5", "xbox", "nintendo", "razer", "logitech", "alienware", "steelseries", "hyperx",
  "discord", "twitch", "youtube", "instagram", "tiktok", "whatsapp", "facebook", "spotify", "netflix",
  "valorant", "league of legends", "minecraft", "fortnite", "counter-strike", "turkcell", "vodafone", "migros",
];

/** Brand names found in an image or video prompt, in the order of BRAND_NAMES. */
export function brandMentions(text: string): string[] {
  const lower = text.toLowerCase();
  return BRAND_NAMES.filter((b) => new RegExp(`(^|[^\\p{L}\\p{N}])${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(lower));
}
