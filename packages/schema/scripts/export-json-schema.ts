import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as z from "zod";
import { Game } from "../src/game";

// Writes the JSON Schema next to the package: editors validate game.json against it,
// and the pipeline hands it to agents as their output contract.
const target = fileURLToPath(new URL("../game.schema.json", import.meta.url));
const schema = z.toJSONSchema(Game, { reused: "ref" });
writeFileSync(target, `${JSON.stringify(schema, null, 2)}\n`);
console.log(`yazıldı: ${target}`);
