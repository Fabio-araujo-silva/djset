import { FORMATOS, type Formato } from "../audio/exportar";
import { estado } from "../estado/app";
import { lerPreferencias, salvarPreferencias } from "../estado/preferencias";
import { h } from "./dom";

export interface EventosTransporte {
  aoInicio: () => void;
  aoTocar: () => void;
  aoParar: () => void;
  aoLoop: (batidas: number | null) => void;
  aoExportar: (pacote: "todos" | "acapella" | "instrumental") => void;
}

const LOOPS = [1, 4, 8, 16];

export function criarTransporte(ev: EventosTransporte): HTMLElement {
  const inicio = h("button", { class: "tecla redonda", title: "Voltar ao início (Home)", "aria-label": "Início", onclick: ev.aoInicio }, "⏮");
  const tocar = h("button", { class: "tecla redonda tocar", title: "Tocar / pausar (espaço)", "aria-label": "Tocar", onclick: ev.aoTocar }, "▶");
  const parar = h("button", { class: "tecla redonda", title: "Parar", "aria-label": "Parar", onclick: ev.aoParar }, "■");

  const botoesLoop = LOOPS.map((n) =>
    h("button", { class: "tecla", "data-batidas": n, title: `Loop de ${n} tempo(s)`, onclick: () => ev.aoLoop(n) }, String(n)),
  );
  const sairLoop = h("button", { class: "tecla", title: "Sair do loop (duplo clique na onda)", onclick: () => ev.aoLoop(null) }, "SAIR");

  // Só dois formatos: WAV (sem perda) e MP3 320 (leve). Fica guardado.
  const DICA: Record<Formato, string> = { wav: "WAV 24 bits: sem perda, qualidade de estúdio", mp3: "MP3 320 kbps: arquivo leve que toca em tudo" };
  const botoesFormato = FORMATOS.map((f) =>
    h(
      "button",
      {
        class: "tecla formato",
        role: "radio",
        "data-formato": f,
        title: DICA[f],
        onclick: () => {
          salvarPreferencias({ formato: f });
          atualizar();
        },
      },
      f.toUpperCase(),
    ),
  );
  const exp = (pacote: "todos" | "acapella" | "instrumental", rotulo: string, dica: string, classe = "tecla") =>
    h("button", { class: classe, title: dica, onclick: () => ev.aoExportar(pacote) }, rotulo);
  const botoesExp = [
    exp("acapella", "ACAPELLA", "Baixar só a voz"),
    exp("instrumental", "INSTRUM.", "Baixar tudo menos a voz"),
    exp("todos", "TODOS · ZIP", "Baixar os 4 stems + instrumental num .zip", "tecla primaria"),
  ];

  const el = h(
    "section",
    { class: "transporte rebaixo", "aria-label": "Transporte e exportação" },
    h("p", { class: "etiqueta" }, "TRANSPORTE"),
    h("div", { class: "botoes-transporte" }, inicio, tocar, parar),
    h("p", { class: "etiqueta" }, "LOOP (TEMPOS)"),
    h("div", { class: "grupo-teclas loops" }, ...botoesLoop, sairLoop),
    h(
      "div",
      { class: "bloco-gravar" },
      h("p", { class: "etiqueta" }, "GRAVAR EM"),
      h("div", { class: "grupo-teclas formatos", role: "radiogroup", "aria-label": "Formato do arquivo" }, ...botoesFormato),
      h("div", { class: "grupo-teclas exportar" }, ...botoesExp),
    ),
  );

  let loopAtivo: number | null = null;
  const atualizar = () => {
    const s = estado.get();
    const temAudio = !!s.audio;
    for (const b of [inicio, tocar, parar, ...botoesLoop, sairLoop]) b.disabled = !temAudio;
    for (const b of [...botoesExp, ...botoesFormato]) b.disabled = !s.stems || s.fase === "separando";
    const formato = lerPreferencias().formato;
    for (const b of botoesFormato) {
      const marcado = b.dataset.formato === formato;
      b.setAttribute("aria-checked", String(marcado));
      b.setAttribute("aria-pressed", String(marcado));
    }
    tocar.textContent = s.tocando ? "❚❚" : "▶";
    tocar.setAttribute("aria-label", s.tocando ? "Pausar" : "Tocar");
    tocar.setAttribute("aria-pressed", String(s.tocando));
    if (!s.loop) loopAtivo = null;
    for (const b of botoesLoop) b.setAttribute("aria-pressed", String(Number(b.dataset.batidas) === loopAtivo));
    sairLoop.disabled = !s.loop;
  };
  for (const b of botoesLoop) b.addEventListener("click", () => {
    loopAtivo = Number(b.dataset.batidas);
    atualizar();
  });
  estado.assinar((s, a) => {
    if (s.tocando !== a.tocando || s.audio !== a.audio || s.stems !== a.stems || s.fase !== a.fase || s.loop !== a.loop) atualizar();
  });
  atualizar();
  return el;
}
