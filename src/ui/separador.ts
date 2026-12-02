import { estado, modeloDoMotor } from "../estado/app";
import { lerPreferencias, salvarPreferencias } from "../estado/preferencias";
import type { Motor } from "../separation/protocolo";
import { h } from "./dom";
import { bytes, tempo } from "./formato";

export type Qualidade = "maxima" | "normal" | "rapida";

/** Sobreposição entre segmentos: mais sobreposição = mais cálculo e menos emenda. */
export const OVERLAP: Record<Qualidade, number> = { maxima: 0.5, normal: 0.25, rapida: 0.1 };

export interface EventosSeparador {
  aoSeparar: (motor: Motor, qualidade: Qualidade) => void;
  aoCancelar: () => void;
}

/** Tamanho do download de cada motor, pra nota de 1ª vez. */
const DOWNLOAD: Record<Exclude<Motor, "rapido">, string> = { ia: "~90 MB", leve: "~80 MB" };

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
  const leve = opcao("leve", "LEVE", "SPLEETER · ~9X MAIS RÁPIDO");
  const rapido = opcao("rapido", "RÁPIDO", "ALGORITMO · SEGUNDOS");
  const motores = [ia, leve, rapido];

  const qualidade = h(
    "select",
    { class: "seletor", "aria-label": "Sobreposição entre os pedaços da IA" },
    h("option", { value: "normal" }, "PADRÃO (25%)"),
    h("option", { value: "maxima" }, "MÁXIMA (50%, 2X MAIS LENTA)"),
    h("option", { value: "rapida" }, "ECONÔMICA (10%)"),
  ) as HTMLSelectElement;
  qualidade.value = lerPreferencias().qualidade;
  qualidade.addEventListener("change", () => salvarPreferencias({ qualidade: qualidade.value as Qualidade }));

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
    const s = estado.get();
    if (s.fase === "separando") ev.aoCancelar();
    else ev.aoSeparar(s.motor, qualidade.value as Qualidade);
  });

  const el = h(
    "section",
    { class: "separador rebaixo", "aria-label": "Separação" },
    h("p", { class: "etiqueta" }, "MOTOR"),
    h("div", { class: "motores", role: "radiogroup", "aria-label": "Motor de separação" }, ...motores),
    h("label", { class: "linha-qualidade" }, h("span", { class: "etiqueta" }, "SOBREPOSIÇÃO"), qualidade),
    trecho,
    nota,
    botao,
  );

  const atualizar = () => {
    const s = estado.get();
    for (const b of motores) {
      const marcado = b.dataset.motor === s.motor;
      b.setAttribute("aria-checked", String(marcado));
      b.setAttribute("aria-pressed", String(marcado));
    }
    const separando = s.fase === "separando";
    qualidade.disabled = s.motor !== "ia" || separando;
    botao.textContent = separando ? "CANCELAR ■" : s.fase === "separado" ? "REFAZER ▶▶" : "SEPARAR ▶▶";
    botao.classList.toggle("perigo", separando);
    botao.classList.toggle("primaria", !separando);
    botao.disabled = !separando && (s.fase === "vazio" || s.fase === "lendo");
    for (const b of motores) b.disabled = separando;

    const temLoop = !!s.loop && s.loop.fim > s.loop.ini;
    trecho.disabled = separando || !temLoop;
    trecho.setAttribute("aria-pressed", String(s.soTrecho && temLoop));
    trechoTexto.textContent =
      temLoop && s.loop ? `SÓ O LOOP (${tempo(s.loop.fim - s.loop.ini, false)})` : "SÓ O LOOP (MARQUE NA ONDA)";

    const m = modeloDoMotor(s);
    if (s.motor === "rapido") {
      nota.textContent = "HPSS + canal central. Instantâneo, mas vaza mais entre os stems.";
    } else if (!m || m.situacao === "parado") {
      nota.textContent = `Na 1ª vez baixa o modelo (${DOWNLOAD[s.motor]}); depois funciona offline.`;
    } else if (m.situacao === "pronto") {
      nota.textContent = `Modelo pronto${m.doCache ? " (offline)" : ""} · ${m.threads} núcleo(s).`;
    } else if (m.situacao === "baixando") {
      nota.textContent = `Baixando modelo: ${bytes(m.baixados)} de ${bytes(m.total)}.`;
    } else if (m.situacao === "abrindo") {
      nota.textContent = "Preparando o modelo...";
    } else {
      nota.textContent = "O modelo não carregou. Tente de novo ou use o RÁPIDO.";
    }
  };
  estado.assinar((s, ant) => {
    if (
      s.motor !== ant.motor ||
      s.fase !== ant.fase ||
      s.modelos !== ant.modelos ||
      s.loop !== ant.loop ||
      s.soTrecho !== ant.soTrecho
    ) {
      atualizar();
    }
  });
  atualizar();
  return el;
}
