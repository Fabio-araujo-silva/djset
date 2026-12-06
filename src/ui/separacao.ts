import { estado } from "../estado/app";
import { h } from "./dom";
import { bytes, restante, tempo } from "./formato";

/**
 * Sobreposição entre os pedaços de ~8 s que a IA processa. Fica fixa no
 * padrão do Demucs: um método só, sem escolha nenhuma pro usuário.
 */
export const OVERLAP = 0.25;

/** Tamanho do download do modelo, pra nota de 1ª vez. */
const DOWNLOAD = "~90 MB";

export interface EventosSeparacao {
  aoSeparar: () => void;
  aoCancelar: () => void;
}

/**
 * Cartão "Separar as faixas": aparece com a música aberta e ainda não
 * separada (ou separada só num trecho). Mostra o progresso da IA.
 */
export function criarSeparacao(ev: EventosSeparacao): HTMLElement {
  const titulo = h("h2", null, "Separar as faixas");
  const sub = h("p", { class: "separacao-sub" });
  const trecho = h(
    "button",
    {
      class: "chip",
      "aria-pressed": "false",
      title: "Separa só o trecho do loop: arraste na onda ou use os loops do player",
      onclick: () => estado.set((s) => ({ soTrecho: !s.soTrecho })),
    },
    "Só o loop",
  );
  const nota = h("span");
  const botao = h("button", { class: "botao primario grande" }, "Separar");
  botao.addEventListener("click", () => {
    if (estado.get().fase === "separando") ev.aoCancelar();
    else ev.aoSeparar();
  });

  const barra = h("i");
  const msg = h("span", { class: "progresso-msg", role: "status", "aria-live": "polite" });
  const eta = h("span", { class: "progresso-eta" });
  const progresso = h("div", { class: "progresso", hidden: true }, h("div", { class: "progresso-barra" }, barra), msg, eta);

  const opcoes = h("div", { class: "separacao-opcoes" }, trecho, nota);
  const el = h(
    "section",
    { class: "separacao", "aria-label": "Separação", hidden: true },
    h("div", null, titulo, sub),
    h("div", { class: "separacao-acoes" }, botao),
    opcoes,
    progresso,
  );

  const atualizar = () => {
    const s = estado.get();
    const separando = s.fase === "separando";
    // separado por inteiro: o cartão sai; separado só um trecho: fica, pra separar a música toda
    el.hidden = !s.audio || (!!s.stems && !s.stems.trecho && !separando);

    if (separando) {
      titulo.textContent = "Separando com IA...";
      sub.textContent = "Pode continuar ouvindo a música enquanto isso. A aba precisa ficar aberta.";
    } else if (s.stems?.trecho) {
      titulo.textContent = "Só um trecho foi separado";
      sub.textContent = `Trecho ${tempo(s.stems.trecho.ini, false)}–${tempo(s.stems.trecho.fim, false)}. Separe a música toda quando quiser.`;
    } else {
      titulo.textContent = "Separar as faixas";
      sub.textContent = "Voz, bateria, baixo e outros instrumentos, com a IA Demucs v4.";
    }
    botao.textContent = separando ? "Cancelar" : s.stems?.trecho ? "Separar a música toda" : "Separar";
    botao.className = `botao grande ${separando ? "perigo" : "primario"}`;
    botao.disabled = !separando && (s.fase === "vazio" || s.fase === "lendo");

    const temLoop = !!s.loop && s.loop.fim > s.loop.ini;
    trecho.disabled = separando || !temLoop;
    trecho.setAttribute("aria-pressed", String(s.soTrecho && temLoop));
    trecho.textContent = temLoop && s.loop ? `Só o loop (${tempo(s.loop.fim - s.loop.ini, false)})` : "Só o loop";

    const m = s.modelo;
    if (m.situacao === "parado") nota.textContent = `Na 1ª vez baixa a IA (${DOWNLOAD}); depois funciona offline.`;
    else if (m.situacao === "baixando") nota.textContent = `Baixando a IA: ${bytes(m.baixados)} de ${bytes(m.total)}.`;
    else if (m.situacao === "abrindo") nota.textContent = "Preparando a IA...";
    else if (m.situacao === "erro") nota.textContent = "A IA não carregou. Recarregue a página e tente de novo.";
    else nota.textContent = temLoop ? "" : "Pra ir mais rápido, marque um loop na onda e separe só ele.";

    const p = s.progresso;
    progresso.hidden = !separando;
    // separando, as opções não valem mais: fica só a barra
    opcoes.hidden = separando;
    barra.style.transform = `scaleX(${p ? Math.max(0, Math.min(1, p.fracao)) : 0})`;
    msg.textContent = s.erro ?? s.mensagem;
    eta.textContent = p ? (p.rotulo === "download" ? `${Math.floor(p.fracao * 100)}%` : restante(p.restante)) : "";
  };
  estado.assinar((s, a) => {
    if (
      s.fase !== a.fase ||
      s.audio !== a.audio ||
      s.stems !== a.stems ||
      s.modelo !== a.modelo ||
      s.loop !== a.loop ||
      s.soTrecho !== a.soTrecho ||
      s.progresso !== a.progresso ||
      s.mensagem !== a.mensagem ||
      s.erro !== a.erro
    ) {
      atualizar();
    }
  });
  atualizar();
  return el;
}
