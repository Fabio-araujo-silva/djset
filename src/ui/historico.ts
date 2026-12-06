import { apagarFaixa, type FaixaListada, listarFaixas } from "../estado/historico";
import { h } from "./dom";
import { tempo } from "./formato";

/**
 * Lista das faixas já separadas, com BPM e tom (Camelot) de cada uma.
 * As que ainda têm os stems guardados abrem na hora; as mais antigas
 * mostram só a ficha (os stems saíram pra liberar espaço).
 */
export interface Historico {
  el: HTMLElement;
  atualizar(): Promise<void>;
}

const quando = (ms: number) => {
  const d = new Date(ms);
  const dd = (n: number) => String(n).padStart(2, "0");
  return `${dd(d.getDate())}/${dd(d.getMonth() + 1)} ${dd(d.getHours())}:${dd(d.getMinutes())}`;
};

export function criarHistorico(aoAbrir: (f: FaixaListada) => void): Historico {
  const lista = h("ol", { class: "hist-lista" });
  const vazio = h("p", { class: "hist-vazio" }, "Nenhuma música separada ainda. As que você separar aparecem aqui, com BPM e tom.");
  const contagem = h("span", { class: "hist-contagem" });
  const el = h(
    "section",
    { class: "biblioteca-lista", "aria-label": "Suas músicas" },
    h("h2", null, "Suas músicas", contagem),
    h(
      "div",
      { class: "hist-cabeca", "aria-hidden": "true" },
      h("span", null, "Título"),
      h("span", null, "BPM"),
      h("span", null, "Tom"),
      h("span", null, "Duração"),
      h("span", null, "Data"),
    ),
    lista,
    vazio,
  );

  const linha = (f: FaixaListada) => {
    const abrir = h(
      "button",
      {
        class: "hist-abrir",
        title: f.temStems
          ? "Abrir os stems (carrega na hora)"
          : "Os stems dessa saíram pra liberar espaço: abra o arquivo de novo pra separar",
        onclick: () => aoAbrir(f),
      },
      h(
        "span",
        { class: "hist-nome" },
        h("span", { class: "hist-capa", "aria-hidden": "true" }, f.temStems ? "▶" : "♪"),
        h("span", { class: "hist-nome-texto" }, f.nome),
        f.trecho && h("span", { class: "hist-trecho" }, `trecho ${tempo(f.trecho.ini, false)}–${tempo(f.trecho.fim, false)}`),
      ),
      h("span", { class: "hist-bpm" }, f.bpm ? f.bpm.toFixed(1) : "--"),
      h("span", { class: "hist-tom", title: f.tom?.nome ?? "" }, f.tom ? `${f.tom.camelot} ${f.tom.curto}` : "--"),
      h("span", { class: "hist-dur" }, tempo(f.duracao, false)),
      h("span", { class: "hist-quando" }, quando(f.quando)),
    );
    const apagar = h(
      "button",
      {
        class: "hist-apagar icone-botao",
        title: "Tirar da biblioteca",
        "aria-label": `Tirar ${f.nome} da biblioteca`,
        onclick: async () => {
          await apagarFaixa(f.chave);
          await atualizar();
        },
      },
      "✕",
    );
    return h("li", { class: "hist-item", "data-stems": String(f.temStems) }, abrir, apagar);
  };

  async function atualizar() {
    const faixas = await listarFaixas();
    lista.replaceChildren(...faixas.map(linha));
    vazio.hidden = faixas.length > 0;
    el.toggleAttribute("data-vazio", faixas.length === 0);
    contagem.textContent = faixas.length ? String(faixas.length) : "";
  }
  void atualizar();
  return { el, atualizar };
}
