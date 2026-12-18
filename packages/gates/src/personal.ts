import type { Game } from "@oyun/schema";
import { collectSites, gotoTargets, scanPlaceholders } from "@oyun/schema";
import { err, warn } from "./findings";
import type { Finding } from "./findings";

/**
 * KK 3 · Kişiselleştirme: slot placeholders (`{ad}`), echoes of the player's
 * own words (`{soz.n04|yedek}`) and the visible memory rule (`remember`).
 */
export function checkPersonal(game: Game, opts: { skeleton?: boolean } = {}): Finding[] {
  const out: Finding[] = [];
  const sites = collectSites(game);
  const slots = game.personal?.slots ?? [];
  const slotIds = new Set(slots.map((s) => s.id));
  const nodes = new Map(game.nodes.map((n) => [n.id, n]));
  const isFreeText = (id: string) => {
    const node = nodes.get(id);
    return node?.type === "scene" && node.interaction.type === "freeText";
  };

  // -- slots ----------------------------------------------------------------
  const seen = new Set<string>();
  for (const slot of slots) {
    const path = `personal.slots[${slot.id}]`;
    if (seen.has(slot.id)) out.push(err("DUPLICATE_ID", `Yer tutucu kimliği yineleniyor: ${slot.id}`, { path }));
    seen.add(slot.id);
    if (slot.id === "soz") out.push(err("RESERVED_ID", `"soz" kimliği oyuncunun sözleri için ayrılmıştır.`, { path }));
    if (slot.default.length > slot.maxLength) {
      out.push(err("SLOT_DEFAULT_LONG", `Varsayılan değer ${slot.default.length} karakter; sınır ${slot.maxLength}.`, { path: `${path}.default` }));
    }
  }

  // -- placeholders in the texts the engine fills -------------------------------
  const usedSlots = new Set<string>();
  const echoed = new Map<string, Set<string>>(); // free-text node -> nodes whose text quotes it
  const reach = descendants(game);

  for (const { text, site, phase, beat } of sites.texts) {
    const found = scanPlaceholders(text);
    if (found.length === 0) continue;
    if (beat?.voice) {
      out.push(err("PLACEHOLDER_VOICE", "Yer tutucu geçen parçanın önceden üretilmiş sesi olamaz; ses oyuncunun verdiği adı ya da sözü okuyamaz. `voice` alanını kaldır.", site));
    }
    for (const p of found) {
      if (p.kind === "bad") {
        out.push(err("PLACEHOLDER_BAD", `Tanınmayan yer tutucu: ${p.raw}. Biçim {ad} ya da {soz.<sahne>|yedek metin}.`, site));
      } else if (p.kind === "slot") {
        usedSlots.add(p.id);
        if (!slotIds.has(p.id)) {
          out.push(err("PLACEHOLDER_UNKNOWN", `Tanımsız yer tutucu: ${p.raw}${slots.length ? ` (tanımlı olanlar: ${slots.map((s) => s.id).join(", ")})` : "; oyunda personal.slots yok"}.`, site));
        } else if (p.suffix !== undefined) {
          out.push(err("PLACEHOLDER_SUFFIX", `${p.raw}: ek yardımcısı henüz yok. Yer tutucuyu yalın hâlde kullan (hitapta, cümle başında), eki gerektirmeyen bir cümle kur.`, site));
        }
      } else {
        if (!isFreeText(p.node)) {
          out.push(err("ECHO_TARGET", `${p.raw} serbest metin sahnesi olmayan bir düğümü gösteriyor: ${p.node}.`, site));
          continue;
        }
        if (!p.fallback?.trim()) {
          out.push(err("ECHO_FALLBACK", `${p.raw}: yedek metin yok. Oyuncunun sözü yoksa gösterilecek metni yaz: {soz.${p.node}|yedek metin}.`, site));
        }
        if (site.node) {
          if (!echoed.has(p.node)) echoed.set(p.node, new Set());
          echoed.get(p.node)!.add(site.node);
          if (site.node === p.node && phase === "node") {
            out.push(warn("ECHO_TOO_EARLY", `${p.raw} oyuncu cevap vermeden önce gösteriliyor; burada hep yedek metin görünür.`, site));
          } else if (site.node !== p.node && !reach.get(p.node)?.has(site.node)) {
            out.push(warn("ECHO_UNREACHABLE", `${site.node} düğümüne ${p.node} sahnesinden geçerek varılamıyor; burada hep yedek metin görünür.`, site));
          }
        } else {
          if (!echoed.has(p.node)) echoed.set(p.node, new Set());
        }
      }
    }
  }

  // Fields the engine does not fill would show the braces as written.
  for (const node of game.nodes) {
    const base = `nodes[${node.id}]`;
    if (scanPlaceholders(node.title).length > 0) {
      out.push(err("PLACEHOLDER_FIELD", "Düğüm başlığında yer tutucu doldurulmaz; başlığı düz yaz.", { node: node.id, path: `${base}.title` }));
    }
    if (node.type === "scene" && node.interaction.type === "freeText") {
      for (const intent of node.interaction.intents) {
        const texts = [intent.description, ...(intent.examples ?? [])];
        if (texts.some((t) => scanPlaceholders(t).length > 0)) {
          out.push(err("PLACEHOLDER_FIELD", "Niyet açıklaması ve örneklerinde yer tutucu doldurulmaz; eşleştirici bunları olduğu gibi okur.", { node: node.id, path: `${base}.interaction.intents[${intent.id}]` }));
        }
      }
    }
  }

  for (const slot of slots) {
    if (!usedSlots.has(slot.id) && !opts.skeleton) {
      out.push(warn("SLOT_UNUSED", `"${slot.id}" yer tutucusu tanımlı ama hiçbir metinde geçmiyor.`, { path: `personal.slots[${slot.id}]` }));
    }
  }

  // -- where the structure stage asked for a quote ------------------------------
  const quotedBy = new Map<string, string[]>();
  for (const node of game.nodes) {
    for (const target of node.quotes ?? []) {
      const path = `nodes[${node.id}].quotes`;
      if (!isFreeText(target)) {
        out.push(err("QUOTE_TARGET", `quotes alanı serbest metin sahnesi olmayan bir düğümü gösteriyor: ${target}.`, { node: node.id, path }));
        continue;
      }
      quotedBy.set(target, [...(quotedBy.get(target) ?? []), node.id]);
      if (target !== node.id && !reach.get(target)?.has(node.id)) {
        out.push(err("QUOTE_UNREACHABLE", `${node.id} düğümüne ${target} sahnesinden geçerek varılamıyor; alıntı hiç görünmez.`, { node: node.id, path }));
      }
      if (!opts.skeleton && !echoed.get(target)?.has(node.id)) {
        out.push(err("QUOTE_MISSING", `Yapı bu sahnede oyuncunun ${target} sahnesindeki sözünü istiyor; metinde {soz.${target}|yedek metin} yok.`, { node: node.id, path }));
      }
    }
  }

  // -- every free-text answer comes back somewhere --------------------------------
  for (const node of game.nodes) {
    if (!isFreeText(node.id)) continue;
    const path = `nodes[${node.id}]`;
    if (opts.skeleton) {
      if (!quotedBy.has(node.id)) {
        out.push(err("QUOTE_NONE", "Serbest metin cevabı hiçbir yerde geri dönmüyor. Sonraki bir düğümün `quotes` alanına bu sahnenin kimliğini yaz.", { node: node.id, path }));
      }
    } else if (!echoed.has(node.id)) {
      out.push(warn("ECHO_UNUSED", "Oyuncunun bu sahnede yazdığı cevap hiçbir metinde alıntılanmıyor ({soz." + node.id + "|yedek metin}).", { node: node.id, path }));
    }
  }

  if (!opts.skeleton) out.push(...checkRemember(game));
  return out;
}

/**
 * K4 · Görünür hafıza: every act has at least one `remember` notice. Only a
 * choice or free-text exit can carry one; an act without such a scene (possible
 * in short games) cannot be fixed by a writer, so it is only a warning there.
 */
function checkRemember(game: Game): Finding[] {
  const out: Finding[] = [];
  const acts = new Map<number, { carriers: string[]; remembered: boolean }>();
  for (const node of game.nodes) {
    if (node.type !== "scene") continue;
    const act = acts.get(node.act) ?? { carriers: [], remembered: false };
    acts.set(node.act, act);
    const i = node.interaction;
    const exits = i.type === "choice" ? i.options : i.type === "freeText" ? i.intents : [];
    if (exits.length === 0) continue;
    act.carriers.push(node.id);
    if (exits.some((e) => e.remember)) act.remembered = true;
  }
  for (const [act, { carriers, remembered }] of [...acts].sort((a, b) => a[0] - b[0])) {
    if (remembered) continue;
    const name = ["I", "II", "III"][act - 1] ?? String(act);
    const where = carriers[0];
    if (where) {
      out.push(err("REMEMBER_ACT", `Perde ${name}'de hiçbir seçimde \`remember\` notu yok. Bu perdenin önemli bir seçimine (öncelik yoldaş karakter ve güven) "… bunu hatırlayacak." gibi bir not ekle.`, { node: where, path: `nodes[${where}].interaction` }));
    } else {
      out.push(warn("REMEMBER_ACT", `Perde ${name}'de seçim ya da serbest metin sahnesi yok; \`remember\` notu konacak yer yok.`, {}));
    }
  }
  return out;
}

/** Node id to every node reachable after it (not including itself). */
function descendants(game: Game): Map<string, Set<string>> {
  const edges = new Map<string, string[]>();
  for (const { goto, from } of collectSites(game).gotos) {
    edges.set(from, [...(edges.get(from) ?? []), ...gotoTargets(goto)]);
  }
  const out = new Map<string, Set<string>>();
  for (const node of game.nodes) {
    const seen = new Set<string>();
    const stack = [...(edges.get(node.id) ?? [])];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(edges.get(id) ?? []));
    }
    out.set(node.id, seen);
  }
  return out;
}
