import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ensurePlayer } from "./build";
import { startServer } from "./server";

/** npm run oynatici -- <game.json> [--port N] [--derle] */

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string" },
    derle: { type: "boolean", default: false },
  },
});

const target = positionals[0];
if (!target) {
  console.error("Kullanım: npm run oynatici -- <oyun/game.json> [--port 5180] [--derle]");
  process.exit(1);
}
const gameFile = resolve(process.env.INIT_CWD ?? process.cwd(), target);
if (!existsSync(gameFile)) {
  console.error(`Oyun dosyası bulunamadı: ${gameFile}`);
  process.exit(1);
}

await ensurePlayer({ force: values.derle });

const port = values.port ? Number(values.port) : 5180;
const running = await startServer({ gameDir: dirname(gameFile), port });

const stop = async () => {
  await running.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
