// node cikti.mjs paneller <klasör> | onizleme <png> [afis|sinema|beyaz] | baski <klasör> [afis|sinema]
// beyaz.html'in 300 dpi baskısı: python baski.py <klasör> (buradaki zemin ve yazi adımlarını o çağırır)
import { createRequire } from "node:module";
const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
const [tur, hedef, ad = "afis"] = process.argv.slice(2);
const adres = (d) => new URL(d, import.meta.url).href;
const t = await chromium.launch();
if (tur === "paneller") {
  const p = await t.newPage({ viewport: { width: 2349, height: 1584 }, deviceScaleFactor: 2 }); // afişte 450 dpi
  for (const [sayfa, on, sec] of [["paneller.html", "panel", ""], ["sinema-paneller.html", "sinema", ""], ["kartlar.html", "kart", ""]]) {
    await p.goto(adres(sayfa));
    await p.evaluate(() => document.fonts.ready);
    for (const i of [1, 2, 3]) await p.locator(`#p${i}${sec}`).screenshot({ path: `${hedef}/${on}-${i}.png` });
  }
} else if (tur === "zemin") {
  const p = await t.newPage({ viewport: { width: 11882, height: 8339 } });
  await p.goto(adres("beyaz.html?katman=zemin"));
  await p.addStyleTag({ content: `:root{--b:${300 / 25.4}px}` });
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: hedef });
} else if (tur === "yazi") {
  const p = await t.newPage();
  await p.goto(adres(`beyaz.html?katman=yazi&fon=${encodeURIComponent("file://" + ad)}`));
  await p.addStyleTag({ content: "@page{size:1006mm 706mm}" });
  await p.evaluate(() => document.fonts.ready);
  await p.pdf({ path: hedef, width: "1006mm", height: "706mm", printBackground: true, pageRanges: "1" });
} else if (tur === "onizleme") {
  const p = await t.newPage({ viewport: { width: 1500, height: 1050 } });
  await p.goto(adres(`${ad}.html`));
  await p.addStyleTag({ content: ":root{--b:1.5px}" });
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: hedef });
} else {
  const p = await t.newPage({ viewport: { width: 5000, height: 3500 } });
  await p.goto(adres(`${ad}.html`));
  await p.evaluate(() => document.fonts.ready);
  await p.pdf({ path: `${hedef}/${ad}-100x70cm.pdf`, width: "1000mm", height: "700mm", printBackground: true, pageRanges: "1" });
  await p.addStyleTag({ content: ":root{--b:5px}" });
  await p.screenshot({ path: `${hedef}/${ad}-5000x3500.png` });
}
await t.close();
