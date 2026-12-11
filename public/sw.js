/*
 * Service worker do djset: guarda a casca do app (html, js, css, fontes)
 * pra tela abrir sem rede. Arquivos em /assets/ têm hash no nome e nunca
 * mudam, então vêm do cache; o resto tenta a rede primeiro e cai no cache
 * se estiver offline. Os pedidos pro servidor da separação (outro domínio)
 * não passam por aqui.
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

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  ev.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (url.pathname.includes("/assets/")) {
        const guardado = await cache.match(req);
        if (guardado) return guardado;
      }
      try {
        const resp = await fetch(req);
        if (resp.ok && url.search === "") await cache.put(req, resp.clone());
        return resp;
      } catch (erro) {
        const guardado =
          (await cache.match(req)) ||
          (req.mode === "navigate" ? await cache.match(new URL("./", self.registration.scope)) : undefined);
        if (guardado) return guardado;
        throw erro;
      }
    })(),
  );
});
