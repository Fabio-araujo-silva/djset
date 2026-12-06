import { estado } from "../estado/app";
import { h } from "./dom";
import { tempo } from "./formato";

/**
 * Topo da tela da música: voltar pra biblioteca, título, BPM (com ½ e ×2
 * pra corrigir a oitava), tom na roda Camelot, duração e o botão Exportar.
 */
export interface EventosTopo {
  aoVoltar: () => void;
  aoExportar: () => void;
  aoCorrigirBpm: (fator: number) => void;
}

export function criarFaixaTopo(ev: EventosTopo): HTMLElement {
  const titulo = h("h1");
  const bpm = h("span", null, "--");
  const tom = h("span", null, "--");
  const duracao = h("span", null, "--:--");
  // o detector às vezes erra a oitava do andamento (87 × 174): o DJ corrige
  const metade = h("button", { class: "dado-oitava", title: "Metade do BPM", "aria-label": "Metade do BPM", onclick: () => ev.aoCorrigirBpm(0.5) }, "½");
  const dobro = h("button", { class: "dado-oitava", title: "Dobro do BPM", "aria-label": "Dobro do BPM", onclick: () => ev.aoCorrigirBpm(2) }, "×2");
  const exportar = h("button", { class: "botao primario exportar-botao", onclick: ev.aoExportar }, "⤓ Exportar");

  const el = h(
    "header",
    { class: "faixa-topo" },
    h("button", { class: "icone-botao", title: "Voltar pra biblioteca", "aria-label": "Voltar pra biblioteca", onclick: ev.aoVoltar }, "←"),
    h(
      "div",
      { class: "faixa-titulo" },
      titulo,
      h(
        "div",
        { class: "faixa-dados" },
        h("span", { class: "dado" }, h("b", null, "BPM"), bpm, metade, dobro),
        h("span", { class: "dado" }, h("b", null, "Tom"), tom),
        h("span", { class: "dado" }, h("b", null, "Duração"), duracao),
      ),
    ),
    exportar,
  );

  const atualizar = () => {
    const s = estado.get();
    titulo.textContent = s.arquivo?.nome ?? "";
    titulo.title = s.arquivo?.nome ?? "";
    duracao.textContent = s.arquivo ? tempo(s.arquivo.duracao, false) : "--:--";
    const temBpm = !!s.bpm && s.bpm.bpm > 0;
    bpm.textContent = temBpm ? s.bpm!.bpm.toFixed(2) : "--";
    bpm.title = s.bpm ? `confiança ${(s.bpm.confianca * 100).toFixed(0)}%` : "";
    metade.hidden = dobro.hidden = !temBpm;
    tom.textContent = s.tom ? `${s.tom.camelot} · ${s.tom.curto}` : "--";
    tom.title = s.tom?.nome ?? "";
    exportar.disabled = !s.stems || s.fase === "separando";
    exportar.title = s.stems ? "Baixar os stems em WAV ou MP3" : "Separe a música primeiro";
  };
  estado.assinar((s, a) => {
    if (s.arquivo !== a.arquivo || s.bpm !== a.bpm || s.tom !== a.tom || s.stems !== a.stems || s.fase !== a.fase) atualizar();
  });
  atualizar();
  return el;
}
