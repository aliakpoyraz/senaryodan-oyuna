// node cek.mjs paneller <iş klasörü>            yazılan cümlenin kareleri ve üçüncü panelin yazısız hâli
// node cek.mjs kareler <iş klasörü> <çıktı> [--adim 1] [--kareler 0-108] [--sayfa 3] [--olcek 1]
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
const [tur, is_, cikti] = process.argv.slice(2), bayrak = (a, v) => { const i = process.argv.indexOf(`--${a}`); return i < 0 ? v : process.argv[i + 1]; };
const kok = resolve(is_), zaman = JSON.parse(readFileSync(new URL("zaman.json", import.meta.url))), url = (y) => new URL(y, import.meta.url).href;
const t = await chromium.launch({ args: ["--allow-file-access-from-files"] });
if (tur === "paneller") {
  const p = await t.newPage({ viewport: { width: 2349, height: 1584 } });
  await p.goto(url("../afis/paneller.html"));
  await p.evaluate(() => document.fonts.ready);
  await p.evaluate(async (g) => {
    const im = document.querySelector("#p3 img"); im.src = g; await im.decode(); im.style.cssText = "position:absolute;left:0;top:0;width:2349px;height:1137px;transform:none";
    document.head.insertAdjacentHTML("beforeend", "<style>#p3 .dal,#p3 .soru,#p3 .sec,#p3 .ic::after{display:none!important}</style>");
  }, pathToFileURL(`${kok}/panel.jpg`).href);
  await p.locator("#p3").screenshot({ path: `${kok}/panel-3.png` });
  // kapanıştaki hâli: aynı kapı, afişteki seçimler üstünde
  await p.evaluate(() => { document.head.lastElementChild.remove(); document.querySelector("#p3 .soru").style.cssText = "left:635px;top:316px;font-size:67px"; });
  await p.locator("#p3").screenshot({ path: `${kok}/panel-3s.png` });
  // harf harf yazılma
  await p.evaluate(() => {
    window.H = [".cumle", ".devam"].map((s) => {
      const r = [], gez = (d) => [...d.childNodes].forEach((c) => {
        if (c.nodeType === 3) { const f = document.createDocumentFragment(); for (const h of c.textContent) { const e = document.createElement("span"); e.textContent = h; f.append(e); r.push(e); } c.replaceWith(f); } else if (c.tagName !== "B") gez(c);
      });
      gez(document.querySelector(`#p1 ${s}`)); return r;
    });
    window.imlec = document.querySelector("#p1 .devam b");
    imlec.style.cssText += "position:absolute;margin:0";
  });
  mkdirSync(`${kok}/p1`, { recursive: true });
  const say = zaman.cekim.yaz[1] - zaman.cekim.yaz[0];
  for (let u = 0; u < say; u++) {
    await p.evaluate((u) => {
      const [a, b] = window.H, na = Math.round(a.length * Math.min(1, Math.max(0, (u - 12) / 40))), nb = Math.round(b.length * Math.min(1, Math.max(0, (u - 58) / 46)));
      a.forEach((e, i) => { e.style.visibility = i < na ? "" : "hidden"; }); b.forEach((e, i) => { e.style.visibility = i < nb ? "" : "hidden"; });
      const ic = document.querySelector("#p1 .devam").getBoundingClientRect(), son = nb ? b[nb - 1] : na ? a[na - 1] : a[0], r = son.getBoundingClientRect(), buyuk = !nb;
      const h = buyuk ? 170 : 92;
      imlec.style.left = `${(nb || na ? r.right : r.left) - ic.left + 14}px`; imlec.style.top = `${r.top + r.height / 2 - h / 2 - ic.top}px`; imlec.style.height = `${h}px`;
      imlec.style.visibility = (u < 12 || (na === a.length && !nb) || nb === b.length) && u % 14 > 7 ? "hidden" : "visible";
    }, u);
    await p.locator("#p1").screenshot({ path: `${kok}/p1/${String(u).padStart(3, "0")}.jpg`, type: "jpeg", quality: 95 });
  }
} else {
  mkdirSync(cikti, { recursive: true });
  const [a, b] = bayrak("kareler", `0-${zaman.kare}`).split("-").map(Number), adim = +bayrak("adim", 1), oku = (d) => readdirSync(`${kok}/${d}`).filter((f) => /^\d+\.jpg$/.test(f)).map((f) => +f.slice(0, 4));
  const sira = []; for (let n = a; n < b; n++) if (n % adim === 0) sira.push(n);
  const olcek = +bayrak("olcek", 1);
  await Promise.all(Array.from({ length: +bayrak("sayfa", 3) }, async () => {
    const p = await t.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: olcek });
    p.on("pageerror", (e) => { console.error(e); process.exit(1); });
    await p.goto(url("katman.html"));
    await p.addScriptTag({ url: pathToFileURL(`${kok}/ana/izdusum.js`).href });
    await p.evaluate(async ([z, v, k]) => { window.KOK = k; kur(z, v); await document.fonts.ready; await Promise.all([500, 700, 900].map((w) => document.fonts.load(`${w} 20px M`))); }, [zaman, { ana: oku("ana"), kk: oku("kk") }, pathToFileURL(kok).href]);
    while (sira.length) {
      const n = sira.shift();
      await p.evaluate((n) => kare(n), n);
      await p.screenshot({ path: `${cikti}/${String(n).padStart(4, "0")}.jpg`, type: "jpeg", quality: 95 });
    }
  }));
}
await t.close();
