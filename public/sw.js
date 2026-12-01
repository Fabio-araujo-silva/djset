/*
 * Service worker do djset. Duas funções:
 *
 * 1. Offline: guarda a casca do app (html, js, css, fontes, wasm). Arquivos
 *    em /assets/ têm hash no nome e nunca mudam, então vêm do cache; o resto
 *    tenta a rede primeiro e cai no cache se estiver offline.
 * 2. Isolamento: reescreve as respostas com COOP/COEP. Assim o navegador
 *    libera SharedArrayBuffer (IA em várias threads) mesmo em hospedagem que
 *    não deixa configurar cabeçalhos, como o GitHub Pages.
 *
 * O modelo (/models/) não passa por aqui: o worker de separação já guarda
 * no próprio cache, com conferência de sha256.
 */
const VERSAO = new URL(self.location.href).searchParams.get("v") || "dev";
const CACHE = `djset-app-${VERSAO}`;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (ev) => {
  ev.waitUntil(
    (async () => {
      for (const nome of await caches.keys()) {
        if (nome.startsWith("djset-app-") && nome !== CACHE) await caches.delete(nome);
      }
      await self.clients.claim();
    })(),
  );
});

function comIsolamento(resp) {
  if (!resp || resp.status === 0 || resp.type === "opaque") return resp;
  const cab = new Headers(resp.headers);
  cab.set("Cross-Origin-Opener-Policy", "same-origin");
  cab.set("Cross-Origin-Embedder-Policy", "require-corp");
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: cab });
}

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.includes("/models/")) return;

  ev.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (url.pathname.includes("/assets/")) {
        const guardado = await cache.match(req);
        if (guardado) return comIsolamento(guardado);
      }
      try {
        const resp = await fetch(req);
        if (resp.ok && url.search === "") await cache.put(req, resp.clone());
        return comIsolamento(resp);
      } catch (erro) {
        const guardado =
          (await cache.match(req)) ||
          (req.mode === "navigate" ? await cache.match(new URL("./", self.registration.scope)) : undefined);
        if (guardado) return comIsolamento(guardado);
        throw erro;
      }
    })(),
  );
});
