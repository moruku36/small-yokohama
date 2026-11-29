import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  root: __dirname,
  resolve: {
    alias: {
      "@small-yokohama/core": resolve(__dirname, "../packages/core/src/index.ts"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // the deep-zoom library rarely changes: keep it cached across app deploys
        manualChunks: { openseadragon: ["openseadragon"] },
      },
    },
  },
  server: {
    port: 5173,
  },
});
