import { FORMATOS, type Formato } from "../audio/exportar";
import { estado, STEMS } from "../estado/app";
import { lerPreferencias, salvarPreferencias } from "../estado/preferencias";
import { h } from "./dom";

/**
 * Janela "Exportar": escolhe o formato (só WAV ou MP3) e o que baixar:
 * cada stem, acapella, instrumental ou tudo num .zip.
 */
const INFO: Record<Formato, [string, string]> = {
  wav: ["WAV", "24 bits, sem perda"],
  mp3: ["MP3", "320 kbps, arquivo leve"],
};

export function criarJanelaExportar(aoExportar: (pacote: string) => void): { el: HTMLDialogElement; abrir: () => void } {
  const botoesFormato = FORMATOS.map((f) =>
    h(
      "button",
      {
        class: "exp-formato",
        role: "radio",
        "data-formato": f,
        onclick: () => {
          salvarPreferencias({ formato: f });
          marcar();
        },
      },
      h("b", null, INFO[f][0]),
      h("small", null, INFO[f][1]),
    ),
  );
  const marcar = () => {
    const atual = lerPreferencias().formato;
    for (const b of botoesFormato) b.setAttribute("aria-checked", String(b.dataset.formato === atual));
  };

  const item = (pacote: string, rotulo: string, dica: string, cor?: string, destaque = false) =>
    h(
      "button",
      {
        class: `exp-item${destaque ? " destaque" : ""}`,
        "data-pacote": pacote,
        style: cor ? ({ "--cor": cor } as unknown as Partial<CSSStyleDeclaration>) : undefined,
        onclick: () => {
          el.close();
          aoExportar(pacote);
        },
      },
      h("i", { "aria-hidden": "true" }),
      h("span", null, rotulo),
      h("small", null, dica),
    );

  const itens = [
    item("todos", "Tudo num .zip", "4 stems + instrumental", "var(--acento)", true),
    item("acapella", "Acapella", "só a voz", "var(--voz)"),
    item("instrumental", "Instrumental", "tudo menos a voz", "var(--mix)"),
    ...STEMS.map((s) => item(s.id, s.rotulo, "stem sozinho", s.cor)),
  ];

  const el = h(
    "dialog",
    { class: "janela", "aria-labelledby": "titulo-exportar" },
    h(
      "div",
      { class: "janela-titulo" },
      h("span", { id: "titulo-exportar" }, "Exportar"),
      h("button", { class: "icone-botao", "aria-label": "Fechar", onclick: () => el.close() }, "✕"),
    ),
    h(
      "div",
      { class: "janela-corpo" },
      h(
        "div",
        { class: "exp-secao" },
        h("h3", null, "Formato"),
        h("div", { class: "exp-formatos", role: "radiogroup", "aria-label": "Formato do arquivo" }, ...botoesFormato),
      ),
      h("div", { class: "exp-secao" }, h("h3", null, "O que baixar"), h("div", { class: "exp-itens" }, ...itens)),
    ),
  ) as HTMLDialogElement;
  el.addEventListener("click", (ev) => {
    if (ev.target === el) el.close();
  });

  return {
    el,
    abrir: () => {
      if (!estado.get().stems) return;
      marcar();
      el.showModal();
    },
  };
}
