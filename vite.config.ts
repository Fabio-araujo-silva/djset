import { defineConfig } from "vite";

export default defineConfig({
  // versão do build: o service worker usa pra separar caches de deploys
  define: { __VERSAO__: JSON.stringify(Date.now().toString(36)) },
  server: { port: 5190 },
  preview: { port: 5191 },
  build: { target: "es2022", sourcemap: true },
});
