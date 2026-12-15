/**
 * Subtitles: a beat is cut into pages that fit the caption area (two lines
 * on a wide screen, three on a phone), each page appears in the theme's way,
 * then holds long enough to be read.
 */

const LEVELS = [/(?<=[.!?…]['’"»)]?)\s+/, /(?<=[,;:])\s+/, /\s+/];

/**
 * Greedy pages: whole sentences while they fit, then clauses, then words.
 * `fits` measures one candidate page; pure otherwise, so it is tested with a
 * character-count stand-in.
 */
export function paginate(text: string, fits: (page: string) => boolean): string[] {
  const greedy = (units: string[]) => {
    const out: string[] = [];
    let cur = "";
    for (const u of units) {
      const t = cur ? `${cur} ${u}` : u;
      if (fits(t)) cur = t;
      else {
        if (cur) out.push(cur);
        cur = u;
      }
    }
    if (cur) out.push(cur);
    return out;
  };
  const split = (t: string, level: number): string[] => {
    if (fits(t) || level >= LEVELS.length) return [t];
    const units = t.split(LEVELS[level]!).filter(Boolean);
    if (units.length < 2) return split(t, level + 1);
    return greedy(units).flatMap((c) => (fits(c) ? [c] : split(c, level + 1)));
  };
  const trimmed = text.trim();
  return trimmed ? split(trimmed, 0) : [""];
}

/** A hidden copy of the line measures pages with the real font, width and line height. */
export function lineMeasure(line: HTMLElement, maxLines: number): { fits: (t: string) => boolean; done(): void } {
  const m = line.cloneNode(false) as HTMLElement;
  m.removeAttribute("id");
  m.classList.add("measure");
  m.setAttribute("aria-hidden", "true");
  line.parentElement!.append(m);
  const cs = getComputedStyle(m);
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
  return {
    fits: (t) => {
      m.textContent = t;
      return Math.round(m.getBoundingClientRect().height / lh) <= maxLines;
    },
    done: () => m.remove(),
  };
}

/** Reading time for a page once it is fully shown, scaled by the text speed setting. */
export function holdMs(text: string, factor = 1): number {
  return Math.round(Math.min(9000, Math.max(1300, text.length * 52)) * factor);
}

export type RevealMode = "harf" | "kelime" | "sol";

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Shows one page: typed letter by letter, word by word, or faded in whole.
 * Resolves when the page is complete; `finish()` completes it at once (a tap).
 */
export function reveal(el: HTMLElement, text: string, mode: RevealMode, cps: number): { done: Promise<void>; finish(): void } {
  el.classList.remove("is-done", "fade");
  let finishNow = () => {};
  const done = new Promise<void>((resolve) => {
    if (!Number.isFinite(cps)) {
      el.textContent = text;
      return resolve();
    }
    if (mode === "sol") {
      el.textContent = text;
      void el.offsetWidth;
      el.classList.add("fade");
      const t = setTimeout(resolve, 520);
      finishNow = () => (clearTimeout(t), resolve());
      return;
    }
    if (mode === "kelime") {
      const words = text.split(/\s+/);
      const step = Math.max(18, Math.min(70, 1000 / (cps / 6)));
      el.innerHTML = words.map((w, k) => `<span class="w" style="--k:${k};--step:${step}ms">${escHtml(w)}</span>`).join(" ");
      const t = setTimeout(() => (el.classList.add("is-done"), resolve()), words.length * step + 520);
      finishNow = () => (clearTimeout(t), el.classList.add("is-done"), resolve());
      return;
    }
    const node = document.createTextNode("");
    el.replaceChildren(node);
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const n = Math.min(text.length, Math.floor(((now - start) / 1000) * cps));
      if (node.data.length !== n) node.data = text.slice(0, n);
      if (n >= text.length) resolve();
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    finishNow = () => (cancelAnimationFrame(raf), (node.data = text), resolve());
  });
  return { done, finish: () => finishNow() };
}
