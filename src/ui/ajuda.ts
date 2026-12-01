import { h } from "./dom";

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
        "Demucs v4 (Meta), o mesmo modelo de ferramentas profissionais. Na 1ª vez baixa ~90 MB e depois funciona offline. Leva alguns minutos numa CPU comum.",
      ),
      h(
        "p",
        null,
        h("b", null, "RÁPIDO: "),
        "algoritmos clássicos (HPSS + canal central). Sai em segundos, mas vaza mais um stem no outro. Bom pra pré-escuta.",
      ),
      h("p", null, "Clique na onda pra ir ao ponto; arraste pra criar um loop; duplo clique desfaz."),
      h(
        "table",
        { class: "atalhos" },
        h("caption", null, "ATALHOS"),
        ...ATALHOS.map(([tecla, acao]) => h("tr", null, h("th", null, h("kbd", null, tecla)), h("td", null, acao))),
      ),
    ),
  ) as HTMLDialogElement;
  // clique fora da janela fecha
  el.addEventListener("click", (ev) => {
    if (ev.target === el) el.close();
  });
  return { el, abrir: () => el.showModal() };
}
