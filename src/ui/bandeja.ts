import { h } from "./dom";

/**
 * A "bandeja do CD": área de entrada quando não tem música. Aceita
 * arrastar e soltar em qualquer lugar da página, clique ou Enter.
 */
const ACEITOS = "audio/*,.mp3,.wav,.flac,.ogg,.oga,.m4a,.aac,.opus,.aif,.aiff,.webm";

export function criarBandeja(aoArquivo: (f: File) => void): HTMLElement {
  const entrada = h("input", { type: "file", accept: ACEITOS, class: "oculto", tabindex: "-1" });
  entrada.addEventListener("change", () => {
    const f = entrada.files?.[0];
    if (f) aoArquivo(f);
    entrada.value = "";
  });

  const el = h(
    "div",
    {
      class: "bandeja",
      role: "button",
      tabindex: "0",
      "aria-label": "Abrir uma música: clique ou arraste o arquivo pra cá",
      onclick: () => entrada.click(),
      onkeydown: (ev: KeyboardEvent) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          entrada.click();
        }
      },
    },
    h("div", { class: "disco", "aria-hidden": "true" }, h("i")),
    h("p", { class: "bandeja-titulo" }, "INSIRA UMA MÚSICA"),
    h("p", { class: "bandeja-sub" }, "a IA separa em voz, bateria, baixo e outros"),
    h("span", { class: "tecla primaria bandeja-botao", "aria-hidden": "true" }, "ESCOLHER ARQUIVO"),
    h("p", { class: "bandeja-dica" }, "ou arraste pra cá · MP3 WAV FLAC OGG M4A"),
    h("p", { class: "bandeja-privado" }, "▣ tudo roda no seu navegador, nada é enviado"),
    entrada,
  );
  return el;
}

/** Arrastar e soltar na página inteira, com destaque enquanto arrasta. */
export function ligarArrastar(raiz: HTMLElement, aoArquivo: (f: File) => void) {
  let profundidade = 0;
  const temArquivo = (ev: DragEvent) => ev.dataTransfer?.types.includes("Files");
  raiz.addEventListener("dragenter", (ev) => {
    if (!temArquivo(ev)) return;
    ev.preventDefault();
    profundidade++;
    raiz.classList.add("arrastando");
  });
  raiz.addEventListener("dragover", (ev) => {
    if (temArquivo(ev)) ev.preventDefault();
  });
  raiz.addEventListener("dragleave", () => {
    profundidade = Math.max(0, profundidade - 1);
    if (!profundidade) raiz.classList.remove("arrastando");
  });
  raiz.addEventListener("drop", (ev) => {
    ev.preventDefault();
    profundidade = 0;
    raiz.classList.remove("arrastando");
    const f = ev.dataTransfer?.files[0];
    if (f) aoArquivo(f);
  });
}
