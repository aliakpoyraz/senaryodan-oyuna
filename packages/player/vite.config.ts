import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      // The interface preview the build screenshots for the interface judge.
      input: { main: "index.html", onizleme: "onizleme.html" },
    },
  },
  server: { host: true },
});
