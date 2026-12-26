"use strict";
const $ = (s) => document.querySelector(s), W = 1920, H = 1080;
const kis = (t) => Math.min(1, Math.max(0, t)), yum = (t) => ((t = kis(t)), t * t * (3 - 2 * t));
const ara = (n, a, b) => yum((n - a) / (b - a)), cik = (t) => 1 - Math.pow(1 - kis(t), 3);
let Z, C, VAR; // zaman çizgisi, çekimler, çizilmiş kareler
const X = [508, 1174, 1840];
const ADLAR = ["Baş senarist", "Dünya kurucu", "Yapı mimarı", "Sahne yazarı", "Yönetmen", "Türkçe editör", "Görsel yönetmen", "Ses yönetmeni", "Arayüz tasarımcısı", "İlk okur"];
// etiketlerin kolun ortasına göre yeri (piksel)
const YER = [[-390, -330], [-20, -436], [350, -340], [-470, -170], [430, -130], [-476, 40], [440, 80], [-400, 250], [10, 372], [380, 276]];

function telSvg() {
  const yol = (i) => { const a = 1174 + (i - 1) * 34, b = X[i]; return `M${a} 520V640C${a} 760 ${b} 690 ${b} 792`; };
  let s = `<defs><filter id="b40" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="34"/></filter><filter id="b14" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="11"/></filter>
<linearGradient id="sg" gradientUnits="userSpaceOnUse" x1="0" y1="520" x2="0" y2="655"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient><mask id="sol" maskUnits="userSpaceOnUse" x="0" y="0" width="2349" height="1137"><rect width="2349" height="1137" fill="url(#sg)"/></mask></defs><g fill="none" stroke-linecap="round">`;
  for (const i of [0, 1, 2]) {
    const q = `d="${yol(i)}" pathLength="1" stroke-dasharray="1.02 2"`, x = X[i];
    s += `<g class="sonuk" id="s${i}"><g mask="url(#sol)"><path ${q} stroke="#ff1626" stroke-width="26" opacity=".28" filter="url(#b14)"/><path ${q} stroke="#7d1119" stroke-width="16"/><path ${q} stroke="#c22a34" stroke-width="10"/><path ${q} stroke="#ff9d9a" stroke-width="2.6" opacity=".75"/></g><g class="uc"><circle cx="${x}" cy="819" r="24" fill="#12060a" stroke="#c22a34" stroke-width="9"/></g></g>
<g class="yanan" id="y${i}"><g mask="url(#sol)"><path ${q} stroke="#ff1626" stroke-width="58" opacity=".55" filter="url(#b40)"/><path ${q} stroke="#ff2a3a" stroke-width="30" opacity=".85" filter="url(#b14)"/><path ${q} stroke="#ff2233" stroke-width="19"/><path ${q} stroke="#ffd2cc" stroke-width="8"/><path ${q} stroke="#fff" stroke-width="3.5"/></g><g class="uc"><ellipse cx="${x}" cy="816" rx="150" ry="92" fill="#ff1a2a" opacity=".5" filter="url(#b40)"/><circle cx="${x}" cy="819" r="27" fill="#ff2233" stroke="#ffb9b3" stroke-width="6"/><circle cx="${x}" cy="819" r="13" fill="#fff"/></g></g>`;
  }
  $("#kapi svg").innerHTML = s + "</g>";
}

/** 2349×1584'lük görseli dört köşeye oturtan matrix3d. */
function otur(k, gen = 2349, yuk = 1584) {
  const p = k.map(([x, y]) => [x * W, y * H]), [a, b, c, d] = p;
  const dx1 = b[0] - c[0], dx2 = d[0] - c[0], sx = a[0] - b[0] + c[0] - d[0], dy1 = b[1] - c[1], dy2 = d[1] - c[1], sy = a[1] - b[1] + c[1] - d[1];
  const q = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / q, h = (dx1 * sy - sx * dy1) / q;
  const m = [b[0] - a[0] + g * b[0], d[0] - a[0] + h * d[0], a[0], b[1] - a[1] + g * b[1], d[1] - a[1] + h * d[1], a[1], g, h];
  return `matrix3d(${m[0] / gen},${m[3] / gen},0,${m[6] / gen},${m[1] / yuk},${m[4] / yuk},0,${m[7] / yuk},0,0,1,0,${m[2]},${m[5]},0,1)`;
}

const hazir = async (im, yol) => {
  if (im.dataset.y !== yol) { im.dataset.y = yol; im.src = yol; await im.decode(); }
  im.style.display = "";
};
const goster = (el, o) => { el.style.opacity = o; el.style.visibility = o > 0.001 ? "" : "hidden"; };
/** Seyrek taslaklarda en yakın önceki kare. */
const enYakin = (d, n) => { while (n > 0 && !VAR[d].has(n)) n--; return String(n).padStart(4, "0"); };

/** Kablodan geçen ışık: t0..t1 arası, kor beyaz, çevresi kırmızı. */
function vurus(c, yol, bas, kuyruk) {
  const m = yol.length - 1, nk = (t) => { const f = kis(t) * m, i = Math.min(m - 1, Math.floor(f)), o = f - i; return [(yol[i][0] + (yol[i + 1][0] - yol[i][0]) * o) * W, (yol[i][1] + (yol[i + 1][1] - yol[i][1]) * o) * H]; };
  for (const [gen, renk, bul] of [[54, "rgba(255,20,36,.5)", 26], [26, "rgba(255,40,54,.9)", 9], [11, "#fff", 0]]) {
    c.filter = bul ? `blur(${bul}px)` : "none"; c.strokeStyle = renk; c.lineCap = "round";
    for (let i = 0; i < 24; i++) {
      const a = bas - kuyruk * (1 - i / 24), b = bas - kuyruk * (1 - (i + 1) / 24);
      if (b <= 0 || a >= 1) continue;
      c.globalAlpha = (i + 1) / 24; c.lineWidth = gen * (0.35 + 0.65 * (i + 1) / 24); c.beginPath(); c.moveTo(...nk(a)); c.lineTo(...nk(b)); c.stroke();
    }
  }
  c.filter = "none"; c.globalAlpha = 1;
}
function patla(c, x, y, r, o) {
  if (o <= 0) return;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(255,255,255,${o})`); g.addColorStop(0.18, `rgba(255,120,120,${o * 0.8})`); g.addColorStop(0.5, `rgba(255,20,40,${o * 0.35})`); g.addColorStop(1, "rgba(255,0,20,0)");
  c.fillStyle = g; c.fillRect(0, 0, W, H);
}

window.kur = (zaman, varolan) => {
  Z = zaman; C = Z.cekim; VAR = Object.fromEntries(Object.entries(varolan).map(([k, v]) => [k, new Set(v)]));
  telSvg();
  $("#etler").innerHTML = ADLAR.map((a) => `<div class="et">${a}</div>`).join("");
  document.querySelectorAll("#kapi .sec").forEach((e, i) => { e.style.left = `${960 + (X[i] - 1174.5) * 0.95}px`; });
};

window.kare = async (n) => {
  const kapida = n < C.kapi[1] || (n >= C.cal[0] && n < C.soru[1]);
  // ---- zemin
  const sahne = $("#sahne"), serit = $("#serit");
  sahne.style.transform = ""; serit.innerHTML = "";
  for (const i of ["#ust", "#p1", "#p2", "#p3", "#p3b"]) $(i).style.display = "none";
  if (kapida) await hazir($("#zemin"), `${window.KOK}/kk/${enYakin("kk", n)}.jpg`);
  else {
    const son = n > C.slogan[0], yazi = n < C.kablo[0], q = yazi ? C.yaz[0] : son ? C.slogan[0] : +enYakin("ana", n), iz = window.IZ[q];
    await hazir($("#zemin"), `${window.KOK}/ana/${String(q).padStart(4, "0")}.jpg`);
    if (son) { await hazir($("#ust"), `${window.KOK}/ana/${enYakin("ana", n)}.jpg`); $("#ust").style.clipPath = "inset(0 7.2% 36.2% 50.2%)"; }
    if (yazi) sahne.style.transform = `scale(${1 + 0.045 * yum((n - C.yaz[0]) / 120)})`;
    const u = n - C.yaz[0], kaynak = [yazi ? `${window.KOK}/p1/${String(u).padStart(3, "0")}.jpg` : "../afis/panel-1.png", "../afis/panel-2.png", `${window.KOK}/panel-3.png`, `${window.KOK}/panel-3s.png`];
    for (const [i, el] of ["#p1", "#p2", "#p3", "#p3b"].entries()) {
      const k = iz.panel[Math.min(i, 2)], xs = k.map((p) => p[0]), ys = k.map((p) => p[1]);
      if (Math.min(...k.map((p) => p[2])) < 0.3 || Math.max(...xs) < 0 || Math.min(...xs) > 1 || Math.max(...ys) < 0 || Math.min(...ys) > 1) continue;
      const o = i === 3 ? (n < C.geri[0] ? 0 : ara(n, C.geri[0] + 6, C.geri[0] + 26)) : 1;
      if (o <= 0) continue;
      await hazir($(el), kaynak[i]);
      $(el).style.opacity = o; $(el).style.transform = otur(k);
    }
  }
  // ---- ışık
  const c = $("#isik").getContext("2d"); c.clearRect(0, 0, W, H);
  const izq = window.IZ[+enYakin("ana", n)];
  if (n >= C.yaz[1] - 6 && n < C.kol[0] + 26 && !kapida) {
    const t = (n - (C.yaz[1] - 6)) / (C.kol[0] - C.yaz[1] + 4), y = window.IZ[n < C.kablo[0] ? C.kablo[0] : +enYakin("ana", n)];
    if (t < 1.25) vurus(c, [...y.kablo[0]].reverse(), 0.02 + 0.98 * yum(t * 0.5 + 0.5 * t * t), 0.3 * kis(1.25 - t) + 0.02);
    const p = n - C.kol[0];
    patla(c, y.kol[0] * W, y.kol[1] * H, 620, p < -4 ? 0 : p < 2 ? (p + 4) / 6 * 0.8 : 0.8 * Math.exp(-(p - 2) / 7));
  }
  if (n >= C.kol[1] - 8 && n < C.gir[1] - 8) vurus(c, izq.kablo[2], yum((n - C.kol[1] + 8) / 34) * 1.1, 0.3);
  // ---- ajanlar
  const g = C.kol[0], ao = ara(n, g + 6, g + 20) * (1 - ara(n, C.kol[1] - 6, C.kol[1] + 8));
  goster($("#ajan"), n >= g && n < C.gir[1] ? ao : 0);
  if (ao > 0 && n < C.gir[1]) {
    $("#ajan .sayi").textContent = Math.round(1 + 21 * cik((n - g - 6) / 44));
    const kx = izq.kol[0] * W, ky = izq.kol[1] * H, bx = kx, by = ky;
    [...document.querySelectorAll(".et")].forEach((e, i) => {
      const bas = g + 16 + i * 5, t = cik((n - bas) / 10), d = izq.dugum[i], ex = bx + YER[i][0], ey = by + YER[i][1];
      goster(e, t); e.style.left = `${ex}px`; e.style.top = `${ey}px`; e.style.transform = `translate(-50%,-50%) scale(${0.8 + 0.2 * t})`;
      if (t <= 0) return;
      const px = d[0] * W, py = d[1] * H, sx = px + (ex - px) * t, sy = py + (ey - py) * t;
      for (const [w, r, f] of [[9, "rgba(255,20,40,.4)", 6], [2.6, "rgba(230,8,28,.95)", 0]]) { c.globalAlpha = ao; c.filter = f ? `blur(${f}px)` : "none"; c.strokeStyle = r; c.lineWidth = w; c.beginPath(); c.moveTo(px, py); c.lineTo(sx, sy); c.stroke(); }
      c.filter = "none"; c.fillStyle = "#fff"; c.beginPath(); c.arc(px, py, 6, 0, 7); c.fill(); c.globalAlpha = 1;
    });
  }
  // ---- kapıdaki seçimler
  const k0 = C.cal[0], kapiO = n >= k0 && n < C.soru[1] ? 1 - ara(n, C.soru[0], C.soru[0] + 12) : 0;
  goster($("#kapi"), kapiO);
  if (kapiO > 0) {
    const secim = n < C.siz[0] ? -1 : n < C.kardes[0] ? 0 : n < C.arkadas[0] ? 1 : 2, u = secim < 0 ? 0 : n - [C.siz, C.kardes, C.arkadas][secim][0] - (secim ? 10 : 0);
    $("#kapi .koyu").style.opacity = ara(n, k0 + 24, k0 + 44);
    goster($("#kapi .bas"), ara(n, k0 + 10, k0 + 18) * (1 - ara(n, C.siz[0] - 4, C.siz[0] + 6)));
    for (const i of [0, 1, 2]) {
      const ciz = cik((n - k0 - 28 - i * 3) / 20), yan = secim === i ? ara(u, 0, 8) : 0, e = document.querySelectorAll("#kapi .sec")[i];
      document.querySelectorAll(`#s${i} path,#y${i} path`).forEach((p) => p.setAttribute("stroke-dasharray", `${ciz * 1.02} 2`));
      document.querySelectorAll(`#s${i} .uc,#y${i} .uc`).forEach((p) => p.setAttribute("opacity", ara(ciz, 0.93, 1)));
      goster($(`#s${i}`), ciz > 0.001 ? (secim < 0 ? 1 : 0.75) : 0); goster($(`#y${i}`), yan);
      goster(e, ara(n, k0 + 44 + i * 4, k0 + 54 + i * 4) * (secim < 0 ? 0.85 : 0.42 + 0.58 * yan));
      e.style.transform = `translateX(-50%) scale(${1 + 0.1 * yan})`;
    }
    const s0 = secim > 0 ? n - [0, C.kardes[0], C.arkadas[0]][secim] : 99;
    goster($("#sar"), s0 < 30 ? 1 - ara(s0, 20, 30) : 0);
    if (s0 < 12) { // geri sarma: görüntü şeritlere ayrılıp kayar
      const src = $("#zemin").src;
      serit.innerHTML = [0, 1, 2, 3, 4].map((i) => { const y = ((s0 * 131 + i * 233) % 1080), h = 26 + ((i * 47 + s0 * 13) % 70), dx = (((s0 * 7 + i * 11) % 9) - 4) * 16; return `<div style="top:${y}px;height:${h}px;filter:brightness(1.7) saturate(.7)"><img src="${src}" style="position:absolute;left:${dx}px;top:${-y}px"></div>`; }).join("");
      await Promise.all([...serit.querySelectorAll("img")].map((i) => i.decode()));
    }
  }
  // ---- soru
  const q0 = C.soru[0], so = n >= q0 && n < C.soru[1] + 8 ? 1 - ara(n, C.soru[1] - 12, C.soru[1]) : 0;
  goster($("#soru"), so);
  [...$("#soru").children].forEach((e, i) => { const t = cik((n - q0 - 12 - i * 24) / 16); goster(e, t); e.style.transform = `translateY(${(1 - t) * 26}px)`; });
  // ---- kapanış
  const s = C.slogan[0] - 10;
  goster($("#son"), n >= s && n < Z.kare ? 1 : 0);
  if (n >= s) {
    const gir = (e, a, sn = 14, dx = -50) => { const t = cik((n - s - a) / sn); goster(e, t); e.style.transform = `translateX(${(1 - t) * dx}px)`; };
    [...$("#son h1").children].forEach((e, i) => gir(e, 6 + i * 11));
    gir($("#son img"), 46, 14, 0); gir($("#son .bolum"), 46, 14, 0); gir($("#son .imza"), 62, 16, 0);
  }
  // ---- perde: beyaz parlama ve kararma
  const p = $("#perde"), b = C.kapi[1], ak = Math.max(0, n < b ? ara(n, b - 9, b) : n < b + 14 ? 1 - ara(n, b, b + 14) : 0), kara = ara(n, Z.kare - 16, Z.kare - 2);
  p.style.background = kara > 0 ? "#000" : "#fff"; goster(p, kara > 0 ? kara : ak);
};
