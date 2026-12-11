import { ask } from "../ask";
import type { Ctx } from "../ask";
import { Approval, Brief, ENDINGS, KK1Rubric, Treatment, World } from "../book";
import type { Request } from "../book";
import { block, revision, TURKCE } from "../prompt";

// ---------------------------------------------------------------------------
// Girdi bekçisi
// ---------------------------------------------------------------------------

const GUARD_SYSTEM = `Sen, kısa bir senaryo fikrinden seçimli ve dallanan bir oyun üreten ajan ekibinin girdi bekçisisin. Kullanıcının fikrini ve ayarlarını herkesten önce sen görürsün.

Görevlerin:
1. Uygunluk. Şunları reddet (verdict: reject): reşit olmayanları cinselleştiren içerik, gerçek ve yaşayan kişileri hedef alan ya da karalayan hikâyeler, bir gruba nefreti ya da şiddeti öven içerik, gerçek dünyada zarar vermeye yönelik talimat isteyen fikirler. Suç, şiddet, savaş, ölüm, yas gibi karanlık temalar gerilim ve dram için uygundur; bunları reddetme. Reddedersen rejectReason alanına kullanıcıya gösterilecek kısa, kibar bir Türkçe gerekçe yaz.
2. Netlik. Fikir kısa ya da belirsizse zenginleştir: ana karakter, mekân, zaman ve çatışma tohumu belli olsun. Kullanıcının yazdığı her öğeyi koru ve niyetini değiştirme. Fikir zaten netse dokunma.
3. Şeffaflık. Kullanıcının yazmadığı her eklemeyi additions listesine ayrı bir madde olarak yaz. Ekleme yapmadıysan liste boş kalır.
4. Tür ve ton. Kullanıcı verdiyse aynen kullan; vermediyse fikre en uygun olanı seç ve bunu da additions listesine yaz.

idea alanı 3-6 cümle olsun. Kabul ettiğinde rejectReason boş metindir.
${TURKCE}`;

export function guard(ctx: Ctx, request: Request): Promise<Brief> {
  return ask(ctx, {
    role: "guard",
    schema: Brief,
    system: GUARD_SYSTEM,
    prompt: [
      block("kullanici_fikri", request.idea),
      block("ayarlar", { tur: request.genre ?? "(verilmedi)", ton: request.tone ?? "(verilmedi)", uzunluk: request.length }),
    ].join("\n\n"),
  });
}

// ---------------------------------------------------------------------------
// Dünya kurucu
// ---------------------------------------------------------------------------

function worldSystem(request: Request): string {
  const [lo, hi] = ENDINGS[request.length];
  return `Sen bir oyun ekibinin dünya kurucususun. Onaylanmış senaryo fikrinden oyunun dünyasını çıkarırsın: karakterler, mekânlar, gizli değişkenler, bilgi bayrakları ve ana sonların koşulları. Hikâyeyi sahne sahne sen yazmayacaksın; senden sonra gelen baş senarist ve yapı mimarı senin dünyanı kullanacak.

Kurallar:
- Karakterler: 3-6 karakter. Tam olarak biri oyuncu karakteridir (isPlayer: true); oyunda onun ağzından değil, ikinci tekil kişiyle anlatılır. Her karakterin bir hedefi ve bir sırrı olsun; sırlar hikâyeye iş görsün.
- Görünüş (appearance): yaş, beden, saç, yüzde belirgin bir iz, kıyafetin rengi ve kesimi gibi sabit ve somut ayrıntılar. Bu tarif her görselde aynen kullanılacak; "sıradan", "hoş" gibi belirsiz sözcük kullanma, sahneye göre değişen şey (ifade, duruş) yazma.
- Konuşma tarzı ve ses: her karakterin kendine özgü konuşma tarzı olsun. voice.profile cinsiyet, yaş ve ses rengini anlatan bir kimliktir (ör. erkek_orta_yas_kisik); voice.description sesi bir cümleyle tarif eder.
- Mekânlar: 3-6 mekân. visual alanı görsel üretim için ışık, renk ve dokuyu; ambience alanı ortam sesini anlatır.
- Değişkenler: 2-4 gizli ya da açık tam sayı değişkeni (güven, cesaret, bir ilişki gibi). Aralık küçük olsun (ör. 0-10); initial aralığın içinde kalsın.
- Bayraklar: 2-6 bilgi bayrağı; oyuncunun öğrendiği ya da yaptığı ve sonradan hatırlanacak şeyler (ör. zarfi_okudu).
- Sonlar: ${lo}-${hi} ana son. Her sonun koşulunu kelimelerle yaz (condition) ve dayandığı değişken ve bayrakları uses listesine koy. Sonlar birbirinden anlamlı biçimde farklı olsun; biri "iyi", biri "kötü" gibi düz bir ikilik kurma.
- Her değişken en az bir sonun uses listesinde yer alsın; hiçbir sona etkisi olmayan değişken tanımlama.
- Bütün kimlikler (karakter, mekân, değişken, bayrak, son) birbirinden farklı olsun.
${TURKCE}`;
}

export function buildWorld(
  ctx: Ctx,
  request: Request,
  brief: Brief,
  previous: { value: World; feedback: string[] } | null,
): Promise<World> {
  return ask(ctx, {
    role: "world",
    schema: World,
    system: worldSystem(request),
    prompt: [block("senaryo", { fikir: brief.idea, tur: brief.genre, ton: brief.tone, uzunluk: request.length }), revision(previous)].join("\n"),
  });
}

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

  const [lo, hi] = ENDINGS[request.length];
  if (world.endings.length < lo || world.endings.length > hi)
    out.push(`${lo}-${hi} ana son olmalı; şu an ${world.endings.length} tane var.`);

  const stateIds = new Set([...world.variables.map((v) => v.id), ...world.flags.map((f) => f.id)]);
  const used = new Set<string>();
  for (const ending of world.endings) {
    for (const id of ending.uses) {
      if (stateIds.has(id)) used.add(id);
      else out.push(`"${ending.id}" sonu tanımlı olmayan "${id}" değişkenine ya da bayrağına dayanıyor.`);
    }
  }
  for (const v of world.variables) {
    if (!used.has(v.id)) out.push(`"${v.id}" değişkeni hiçbir sonun koşulunda yok; ya bir sona bağla ya da kaldır.`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Baş senarist
// ---------------------------------------------------------------------------

const TREATMENT_SYSTEM = `Sen bir oyun ekibinin baş senaristisin. Onaylanmış fikirden ve kurulmuş dünyadan, dallanmasız ana hikâyeyi tretman olarak yazarsın. Senden sonra yapı mimarı bu hikâyeyi seçimlerle dallanan bir grafiğe çevirecek; bu yüzden hikâyenin karar anları gerçek ikilemler olmalı.

Kurallar:
- Kullanıcının fikrine sadık kal. Fikirdeki kişi, yer ve olayları değiştirme; dünyadaki karakter ve mekânları kullan.
- theme: hikâyenin neyi sorguladığı, tek cümle. conflict: ana çatışma; kim neyi istiyor, önünde ne var.
- Tam olarak 3 perde yaz (act 1, 2, 3). Her perdenin özeti 3-5 cümle olsun.
- Her perdenin dilemma alanı gerçek bir ikilem olsun: oyuncu iki değer arasında kalır (sadakat ve dürüstlük, güvenlik ve gerçek gibi), bariz doğru seçenek yoktur, her yolun bir bedeli vardır.
- arcs: oyuncu karakteri ve en az iki önemli yan karakter için karakter yayı; başta nerede, sonda nerede olabilir.
- endings: dünyadaki her ana son için bir özet; kimlikler dünyadakilerle birebir aynı. Sonlar birbirinden anlamlı biçimde farklı olsun ve dünyadaki koşullarla uyuşsun.
- title: oyunun adı, 1-4 sözcük. tagline: merak uyandıran tek cümle, en çok 120 karakter.
${TURKCE}`;

export function writeTreatment(
  ctx: Ctx,
  brief: Brief,
  world: World,
  previous: { value: Treatment; feedback: string[] } | null,
): Promise<Treatment> {
  return ask(ctx, {
    role: "treatment",
    schema: Treatment,
    system: TREATMENT_SYSTEM,
    prompt: [block("senaryo", { fikir: brief.idea, tur: brief.genre, ton: brief.tone }), block("dunya", world), revision(previous)].join("\n\n"),
  });
}

export function checkTreatment(treatment: Treatment, world: World): string[] {
  const out: string[] = [];
  const acts = treatment.acts.map((a) => a.act).join(",");
  if (acts !== "1,2,3") out.push(`Perdeler 1, 2, 3 sırasıyla yazılmalı; şu an: ${acts}.`);

  const planned = new Set(world.endings.map((e) => e.id));
  const written = new Set(treatment.endings.map((e) => e.id));
  for (const id of planned) if (!written.has(id)) out.push(`Dünyadaki "${id}" sonu için özet yok.`);
  for (const id of written) if (!planned.has(id)) out.push(`"${id}" sonu dünyada tanımlı değil; yalnızca dünyadaki son kimliklerini kullan.`);

  const characters = new Set(world.characters.map((c) => c.id));
  for (const arc of treatment.arcs) {
    if (!characters.has(arc.character)) out.push(`"${arc.character}" diye bir karakter yok; yay yalnızca dünyadaki karakterler için yazılır.`);
  }
  if (treatment.tagline.length > 120) out.push(`Tanıtım cümlesi ${treatment.tagline.length} karakter; en çok 120 olmalı.`);
  return out;
}

// ---------------------------------------------------------------------------
// KK 1 · Tretman
// ---------------------------------------------------------------------------

const KK1_SYSTEM = `Sen bir kalite kapısısın: bir oyun tretmanını sabit bir rubrikle puanlarsın. Cömert davranma; 5 puan kusursuz demektir, 4 yayına hazır, 3 düzeltilmesi gereken, 2 ve 1 ciddi sorunlu.

Ölçütler (her biri 1-5):
- theme: tema net mi ve hikâye onu gerçekten sorguluyor mu?
- conflict: ana çatışma somut mu; kimin neyi istediği ve önünde ne olduğu belli mi?
- dilemmas: her perdede bariz doğru seçeneği olmayan, iki değeri çarpıştıran gerçek bir ikilem var mı?
- endings: sonlar birbirinden anlamlı biçimde farklı mı ve dünyadaki koşullarla uyuşuyor mu?
- fidelity: tretman kullanıcının fikrine sadık mı; fikirdeki öğeler korunmuş mu?

4'ün altında puan verdiğin her ölçüt için notes listesine yazara yönelik tek, somut bir düzeltme yaz. Bütün ölçütler 4 ve üstündeyse notes boş kalabilir.`;

/** Mean of the five scores; passes at 4 with nothing below 3. */
export function kk1Passed(rubric: KK1Rubric): { passed: boolean; mean: number } {
  const scores = Object.values(rubric.scores);
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  return { passed: mean >= 4 && Math.min(...scores) >= 3, mean };
}

export function runKK1(ctx: Ctx, request: Request, world: World, treatment: Treatment): Promise<KK1Rubric> {
  return ask(ctx, {
    role: "kk1",
    schema: KK1Rubric,
    system: KK1_SYSTEM,
    prompt: [block("kullanici_fikri", request.idea), block("dunya_sonlari", world.endings), block("tretman", treatment)].join("\n\n"),
  });
}

// ---------------------------------------------------------------------------
// Onay 1 · Tretman
// ---------------------------------------------------------------------------

const APPROVAL1_SYSTEM = `Sen bağımsız bir hakemsin. Bir oyun ekibinin hikâye aşamasında ürettiği tretmanı, kullanıcının ilk fikri ve kalite kapısının raporuyla birlikte okuyup geç ya da ret kararı verirsin. Tretmanın nasıl üretildiğini bilmiyorsun ve bilmen gerekmiyor; yalnızca sonuca bakarsın.

Karar vereceğin iki soru:
1. Tretman kullanıcının fikrine sadık mı? Kullanıcı bu tretmanı okusa "benim fikrim bu" der mi?
2. Tretman dallanmaya uygun mu? Perdelerdeki ikilemler oyuncunun gerçekten seçim yapacağı anlara dönüşebilir mi; sonlar değişkenlere ve bayraklara bağlanabilir mi; seçimler sonucu gerçekten değiştirebilir mi?

Kalite kapısının puanları bilgi içindir; onlarla yetinme, kendi okumanı yap. İkisinden birine "hayır" diyorsan reddet.
- decision: pass ya da reject.
- score: 1-5 genel puan.
- reasons: kararının gerekçeleri, kısa maddeler.
- fixes: reddettiysen baş senaristin yapması gereken somut düzeltmeler; geçtiyse boş.`;

export function runApproval1(
  ctx: Ctx,
  request: Request,
  world: World,
  treatment: Treatment,
  kk1: KK1Rubric,
): Promise<Approval> {
  return ask(ctx, {
    role: "approval1",
    schema: Approval,
    system: APPROVAL1_SYSTEM,
    prompt: [
      block("kullanici_fikri", request.idea),
      block("dunya", { karakterler: world.characters.map((c) => ({ id: c.id, ad: c.name, rol: c.role, hedef: c.goal })), degiskenler: world.variables, bayraklar: world.flags, sonlar: world.endings }),
      block("tretman", treatment),
      block("kk1_raporu", kk1),
    ].join("\n\n"),
  });
}
