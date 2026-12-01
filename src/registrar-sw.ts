/**
 * Registra o service worker (só no build de produção). Se a página ainda
 * não está isolada mas o SW já controla a aba, recarrega uma vez: a nova
 * carga vem com COOP/COEP injetados e libera as threads da IA.
 */
declare const __VERSAO__: string;

export function registrarServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const CHAVE = "djset:recarregou-pra-isolar";

  const talvezRecarregar = () => {
    if (globalThis.crossOriginIsolated || sessionStorage.getItem(CHAVE)) return;
    sessionStorage.setItem(CHAVE, "1");
    location.reload();
  };

  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js?v=${__VERSAO__}`, { scope: import.meta.env.BASE_URL })
    .then(() => {
      if (navigator.serviceWorker.controller) talvezRecarregar();
      navigator.serviceWorker.addEventListener("controllerchange", talvezRecarregar);
    })
    .catch(() => {
      /* sem SW: o app funciona, só sem offline e talvez em 1 thread */
    });
}
