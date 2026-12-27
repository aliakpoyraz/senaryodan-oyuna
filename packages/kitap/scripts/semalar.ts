import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import * as z from "zod";
import { UiDesign } from "../src/arayuz";
import { Approval, Brief, KK1Rubric, Request, Treatment, World } from "../src/book";
import {
  AudioGlobal,
  AudioNode,
  CastList,
  Continuity,
  Direction,
  Extras,
  Ozet,
  Reading,
  ReleaseApproval,
  ScenePatch,
  Structure,
  VisualGlobal,
  VisualNode,
  VisualReview,
  Yorum,
} from "../src/parts";

// The agents' output contracts: each agent reads its schema before writing.
// Target: KITAP_STUDIO/schemas, else the first argument, else the repo's studio/schemas.
const studio = process.env.KITAP_STUDIO ?? process.argv[2] ?? fileURLToPath(new URL("../../../studio/", import.meta.url));
const dir = `${join(studio, "schemas")}/`;
const schemas: Record<string, z.ZodType> = {
  istek: Request,
  fikir: Brief,
  dunya: World,
  tretman: Treatment,
  kk1: KK1Rubric,
  onay1: Approval,
  yapi: Structure,
  kadro: CastList,
  yonetim: Direction,
  onay2: Approval,
  sahne: ScenePatch,
  kk4: Continuity,
  okur: Reading,
  ekler: Extras,
  yorum: Yorum,
  ozet: Ozet,
  "gorsel-genel": VisualGlobal,
  "gorsel-dugum": VisualNode,
  "ses-genel": AudioGlobal,
  "ses-dugum": AudioNode,
  arayuz: UiDesign,
  "onay-arayuz": Approval,
  onay3: Approval,
  kk5: VisualReview,
  onay4: ReleaseApproval,
};
for (const [name, schema] of Object.entries(schemas)) {
  const json = z.toJSONSchema(schema, { unrepresentable: "any", reused: "ref" });
  writeFileSync(`${dir}${name}.schema.json`, `${JSON.stringify(json, null, 2)}\n`);
}
console.log(`yazıldı: ${Object.keys(schemas).length} şema → ${dir}`);
