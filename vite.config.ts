import { defineConfig } from "vite";

// O onnxruntime-web só usa várias threads com SharedArrayBuffer, que o
// navegador libera apenas em páginas "cross-origin isolated". Esses dois
// cabeçalhos fazem isso no servidor de desenvolvimento e no preview.
const isolamento = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  server: { port: 5190, headers: isolamento },
  preview: { port: 5191, headers: isolamento },
  worker: { format: "es" },
  // O onnxruntime-web acha o próprio .wasm por import.meta.url; o
  // pré-empacotamento do vite quebraria esse caminho no dev.
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  build: { target: "es2022", sourcemap: true },
});
