// node cikti.mjs pano <png> | paneller <klasör> | onizleme <png> | baski <klasör>
import { createRequire } from "node:module";
const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
const [tur, hedef] = process.argv.slice(2);
const sayfa = new URL("afis.html", import.meta.url).href;
const t = await chromium.launch();
if (tur === "pano") {
  const p = await t.newPage({ viewport: { width: 672, height: 1116 } });
  await p.goto(new URL("pano.html", import.meta.url).href);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: hedef });
} else if (tur === "paneller") {
  const p = await t.newPage({ viewport: { width: 2349, height: 1584 } });
  await p.goto(new URL("paneller.html", import.meta.url).href);
  await p.evaluate(() => document.fonts.ready);
  for (const i of [1, 2, 3]) await p.locator(`#p${i}`).screenshot({ path: `${hedef}/panel-${i}.png` });
} else if (tur === "onizleme") {
  const p = await t.newPage({ viewport: { width: 1500, height: 1050 } });
  await p.goto(sayfa);
  await p.addStyleTag({ content: ":root{--b:1.5px}" });
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: hedef });
} else {
  const p = await t.newPage({ viewport: { width: 5000, height: 3500 } });
  await p.goto(sayfa);
  await p.evaluate(() => document.fonts.ready);
  await p.pdf({ path: `${hedef}/afis-100x70cm.pdf`, width: "1000mm", height: "700mm", printBackground: true, pageRanges: "1" });
  await p.addStyleTag({ content: ":root{--b:5px}" });
  await p.screenshot({ path: `${hedef}/afis-5000x3500.png` });
}
await t.close();
