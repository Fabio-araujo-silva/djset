import { estado } from "../estado/app";
import { criarConta, type EventosConta } from "./conta";
import { h } from "./dom";

/**
 * Barra lateral: marca, "Nova música", navegação (biblioteca e a música
 * aberta) e, no rodapé, a conta (login e plano) e a ajuda.
 */
export interface EventosLateral extends EventosConta {
  aoNova: () => void;
  aoBiblioteca: () => void;
  aoFaixa: () => void;
  aoAjuda: () => void;
}

export function criarLateral(ev: EventosLateral): HTMLElement {
  const item = (nav: string, icone: string, rotulo: string, aoClicar: () => void) =>
    h(
      "button",
      { class: "nav-item", "data-nav": nav, "aria-label": rotulo || null, onclick: aoClicar },
      h("span", { class: "nav-icone", "aria-hidden": "true" }, icone),
      h("span", null, rotulo),
    );
  const biblioteca = item("biblioteca", "▤", "Biblioteca", ev.aoBiblioteca);
  const faixa = item("faixa", "♪", "", ev.aoFaixa);
  const nomeFaixa = faixa.lastElementChild as HTMLElement;

  const el = h(
    "aside",
    { class: "lateral" },
    h(
      "div",
      { class: "logo" },
      h("span", { class: "logo-marca", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i")),
      "djset",
    ),
    h("button", { class: "botao primario", onclick: ev.aoNova }, "+ Nova música"),
    h("nav", { class: "nav", "aria-label": "Navegação" }, biblioteca, faixa),
    h(
      "div",
      { class: "lateral-rodape" },
      criarConta(ev),
      h(
        "button",
        { class: "nav-item", "aria-label": "Ajuda e atalhos", onclick: ev.aoAjuda },
        h("span", { class: "nav-icone", "aria-hidden": "true" }, "?"),
        h("span", null, "Ajuda e atalhos"),
      ),
    ),
  );

  const atualizar = () => {
    const s = estado.get();
    biblioteca.toggleAttribute("aria-current", s.tela === "biblioteca");
    if (s.tela === "biblioteca") biblioteca.setAttribute("aria-current", "page");
    faixa.hidden = !s.arquivo;
    nomeFaixa.textContent = s.arquivo?.nome ?? "";
    faixa.title = s.arquivo?.nome ?? "";
    faixa.setAttribute("aria-label", s.arquivo ? `Música aberta: ${s.arquivo.nome}` : "Música aberta");
    faixa.toggleAttribute("aria-current", s.tela === "faixa");
    if (s.tela === "faixa") faixa.setAttribute("aria-current", "page");
  };
  estado.assinar((s, a) => {
    if (s.tela !== a.tela || s.arquivo !== a.arquivo) atualizar();
  });
  atualizar();
  return el;
}
