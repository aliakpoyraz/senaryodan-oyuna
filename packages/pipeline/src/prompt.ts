/** Wraps one input in a tag so the model can tell data apart from instructions. */
export function block(tag: string, value: unknown): string {
  const body = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return `<${tag}>\n${body}\n</${tag}>`;
}

/** The tail every revisable producer gets on a retry round. */
export function revision<T>(previous: { value: T; feedback: string[] } | null): string {
  if (!previous) return "";
  return [
    "",
    block("onceki_surum", previous.value),
    block("ret_gerekceleri", previous.feedback.map((f) => `- ${f}`).join("\n")),
    "Önceki sürüm bu gerekçelerle geri çevrildi. Gerekçelerin hepsini gider; iyi olan yerleri koru, gereksiz yere baştan yazma.",
  ].join("\n");
}

/** Rules every Turkish text producer shares. */
export const TURKCE = [
  "Bütün metinleri doğal, akıcı Türkçeyle yaz; çeviri kokan kalıplardan kaçın.",
  "Kimlik alanları (id) küçük ASCII harfle başlar; yalnızca küçük harf, rakam ve alt çizgi içerir (ör. kenan, eski_iskele). Türkçe karakter kullanma.",
].join("\n");
