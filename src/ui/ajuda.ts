import { limparHistorico } from "../estado/historico";
import { apagarModeloDoCache } from "../separation/carregador";
import { avisar } from "./aviso";
import { h } from "./dom";
import { bytes } from "./formato";

/** Janela de ajuda no estilo dos sistemas de 32 bits: barra de título e botão X. */
export const ATALHOS: [string, string][] = [
  ["ESPAÇO", "tocar / pausar"],
  ["HOME", "voltar ao início"],
  ["← →", "voltar / avançar 5 s"],
  ["1 2 3 4", "mudo: voz, bateria, baixo, outros"],
  ["SHIFT + 1-4", "solo do stem"],
  ["A", "acapella (só a voz)"],
  ["I", "instrumental (sem a voz)"],
  ["B", "batida (bateria + baixo)"],
  ["T", "tudo de volta"],
  ["L", "loop de 4 tempos"],
  ["ESC", "sair do loop"],
  ["O", "abrir outra música"],
  ["?", "esta ajuda"],
];

export function criarAjuda(): { el: HTMLDialogElement; abrir: () => void } {
  const fechar = h("button", { class: "janela-x", "aria-label": "Fechar", onclick: () => el.close() }, "X");
  const el = h(
    "dialog",
    { class: "janela", "aria-labelledby": "titulo-ajuda" },
    h("div", { class: "janela-titulo" }, h("span", { id: "titulo-ajuda" }, "AJUDA.TXT"), fechar),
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
        h("b", null, "IA: "),
        "Demucs v4 (Meta), o mesmo modelo de ferramentas profissionais. Na 1ª vez baixa ~90 MB e depois funciona offline. Numa CPU comum leva uns 4 minutos por minuto de música.",
      ),
      h(
        "p",
        null,
        h("b", null, "LEVE: "),
        "Spleeter (Deezer), uma IA menor: ~9x mais rápida que o Demucs (uma música de 4 min sai em 1 a 2 min) e separa um pouco pior, com mais vazamento na voz. Também baixa uma vez (~80 MB).",
      ),
      h(
        "p",
        null,
        h("b", null, "SÓ O LOOP: "),
        "marque um loop na onda (arraste, ou use LOOP) e ligue essa tecla: a separação roda só naquele trecho e o tempo cai na mesma proporção. Ótimo pra tirar a acapella do refrão.",
      ),
      h(
        "p",
        null,
        h("b", null, "SOBREPOSIÇÃO: "),
        "a IA corta a música em pedaços de ~8 s e emenda. Com mais sobreposição os pedaços se cobrem mais e a emenda fica mais limpa, mas demora mais. PADRÃO é o equilíbrio.",
      ),
      h(
        "p",
        null,
        h("b", null, "RÁPIDO: "),
        "algoritmos clássicos (HPSS + canal central). Sai em segundos, mas vaza mais um stem no outro. Bom pra pré-escuta.",
      ),
      h("p", null, "Clique na onda pra ir ao ponto; arraste pra criar um loop; duplo clique desfaz."),
      armazenamento(),
      h(
        "table",
        { class: "atalhos" },
        h("caption", null, "ATALHOS"),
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
  const apagarModelo = h("button", { class: "tecla" }, "APAGAR MODELO");
  const apagarHistorico = h("button", { class: "tecla" }, "APAGAR HISTÓRICO");
  apagarModelo.addEventListener("click", async () => {
    await apagarModeloDoCache();
    avisar("MODELO APAGADO. BAIXA DE NOVO NA PRÓXIMA SEPARAÇÃO POR IA.");
    void atualizarUso();
  });
  apagarHistorico.addEventListener("click", async () => {
    await limparHistorico();
    avisar("HISTÓRICO APAGADO.");
    void atualizarUso();
  });
  return h(
    "div",
    { class: "armazenamento" },
    h("p", null, h("b", null, "ESPAÇO: "), "o djset ocupa ", uso, " neste navegador (modelo + últimas 4 separações)."),
    h("div", { class: "grupo-teclas" }, apagarModelo, apagarHistorico),
  );
}
