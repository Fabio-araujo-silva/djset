import { estado } from "../estado/app";

/**
 * Media Session: teclas de mídia do teclado/fone e o controle de mídia do
 * sistema mostram a faixa e tocam/pausam o djset.
 */
export function ligarSessaoMidia(acoes: { tocar: () => void; pausar: () => void; inicio: () => void; buscar: (t: number) => void }) {
  if (!("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession;
  const tentar = (acao: MediaSessionAction, fn: MediaSessionActionHandler) => {
    try {
      ms.setActionHandler(acao, fn);
    } catch {
      /* ação não suportada neste navegador */
    }
  };
  tentar("play", acoes.tocar);
  tentar("pause", acoes.pausar);
  tentar("stop", acoes.pausar);
  tentar("previoustrack", acoes.inicio);
  tentar("seekto", (d) => d.seekTime !== undefined && acoes.buscar(d.seekTime));

  estado.assinar((s, a) => {
    if (s.arquivo !== a.arquivo || s.stems !== a.stems) {
      ms.metadata = s.arquivo
        ? new MediaMetadata({ title: s.arquivo.nome, artist: s.stems ? "djset · stems" : "djset", album: "djset" })
        : null;
    }
    if (s.tocando !== a.tocando) ms.playbackState = s.tocando ? "playing" : "paused";
  });
}
