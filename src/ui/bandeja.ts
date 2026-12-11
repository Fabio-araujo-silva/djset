import { h } from "./dom";

/**
 * Área de envio da biblioteca: clique, Enter ou arrastar e soltar (em
 * qualquer lugar da página).
 */
const ACEITOS = "audio/*,.mp3,.wav,.flac,.ogg,.oga,.m4a,.aac,.opus,.aif,.aiff,.webm";

export function criarBandeja(aoArquivo: (f: File) => void): HTMLElement {
  const entrada = h("input", { type: "file", accept: ACEITOS, class: "oculto", tabindex: "-1" });
  entrada.addEventListener("change", () => {
    const f = entrada.files?.[0];
    if (f) aoArquivo(f);
    entrada.value = "";
  });

  return h(
    "div",
    {
      class: "envio",
      role: "button",
      tabindex: "0",
      "aria-label": "Enviar uma música: clique ou arraste o arquivo pra cá",
      onclick: () => entrada.click(),
      onkeydown: (ev: KeyboardEvent) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          entrada.click();
        }
      },
    },
    h("div", { class: "envio-icone", "aria-hidden": "true" }, "♪"),
    h("p", { class: "envio-titulo" }, "Arraste uma música pra cá"),
    h("p", { class: "envio-sub" }, "A IA separa em voz, bateria, baixo e outros instrumentos"),
    h("span", { class: "botao primario" }, "Escolher arquivo"),
    h("p", { class: "envio-privado" }, "MP3, WAV, FLAC, OGG, M4A · ouvir e analisar fica no seu navegador; separar envia a música pro servidor"),
    entrada,
  );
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
