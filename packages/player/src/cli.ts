import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DIST_DIR, startServer } from "./server";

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

const packageDir = fileURLToPath(new URL("..", import.meta.url));
if (values.derle || !existsSync(resolve(DIST_DIR, "index.html"))) {
  console.log("Oynatıcı derleniyor…");
  const { build } = await import("vite");
  await build({ root: packageDir, configFile: resolve(packageDir, "vite.config.ts"), logLevel: "warn" });
}

const port = values.port ? Number(values.port) : 5180;
const running = await startServer({ gameDir: dirname(gameFile), port });

const stop = async () => {
  await running.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
