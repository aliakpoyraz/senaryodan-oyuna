/**
 * Phrasings that read as translated from English. The Türkçe editör gets the
 * same list in its instructions; `kitap kontrol duzelti` scans the edited text
 * with these patterns and sends matching nodes back to the editor once.
 */
export interface Calque {
  pattern: RegExp;
  /** What the phrase sounds like and what to write instead, for the editor. */
  why: string;
}

export const CALQUES: Calque[] = [
  { pattern: /gözlerine (ulaş|var)m/i, why: "\"Gülümsemesi gözlerine ulaşmıyor\" İngilizceden çeviri; \"yalandan gülümsüyor\", \"dudakları gülüyor, gözleri gülmüyor\" gibi yaz." },
  { pattern: /ensendeki tüyler/i, why: "\"Ensendeki tüyler biliyor / diken diken\" çeviri; \"tüylerin ürperiyor\", \"içine bir kurt düşüyor\" gibi yaz." },
  { pattern: /(?<!\p{L})bir şey(ler)? (yanlış|doğru değil)(?!\p{L})/iu, why: "\"Bir şey yanlış.\" çeviri (something is wrong); \"Bir terslik var.\", \"Bir şeyler ters gidiyor.\" de." },
  { pattern: /için (artık )?çok geç(?!\p{L})/iu, why: "\"X için artık çok geç\" çoğu yerde çeviri kokar; \"artık titremenin sırası değil\", \"geri dönüş yok\" gibi yaz." },
  { pattern: /hiçbir yere gitmiyor/i, why: "\"Hiçbir yere gitmiyor\" (isn't going anywhere) çeviri; \"bir yere kaçtığı yok\", \"burada kalacak\" de." },
  { pattern: /(?<!\p{L})bir et gibi(?!\p{L})/iu, why: "\"Deniz kurşuni bir et gibi kabarıyor\" gibi garip, yerleşik olmayan benzetme; Türkçede oturmuş bir benzetme kullan ya da benzetmeyi at." },
  { pattern: /boğazında(ki)? (bir )?yumru/i, why: "\"Boğazında bir yumru\" çeviri; \"boğazın düğümleniyor\" de." },
  { pattern: /midende(ki)? (bir )?düğüm/i, why: "\"Midende bir düğüm\" çeviri; \"içine bir sıkıntı çöküyor\", \"miden kasılıyor\" de." },
  { pattern: /omurgandan (aşağı|boyunca)/i, why: "\"Omurgandan aşağı bir ürperti\" çeviri; \"tüylerin ürperiyor\", \"içinden bir soğukluk geçiyor\" de." },
  { pattern: /nefesini tuttuğunu/i, why: "\"Nefesini tuttuğunu fark etmeden\" çeviri; \"soluğunu tutuyorsun\" yeter." },
  { pattern: /neredeyse bir fısıltı/i, why: "\"Sesi neredeyse bir fısıltı\" çeviri; \"fısıltıyla\", \"sesi zor duyuluyor\" de." },
  { pattern: /sağır edici (bir )?sessizlik|sessizlik sağır edici/i, why: "\"Sağır edici sessizlik\" çeviri; \"çıt çıkmıyor\", \"ortalığa ağır bir sessizlik çöküyor\" de." },
  { pattern: /havada asılı kal/i, why: "\"Sözler havada asılı kalıyor\" çeviri; \"kimse cevap vermiyor\", \"söz ortada kalıyor\" de." },
  { pattern: /gözleri(n)? (seninkilerle|onunkilerle) buluş/i, why: "\"Gözleri seninkilerle buluşuyor\" çeviri; \"göz göze geliyorsunuz\" de." },
  { pattern: /çenesi(ni)? kas(ıl|ıyor|tı)/i, why: "\"Çenesi kasılıyor\" çeviri; \"dişlerini sıkıyor\" de." },
  { pattern: /gülümseme(si)? oyn/i, why: "\"Dudaklarında bir gülümseme oynuyor\" çeviri; \"dudağının kenarı kıvrılıyor\" de." },
  { pattern: /zihninde yankılan/i, why: "\"Zihninde yankılanıyor\" çeviri; \"kulağından gitmiyor\", \"aklından çıkmıyor\" de." },
  { pattern: /\btarafından\b/i, why: "Edilgen \"… tarafından\" anlatımı ağırlaştırır; cümleyi etken kur (\"Kapıyı Sefer açtı\")." },
  { pattern: /\bBu,? .{1,40} (sağlar|sağlıyor)\b/, why: "\"Bu, X'in Y olmasını sağlar\" çeviri kalıbı; cümleyi düz kur." },
];

/** The calques found in a text; placeholders like {ad} are ignored. */
export function findCalques(text: string): Calque[] {
  const plain = text.replace(/\{[^}]*\}/g, " ");
  return CALQUES.filter((c) => c.pattern.test(plain));
}
