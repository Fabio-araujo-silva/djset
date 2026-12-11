import { sobram, type Conta } from "../conta/api";
import { estado } from "../estado/app";
import { h, trocar } from "./dom";

/** "Grátis · sobra 1 de 2 este mês", "Premium · sem limite", "Admin · sem limite". */
export function rotuloPlano(c: Conta): string {
  if (c.admin) return "Admin · sem limite";
  if (c.limite === null) return "Premium · sem limite";
  const s = sobram(c) ?? 0;
  return s > 0 ? `Grátis · ${s === 1 ? "sobra 1" : `sobram ${s}`} de ${c.limite} este mês` : `Grátis · ${c.limite} de ${c.limite} usadas este mês`;
}

export interface EventosConta {
  aoEntrar: () => void;
  aoSair: () => void;
  aoPessoas: () => void;
  aoTentarDeNovo: () => void;
}

/** Bloco da conta na barra lateral: entrar, quem entrou, plano e sair. */
export function criarConta(ev: EventosConta): HTMLElement {
  const el = h("div", { class: "conta", "data-situacao": "fora" });

  const atualizar = () => {
    const { situacao, dados } = estado.get().conta;
    el.dataset.situacao = situacao;
    if (situacao === "dentro" && dados) {
      trocar(
        el,
        h(
          "div",
          { class: "conta-quem", title: dados.email },
          dados.foto
            ? h("img", { class: "conta-foto", src: dados.foto, alt: "", width: 28, height: 28, referrerpolicy: "no-referrer" })
            : h("span", { class: "conta-foto", "aria-hidden": "true" }, (dados.nome || dados.email).slice(0, 1).toUpperCase()),
          h("div", { class: "conta-texto" }, h("b", null, dados.nome || dados.email), h("span", null, rotuloPlano(dados))),
        ),
        h(
          "div",
          { class: "conta-acoes" },
          dados.admin && h("button", { class: "botao pequeno", onclick: ev.aoPessoas }, "Pessoas"),
          h("button", { class: "botao pequeno", onclick: ev.aoSair }, "Sair"),
        ),
      );
    } else if (situacao === "carregando") {
      trocar(el, h("span", { class: "conta-nota" }, "Conferindo a conta..."));
    } else if (situacao === "erro") {
      trocar(
        el,
        h("span", { class: "conta-nota" }, "Não consegui falar com o servidor."),
        h("button", { class: "botao pequeno", onclick: ev.aoTentarDeNovo }, "Tentar de novo"),
      );
    } else {
      trocar(
        el,
        h("button", { class: "botao", onclick: ev.aoEntrar }, "Entrar com Google"),
        h("span", { class: "conta-nota" }, "Pra separar músicas. São 2 grátis por mês."),
      );
    }
  };
  estado.observar((s) => s.conta, atualizar);
  atualizar();
  return el;
}
