import { limparHistorico } from "../estado/historico";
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
        "O djset separa uma música em voz, bateria, baixo e o resto. Abrir, ouvir, BPM e tom ficam no seu navegador. Separar envia a música pra um servidor com placa de vídeo (Modal): o djset não guarda cópia dela, e o resultado fica lá só temporariamente.",
      ),
      h(
        "p",
        null,
        h("b", null, "Separação: "),
        "Mel-Band RoFormer pra voz e HTDemucs pra bateria e baixo. Precisa entrar com o Google: são 2 músicas grátis por mês, e o premium (sem limite) é liberado pelo Fabio. Reabrir uma música da biblioteca não gasta nada.",
      ),
      h(
        "p",
        null,
        h("b", null, "Só o loop: "),
        "marque um loop (arraste na onda ou use os botões de loop do player) e ligue essa opção: a separação roda só naquele trecho e fica mais rápida. Conta como uma música do mês.",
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
  const apagarHistorico = h("button", { class: "botao" }, "Limpar a biblioteca");
  apagarHistorico.addEventListener("click", async () => {
    await limparHistorico();
    avisar("Biblioteca limpa.");
    void atualizarUso();
  });
  return h(
    "div",
    { class: "armazenamento" },
    h("p", null, h("b", null, "Espaço: "), "o djset ocupa ", uso, " neste navegador (os stems das últimas 4 músicas)."),
    h("div", { class: "acoes" }, apagarHistorico),
  );
}
