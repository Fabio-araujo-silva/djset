import { estado, type EstadoApp } from "../estado/app";
import { h } from "./dom";
import { restante, tempo } from "./formato";

const SEGMENTOS = 24;

/** Número de LCD: o valor aceso por cima dos segmentos "8" apagados. */
function numeroLcd(fantasma: string) {
  const valor = h("span", { class: "valor" });
  const el = h("span", { class: "lcd-num", "aria-hidden": "true" }, h("span", { class: "fantasma" }, fantasma), valor);
  return { el, valor };
}

export interface Visor {
  el: HTMLElement;
  /** chamado a cada quadro enquanto toca (só mexe em texto) */
  atualizarRelogio(segundos: number): void;
}

export function criarVisor(aoCorrigirBpm?: (fator: number) => void): Visor {
  const nome = h("span", { class: "nome" }, "SEM DISCO");
  const relogio = numeroLcd("88:88.8");
  const total = h("span", { class: "total" }, "/ --:--.-");
  const bpm = h("span", { class: "vazio" }, "---.--");
  const tom = h("span", { class: "vazio" }, "-- ---");
  // o detector às vezes erra a oitava do andamento (87 × 174): o DJ corrige
  const metade = h("button", { class: "bpm-oitava", title: "Metade do BPM", "aria-label": "Metade do BPM", hidden: true, onclick: () => aoCorrigirBpm?.(0.5) }, "½");
  const dobro = h("button", { class: "bpm-oitava", title: "Dobro do BPM", "aria-label": "Dobro do BPM", hidden: true, onclick: () => aoCorrigirBpm?.(2) }, "×2");
  const motor = h("span", null, "IA");
  const msg = h("span", { class: "msg", role: "status", "aria-live": "polite" });
  const eta = h("span", { class: "eta" });
  const barra = h("div", { class: "segmentos", hidden: true, "aria-hidden": "true" });
  const segs = Array.from({ length: SEGMENTOS }, () => barra.appendChild(h("i")));

  const el = h(
    "section",
    { class: "visor", "aria-label": "Visor" },
    h("div", { class: "visor-faixa" }, h("span", { class: "icone" }, "◉"), nome),
    h("div", { class: "visor-relogio" }, relogio.el, total),
    h(
      "div",
      { class: "visor-dados" },
      h("span", null, h("b", null, "BPM"), bpm, metade, dobro),
      h("span", null, h("b", null, "TOM"), tom),
      h("span", null, h("b", null, "MOTOR"), motor),
    ),
    h("div", { class: "visor-status" }, msg, barra, eta),
  );

  const atualizarRelogio = (s: number) => {
    relogio.valor.textContent = tempo(s);
  };
  atualizarRelogio(0);

  const renderizar = (s: EstadoApp, ant: Partial<EstadoApp>) => {
    if (s.arquivo !== ant.arquivo) {
      nome.textContent = s.arquivo ? s.arquivo.nome.toUpperCase() : "SEM DISCO";
      total.textContent = s.arquivo ? `/ ${tempo(s.arquivo.duracao)}` : "/ --:--.-";
      if (!s.arquivo) atualizarRelogio(0);
    }
    if (s.bpm !== ant.bpm) {
      bpm.textContent = s.bpm && s.bpm.bpm > 0 ? s.bpm.bpm.toFixed(2) : "---.--";
      bpm.className = s.bpm && s.bpm.bpm > 0 ? "" : "vazio";
      bpm.title = s.bpm ? `confiança ${(s.bpm.confianca * 100).toFixed(0)}%` : "";
      metade.hidden = dobro.hidden = !(s.bpm && s.bpm.bpm > 0);
    }
    if (s.tom !== ant.tom) {
      tom.textContent = s.tom ? `${s.tom.camelot} ${s.tom.curto}` : "-- ---";
      tom.className = s.tom ? "" : "vazio";
      tom.title = s.tom ? s.tom.nome : "";
    }
    if (s.motor !== ant.motor || s.stems !== ant.stems) {
      const m = s.stems?.motor ?? s.motor;
      motor.textContent = m === "ia" ? "IA DEMUCS V4" : m === "leve" ? "LEVE SPLEETER" : "RÁPIDO";
    }
    if (s.mensagem !== ant.mensagem || s.erro !== ant.erro) {
      msg.textContent = s.erro ?? s.mensagem;
      el.toggleAttribute("data-erro", !!s.erro);
    }
    if (s.progresso !== ant.progresso) {
      const p = s.progresso;
      barra.hidden = !p;
      eta.textContent = p ? restante(p.restante) : "";
      const acesos = p ? Math.round(p.fracao * SEGMENTOS) : 0;
      segs.forEach((seg, i) => seg.classList.toggle("aceso", i < acesos));
    }
  };
  estado.assinar(renderizar);
  // primeiro desenho com tudo "diferente", pra o visor já nascer preenchido
  renderizar(estado.get(), {});

  return { el, atualizarRelogio };
}
