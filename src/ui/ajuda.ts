import { limparHistorico } from "../estado/historico";
import { apagarModeloDoCache } from "../separation/carregador";
import { avisar } from "./aviso";
import { h } from "./dom";
import { bytes } from "./formato";

/** Janela de ajuda: como funciona, espaço usado e atalhos de teclado. */
export const ATALHOS: [string, string][] = [
  ["Espaço", "tocar / pausar"],
  ["Home", "voltar ao início"],
  ["← →", "voltar / avançar 5 s"],
  ["1 2 3 4", "mudo: voz, bateria, baixo, outros"],
  ["Shift + 1-4", "solo do stem"],
  ["A", "acapella (só a voz)"],
  ["I", "instrumental (sem a voz)"],
  ["B", "batida (bateria + baixo)"],
  ["T", "tudo de volta"],
  ["L", "loop de 4 tempos"],
  ["Esc", "sair do loop"],
  ["O", "enviar outra música"],
  ["?", "esta ajuda"],
];

export function criarAjuda(): { el: HTMLDialogElement; abrir: () => void } {
  const fechar = h("button", { class: "icone-botao", "aria-label": "Fechar", onclick: () => el.close() }, "✕");
  const el = h(
    "dialog",
    { class: "janela", "aria-labelledby": "titulo-ajuda" },
    h("div", { class: "janela-titulo" }, h("span", { id: "titulo-ajuda" }, "Ajuda"), fechar),
    h(
      "div",
      { class: "janela-corpo" },
      h(
        "p",
        null,
        "O djset separa uma música em voz, bateria, baixo e o resto. Tudo roda no seu navegador: o arquivo nunca sai do seu computador.",
      ),
      h(
        "p",
        null,
        h("b", null, "Separação: "),
        "Demucs v4 (Meta), o mesmo modelo de ferramentas profissionais. Na 1ª vez baixa ~90 MB e depois funciona offline. Numa CPU comum leva uns 4 minutos por minuto de música.",
      ),
      h(
        "p",
        null,
        h("b", null, "Só o loop: "),
        "marque um loop (arraste na onda ou use os botões de loop do player) e ligue essa opção: a separação roda só naquele trecho e o tempo cai na mesma proporção. Ótimo pra tirar a acapella do refrão.",
      ),
      h("p", null, h("b", null, "Na onda: "), "clique pra ir ao ponto, arraste pra criar um loop, duplo clique desfaz."),
      armazenamento(),
      h(
        "table",
        { class: "atalhos" },
        h("caption", null, "Atalhos de teclado"),
        ...ATALHOS.map(([tecla, acao]) => h("tr", null, h("th", null, h("kbd", null, tecla)), h("td", null, acao))),
      ),
    ),
  ) as HTMLDialogElement;
  el.addEventListener("toggle", () => {
    if (el.open) void atualizarUso();
  });
  // clique fora da janela fecha
  el.addEventListener("click", (ev) => {
    if (ev.target === el) el.close();
  });
  return { el, abrir: () => el.showModal() };
}

/** Uso de disco do djset e botões pra liberar espaço. */
const uso = h("span", null, "...");
async function atualizarUso() {
  try {
    const e = await navigator.storage?.estimate?.();
    uso.textContent = e?.usage !== undefined ? bytes(e.usage) : "desconhecido";
  } catch {
    uso.textContent = "desconhecido";
  }
}

function armazenamento(): HTMLElement {
  const apagarModelo = h("button", { class: "botao" }, "Apagar a IA baixada");
  const apagarHistorico = h("button", { class: "botao" }, "Limpar a biblioteca");
  apagarModelo.addEventListener("click", async () => {
    await apagarModeloDoCache();
    avisar("IA apagada. Ela baixa de novo na próxima separação.");
    void atualizarUso();
  });
  apagarHistorico.addEventListener("click", async () => {
    await limparHistorico();
    avisar("Biblioteca limpa.");
    void atualizarUso();
  });
  return h(
    "div",
    { class: "armazenamento" },
    h("p", null, h("b", null, "Espaço: "), "o djset ocupa ", uso, " neste navegador (a IA + os stems das últimas 4 músicas)."),
    h("div", { class: "acoes" }, apagarModelo, apagarHistorico),
  );
}
