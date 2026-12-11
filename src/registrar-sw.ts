/**
 * Registra o service worker (só no build de produção): ele guarda a casca
 * do app, então a tela abre mesmo sem rede. Separar precisa de internet.
 */
declare const __VERSAO__: string;

export function registrarServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js?v=${__VERSAO__}`, { scope: import.meta.env.BASE_URL })
    .catch(() => {
      /* sem SW: o app funciona, só não abre offline */
    });
}
