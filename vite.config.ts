import { defineConfig } from "vite";

const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    outDir: "dist",
    assetsInlineLimit: 0,
    sourcemap: false,
  },
  server: {
    port: 5183,
    strictPort: false,
    headers: isolationHeaders,
  },
  preview: {
    port: 4183,
    strictPort: false,
    headers: isolationHeaders,
  },
});
