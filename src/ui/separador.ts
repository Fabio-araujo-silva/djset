import { estado } from "../estado/app";
import { lerPreferencias, salvarPreferencias } from "../estado/preferencias";
import type { Motor } from "../separation/protocolo";
import { h } from "./dom";
import { bytes } from "./formato";

export type Qualidade = "maxima" | "normal" | "rapida";

/** Sobreposição entre segmentos: mais sobreposição = mais cálculo e menos emenda. */
export const OVERLAP: Record<Qualidade, number> = { maxima: 0.5, normal: 0.25, rapida: 0.1 };

export interface EventosSeparador {
  aoSeparar: (motor: Motor, qualidade: Qualidade) => void;
  aoCancelar: () => void;
}

export function criarSeparador(ev: EventosSeparador): HTMLElement {
  const opcao = (motor: Motor, titulo: string, sub: string) =>
    h(
      "button",
      {
        class: "tecla motor",
        role: "radio",
        "aria-checked": "false",
        "data-motor": motor,
        onclick: () => {
          estado.set({ motor });
          salvarPreferencias({ motor });
        },
      },
      h("span", { class: "luz" }),
      h("span", { class: "motor-texto" }, h("b", null, titulo), h("small", null, sub)),
    );
  const ia = opcao("ia", "IA", "DEMUCS V4 · MELHOR");
  const rapido = opcao("rapido", "RÁPIDO", "ALGORITMO · SEGUNDOS");

  const qualidade = h(
    "select",
    { class: "seletor", "aria-label": "Qualidade da separação por IA" },
    h("option", { value: "normal" }, "PADRÃO (25%)"),
    h("option", { value: "maxima" }, "MÁXIMA (50%, 2X MAIS LENTA)"),
    h("option", { value: "rapida" }, "ECONÔMICA (10%)"),
  ) as HTMLSelectElement;
  qualidade.value = lerPreferencias().qualidade;
  qualidade.addEventListener("change", () => salvarPreferencias({ qualidade: qualidade.value as Qualidade }));

  const nota = h("p", { class: "nota" });
  const botao = h("button", { class: "tecla primaria grande separar" }, "SEPARAR ▶▶");
  botao.addEventListener("click", () => {
    const s = estado.get();
    if (s.fase === "separando") ev.aoCancelar();
    else ev.aoSeparar(s.motor, qualidade.value as Qualidade);
  });

  const el = h(
    "section",
    { class: "separador rebaixo", "aria-label": "Separação" },
    h("p", { class: "etiqueta" }, "MOTOR"),
    h("div", { class: "motores", role: "radiogroup", "aria-label": "Motor de separação" }, ia, rapido),
    h("label", { class: "linha-qualidade" }, h("span", { class: "etiqueta" }, "SOBREPOSIÇÃO"), qualidade),
    nota,
    botao,
  );

  const atualizar = () => {
    const s = estado.get();
    for (const b of [ia, rapido]) {
      const marcado = b.dataset.motor === s.motor;
      b.setAttribute("aria-checked", String(marcado));
      b.setAttribute("aria-pressed", String(marcado));
    }
    qualidade.disabled = s.motor !== "ia" || s.fase === "separando";
    const separando = s.fase === "separando";
    botao.textContent = separando ? "CANCELAR ■" : s.fase === "separado" ? "REFAZER ▶▶" : "SEPARAR ▶▶";
    botao.classList.toggle("perigo", separando);
    botao.classList.toggle("primaria", !separando);
    botao.disabled = !separando && (s.fase === "vazio" || s.fase === "lendo");
    ia.disabled = rapido.disabled = separando;

    if (s.motor === "rapido") {
      nota.textContent = "HPSS + canal central. Instantâneo, mas vaza mais entre os stems.";
    } else if (s.modelo.situacao === "pronto") {
      nota.textContent = `Modelo pronto${s.modelo.doCache ? " (offline)" : ""} · ${s.modelo.threads} núcleo(s).`;
    } else if (s.modelo.situacao === "baixando") {
      nota.textContent = `Baixando modelo: ${bytes(s.modelo.baixados)} de ${bytes(s.modelo.total)}.`;
    } else if (s.modelo.situacao === "abrindo") {
      nota.textContent = "Preparando o modelo...";
    } else if (s.modelo.situacao === "erro") {
      nota.textContent = "O modelo não carregou. Tente de novo ou use o RÁPIDO.";
    } else {
      nota.textContent = "Na 1ª vez baixa o modelo (~90 MB); depois funciona offline.";
    }
  };
  estado.assinar((s, ant) => {
    if (s.motor !== ant.motor || s.fase !== ant.fase || s.modelo !== ant.modelo) atualizar();
  });
  atualizar();
  return el;
}
