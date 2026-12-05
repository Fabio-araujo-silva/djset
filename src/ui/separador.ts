import { estado } from "../estado/app";
import { h } from "./dom";
import { bytes, tempo } from "./formato";

/**
 * Sobreposição entre os pedaços de ~8 s que a IA processa. Fica fixa no
 * padrão do Demucs: um método só, sem escolha nenhuma pro usuário.
 */
export const OVERLAP = 0.25;

export interface EventosSeparador {
  aoSeparar: () => void;
  aoCancelar: () => void;
}

/** Tamanho do download do modelo, pra nota de 1ª vez. */
const DOWNLOAD = "~90 MB";

export function criarSeparador(ev: EventosSeparador): HTMLElement {
  // Separar só o loop marcado na onda: o tempo cai na proporção do trecho.
  const trecho = h(
    "button",
    {
      class: "tecla trecho",
      "aria-pressed": "false",
      title: "Separa só o trecho do loop (arraste na onda ou use LOOP)",
      onclick: () => estado.set((s) => ({ soTrecho: !s.soTrecho })),
    },
    h("span", { class: "luz" }),
    h("span", { class: "trecho-texto" }, "SÓ O LOOP"),
  );
  const trechoTexto = trecho.querySelector(".trecho-texto") as HTMLElement;

  const nota = h("p", { class: "nota" });
  const botao = h("button", { class: "tecla primaria grande separar" }, "SEPARAR ▶▶");
  botao.addEventListener("click", () => {
    if (estado.get().fase === "separando") ev.aoCancelar();
    else ev.aoSeparar();
  });

  const el = h(
    "section",
    { class: "separador rebaixo", "aria-label": "Separação" },
    h("p", { class: "etiqueta" }, "SEPARAÇÃO POR IA"),
    h("p", { class: "motor-unico" }, h("b", null, "DEMUCS V4"), h("small", null, "VOZ · BATERIA · BAIXO · OUTROS")),
    trecho,
    nota,
    botao,
  );

  const atualizar = () => {
    const s = estado.get();
    const separando = s.fase === "separando";
    botao.textContent = separando ? "CANCELAR ■" : s.fase === "separado" ? "REFAZER ▶▶" : "SEPARAR ▶▶";
    botao.classList.toggle("perigo", separando);
    botao.classList.toggle("primaria", !separando);
    botao.disabled = !separando && (s.fase === "vazio" || s.fase === "lendo");

    const temLoop = !!s.loop && s.loop.fim > s.loop.ini;
    trecho.disabled = separando || !temLoop;
    trecho.setAttribute("aria-pressed", String(s.soTrecho && temLoop));
    trechoTexto.textContent =
      temLoop && s.loop ? `SÓ O LOOP (${tempo(s.loop.fim - s.loop.ini, false)})` : "SÓ O LOOP (MARQUE NA ONDA)";

    const m = s.modelo;
    if (m.situacao === "parado") {
      nota.textContent = `Na 1ª vez baixa o modelo (${DOWNLOAD}); depois funciona offline.`;
    } else if (m.situacao === "pronto") {
      nota.textContent = `Modelo pronto${m.doCache ? " (offline)" : ""} · ${m.threads} núcleo(s).`;
    } else if (m.situacao === "baixando") {
      nota.textContent = `Baixando modelo: ${bytes(m.baixados)} de ${bytes(m.total)}.`;
    } else if (m.situacao === "abrindo") {
      nota.textContent = "Preparando o modelo...";
    } else {
      nota.textContent = "O modelo não carregou. Recarregue a página e tente de novo.";
    }
  };
  estado.assinar((s, ant) => {
    if (s.fase !== ant.fase || s.modelo !== ant.modelo || s.loop !== ant.loop || s.soTrecho !== ant.soTrecho) {
      atualizar();
    }
  });
  atualizar();
  return el;
}
