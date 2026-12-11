import { ENDINGS } from "./book";
import type { KK1Rubric, Request, Treatment, World } from "./book";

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

/** Mean of the five scores; passes at 4 with nothing below 3. */
export function kk1Passed(rubric: KK1Rubric): { passed: boolean; mean: number } {
  const scores = Object.values(rubric.scores);
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  return { passed: mean >= 4 && Math.min(...scores) >= 3, mean };
}
