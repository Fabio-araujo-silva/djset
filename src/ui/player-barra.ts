import { estado } from "../estado/app";
import { h } from "./dom";
import { tempo } from "./formato";

/**
 * Player fixo no rodapé, presente enquanto há música aberta: nome da
 * faixa, voltar/tocar/avançar, tempo com barra de posição e os loops em
 * tempos (1, 4, 8, 16) com o botão de sair do loop.
 */
export interface EventosPlayer {
  aoTocar: () => void;
  aoPular: (delta: number) => void;
  aoBuscar: (t: number) => void;
  aoLoop: (batidas: number | null) => void;
}

const LOOPS = [1, 4, 8, 16];

export interface PlayerBarra {
  el: HTMLElement;
  /** chamado a cada quadro com a posição atual */
  posicionar(t: number): void;
}

export function criarPlayerBarra(ev: EventosPlayer): PlayerBarra {
  const nome = h("div", { class: "bp-nome" });
  const sub = h("div", { class: "bp-sub" });
  const voltar = h("button", { class: "icone-botao", title: "Voltar 5 s (←)", "aria-label": "Voltar 5 segundos", onclick: () => ev.aoPular(-5) }, "↺");
  const tocar = h("button", { class: "bp-play", title: "Tocar / pausar (espaço)", "aria-label": "Tocar", onclick: ev.aoTocar }, "▶");
  const avancar = h("button", { class: "icone-botao", title: "Avançar 5 s (→)", "aria-label": "Avançar 5 segundos", onclick: () => ev.aoPular(5) }, "↻");

  const agora = h("span", null, "00:00");
  const total = h("span", null, "00:00");
  const barra = h("input", { type: "range", class: "volume", min: "0", max: "1", step: "0.01", value: "0", "aria-label": "Posição na música" });
  let arrastando = false;
  barra.addEventListener("pointerdown", () => (arrastando = true));
  barra.addEventListener("change", () => {
    arrastando = false;
    ev.aoBuscar(barra.valueAsNumber);
  });
  barra.addEventListener("input", () => {
    agora.textContent = tempo(barra.valueAsNumber, false);
  });

  const botoesLoop = LOOPS.map((n) =>
    h("button", { class: "chip", "data-batidas": n, title: `Loop de ${n} tempo(s) a partir daqui`, "aria-pressed": "false" }, String(n)),
  );
  const sairLoop = h("button", { class: "chip", title: "Sair do loop (Esc ou duplo clique na onda)", onclick: () => ev.aoLoop(null) }, "✕");
  let loopAtivo: number | null = null;
  for (const b of botoesLoop) {
    b.addEventListener("click", () => {
      loopAtivo = Number(b.dataset.batidas);
      ev.aoLoop(loopAtivo);
    });
  }

  const el = h(
    "footer",
    { class: "barra-player", "aria-label": "Player", hidden: true },
    h("div", { class: "bp-faixa" }, nome, sub),
    h(
      "div",
      { class: "bp-centro" },
      h("div", { class: "bp-controles" }, voltar, tocar, avancar),
      h("div", { class: "bp-linha" }, agora, barra, total),
    ),
    h("div", { class: "bp-direita", role: "group", "aria-label": "Loop em tempos" }, h("span", { class: "rotulo" }, "Loop"), ...botoesLoop, sairLoop),
  );

  const atualizar = () => {
    const s = estado.get();
    el.hidden = !s.audio;
    nome.textContent = s.arquivo?.nome ?? "";
    nome.title = s.arquivo?.nome ?? "";
    sub.textContent = s.stems ? "Stems separados" : s.fase === "separando" ? "Separando..." : "Música original";
    const duracao = s.arquivo?.duracao ?? 0;
    barra.max = String(Math.max(0.01, duracao));
    total.textContent = tempo(duracao, false);
    tocar.textContent = s.tocando ? "❚❚" : "▶";
    tocar.setAttribute("aria-label", s.tocando ? "Pausar" : "Tocar");
    if (!s.loop) loopAtivo = null;
    for (const b of botoesLoop) b.setAttribute("aria-pressed", String(Number(b.dataset.batidas) === loopAtivo));
    sairLoop.disabled = !s.loop;
  };
  estado.assinar((s, a) => {
    if (s.audio !== a.audio || s.arquivo !== a.arquivo || s.tocando !== a.tocando || s.loop !== a.loop || s.stems !== a.stems || s.fase !== a.fase)
      atualizar();
  });
  atualizar();

  let ultimo = -1;
  return {
    el,
    posicionar(t: number) {
      if (arrastando) return;
      // 4 atualizações por segundo bastam pro texto e a barrinha
      const q = Math.floor(t * 4);
      if (q === ultimo) return;
      ultimo = q;
      barra.value = String(t);
      agora.textContent = tempo(t, false);
    },
  };
}
