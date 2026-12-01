import { h } from "./dom";

/** Aviso flutuante curto (toast), com fila de um só: o novo substitui o velho. */
const el = h("div", { class: "aviso", role: "status", "aria-live": "polite", hidden: true });
let timer: ReturnType<typeof setTimeout> | undefined;

export function elementoAviso(): HTMLElement {
  return el;
}

export function avisar(texto: string, tipo: "info" | "erro" = "info", ms = 3200) {
  el.textContent = texto;
  el.dataset.tipo = tipo;
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), ms);
}
