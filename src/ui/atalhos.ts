import type { Preset } from "../audio/mixagem";
import { estado, STEMS } from "../estado/app";

export interface AcoesAtalho {
  alternarPlay: () => void;
  buscar: (delta: number) => void;
  inicio: () => void;
  mudo: (id: string) => void;
  solo: (id: string) => void;
  preset: (p: Preset) => void;
  loop: (batidas: number | null) => void;
  abrir: () => void;
  ajuda: () => void;
}

/** Teclado de DJ: ver ATALHOS em ui/ajuda.ts. */
export function ligarAtalhos(a: AcoesAtalho) {
  document.addEventListener("keydown", (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const alvo = ev.target as HTMLElement | null;
    // não rouba teclas de campos de texto e seletores
    if (alvo && (alvo.tagName === "INPUT" || alvo.tagName === "SELECT" || alvo.tagName === "TEXTAREA")) {
      if (!(alvo instanceof HTMLInputElement && alvo.type === "range" && ev.key === " ")) return;
    }
    if (document.querySelector("dialog[open]")) return;

    const stem = STEMS.find((s) => s.tecla === ev.code.replace("Digit", ""));
    let feito = true;
    if (ev.key === " ") a.alternarPlay();
    else if (ev.key === "ArrowLeft") a.buscar(-5);
    else if (ev.key === "ArrowRight") a.buscar(5);
    else if (ev.key === "Home") a.inicio();
    else if (stem && ev.shiftKey) a.solo(stem.id);
    else if (stem) a.mudo(stem.id);
    else if (ev.key === "a" || ev.key === "A") a.preset("acapella");
    else if (ev.key === "i" || ev.key === "I") a.preset("instrumental");
    else if (ev.key === "b" || ev.key === "B") a.preset("batida");
    else if (ev.key === "t" || ev.key === "T") a.preset("tudo");
    else if (ev.key === "l" || ev.key === "L") a.loop(4);
    else if (ev.key === "Escape" && estado.get().loop) a.loop(null);
    else if (ev.key === "o" || ev.key === "O") a.abrir();
    else if (ev.key === "?") a.ajuda();
    else feito = false;
    if (feito) ev.preventDefault();
  });
}
