import type { Api, Pessoa, Pessoas } from "../conta/api";
import { avisar } from "./aviso";
import { h, trocar } from "./dom";

/** "2 de 2", "5", conforme o plano. */
function usoDoMes(p: Pessoa): string {
  return p.limite === null ? String(p.usadas) : `${p.usadas} de ${p.limite}`;
}

/**
 * Janela do admin: quem já entrou, quanto usou no mês e quem é premium.
 * Liberar premium vale pelo e-mail, mesmo pra quem ainda não entrou.
 */
export function criarPessoas(api: Api): { el: HTMLDialogElement; abrir: () => void } {
  const resumo = h("p", null, "Carregando...");
  const corpoTabela = h("tbody");
  const email = h("input", { type: "email", class: "campo", placeholder: "e-mail do Google da pessoa", required: true, autocomplete: "off" });
  const liberar = h("button", { class: "botao primario", type: "submit" }, "Liberar premium");

  async function mudar(quem: string, ativo: boolean) {
    try {
      await api.premium(quem, ativo);
      avisar(ativo ? `Premium liberado pra ${quem}.` : `Premium tirado de ${quem}.`);
      await carregar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : String(e), "erro", 6000);
    }
  }

  function linha(p: Pessoa): HTMLElement {
    const plano = p.admin ? "Admin" : p.plano === "premium" ? "Premium" : "Grátis";
    const acao = p.admin
      ? null
      : p.plano === "premium"
        ? h("button", { class: "botao pequeno", onclick: () => void mudar(p.email, false) }, "Tirar premium")
        : h("button", { class: "botao pequeno", onclick: () => void mudar(p.email, true) }, "Dar premium");
    return h(
      "tr",
      null,
      h("td", null, h("b", null, p.nome || p.email), p.nome ? h("span", null, p.email) : null, p.nunca_entrou ? h("span", null, "ainda não entrou") : null),
      h("td", null, plano),
      h("td", null, p.nunca_entrou ? "" : usoDoMes(p)),
      h("td", null, p.nunca_entrou ? "" : String(p.total)),
      h("td", null, acao),
    );
  }

  function mostrar(d: Pessoas) {
    resumo.textContent = `${d.pessoas.length} ${d.pessoas.length === 1 ? "pessoa" : "pessoas"}. Separações grátis neste mês: ${d.gratis_no_mes} de ${d.teto_gratis} (teto geral).`;
    trocar(corpoTabela, ...d.pessoas.map(linha));
  }

  async function carregar() {
    try {
      mostrar(await api.pessoas());
    } catch (e) {
      resumo.textContent = e instanceof Error ? e.message : String(e);
      trocar(corpoTabela);
    }
  }

  const form = h("form", { class: "pessoas-form" }, email, liberar);
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const quem = email.value.trim().toLowerCase();
    if (!quem) return;
    email.value = "";
    void mudar(quem, true);
  });

  const el = h(
    "dialog",
    { class: "janela janela-larga", "aria-labelledby": "titulo-pessoas" },
    h(
      "div",
      { class: "janela-titulo" },
      h("span", { id: "titulo-pessoas" }, "Pessoas"),
      h("button", { class: "icone-botao", "aria-label": "Fechar", onclick: () => el.close() }, "✕"),
    ),
    h(
      "div",
      { class: "janela-corpo" },
      h("p", null, "Conta grátis separa 2 músicas por mês. Premium não tem limite, e só você libera."),
      form,
      resumo,
      h(
        "table",
        { class: "pessoas" },
        h("thead", null, h("tr", null, h("th", null, "Quem"), h("th", null, "Plano"), h("th", null, "No mês"), h("th", null, "Total"), h("th", null, ""))),
        corpoTabela,
      ),
    ),
  ) as HTMLDialogElement;
  el.addEventListener("click", (ev) => {
    if (ev.target === el) el.close();
  });
  return {
    el,
    abrir: () => {
      el.showModal();
      void carregar();
    },
  };
}
