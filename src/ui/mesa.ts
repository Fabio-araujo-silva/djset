import { faderParaGanho, ganhoParaDb, type CanalMesa, type Preset } from "../audio/mixagem";
import { STEMS, type InfoStem } from "../estado/app";
import { h } from "./dom";

const SEGMENTOS_VU = 12;

const PRESETS: { id: Preset; rotulo: string; dica: string }[] = [
  { id: "tudo", rotulo: "TUDO", dica: "Todos os stems (T)" },
  { id: "acapella", rotulo: "ACAPELLA", dica: "Só a voz (A)" },
  { id: "instrumental", rotulo: "INSTRUM.", dica: "Tudo menos a voz (I)" },
  { id: "batida", rotulo: "BATIDA", dica: "Bateria + baixo (B)" },
  { id: "sem-bateria", rotulo: "S/ BAT.", dica: "Tudo menos a bateria" },
];

function textoDb(pos: number): string {
  const db = ganhoParaDb(faderParaGanho(pos));
  if (!Number.isFinite(db)) return "-∞";
  return `${db > 0 ? "+" : ""}${db.toFixed(db > -10 ? 1 : 0)}`;
}

interface Faixa {
  info: InfoStem;
  fader: HTMLInputElement;
  db: HTMLElement;
  mudo: HTMLButtonElement;
  solo: HTMLButtonElement;
  exportar: HTMLButtonElement;
  vu: HTMLElement[];
  el: HTMLElement;
}

export interface EventosMesa {
  aoMudar: (id: string, canal: Partial<CanalMesa>) => void;
  aoPreset: (p: Preset) => void;
  aoExportar: (id: string) => void;
}

export class Mesa {
  readonly el: HTMLElement;
  private readonly faixas: Faixa[];
  private readonly botoesPreset: HTMLButtonElement[];

  constructor(ev: EventosMesa) {
    this.faixas = STEMS.map((info) => this.criarFaixa(info, ev));
    this.botoesPreset = PRESETS.map((p) =>
      h("button", { class: "tecla", title: p.dica, "data-preset": p.id, onclick: () => ev.aoPreset(p.id) }, p.rotulo),
    );
    this.el = h(
      "section",
      { class: "mesa rebaixo", "aria-label": "Mesa de stems" },
      h("p", { class: "etiqueta" }, "MESA DE STEMS"),
      h("div", { class: "presets grupo-teclas" }, ...this.botoesPreset),
      h("div", { class: "faixas" }, ...this.faixas.map((f) => f.el)),
    );
    this.habilitar(false);
  }

  private criarFaixa(info: InfoStem, ev: EventosMesa): Faixa {
    const fader = h("input", {
      type: "range",
      class: "fader",
      min: "0",
      max: "1",
      step: "0.005",
      value: "0.8",
      "aria-label": `Volume ${info.rotulo}`,
    });
    const db = h("span", { class: "db" }, "0.0");
    fader.addEventListener("input", () => {
      db.textContent = textoDb(fader.valueAsNumber);
      ev.aoMudar(info.id, { volume: fader.valueAsNumber });
    });
    // duplo clique volta pro 0 dB
    fader.addEventListener("dblclick", () => {
      fader.value = "0.8";
      fader.dispatchEvent(new Event("input"));
    });

    const mudo = h(
      "button",
      { class: "tecla mini", "aria-pressed": "false", title: `Mudo (${info.tecla})` },
      "M",
    );
    const solo = h("button", { class: "tecla mini", "aria-pressed": "false", title: "Solo" }, "S");
    mudo.addEventListener("click", () => ev.aoMudar(info.id, { mudo: mudo.getAttribute("aria-pressed") !== "true" }));
    solo.addEventListener("click", () => ev.aoMudar(info.id, { solo: solo.getAttribute("aria-pressed") !== "true" }));
    const exportar = h(
      "button",
      { class: "tecla mini", title: `Baixar só ${info.rotulo.toLowerCase()} (WAV)`, onclick: () => ev.aoExportar(info.id) },
      "⤓",
    );

    const vu = Array.from({ length: SEGMENTOS_VU }, (_, i) =>
      h("i", { "data-zona": i >= SEGMENTOS_VU - 2 ? "pico" : i >= SEGMENTOS_VU - 4 ? "alto" : "ok" }),
    );

    const el = h(
      "div",
      { class: "faixa", style: { "--cor": info.cor } as unknown as Partial<CSSStyleDeclaration> },
      h("div", { class: "faixa-nome" }, info.rotulo),
      h("div", { class: "faixa-corpo" }, h("div", { class: "vu", "aria-hidden": "true" }, ...vu.slice().reverse()), fader),
      db,
      h("div", { class: "faixa-botoes" }, mudo, solo, exportar),
    );
    return { info, fader, db, mudo, solo, exportar, vu, el };
  }

  /** Reflete o estado da mesa nos controles (sem disparar eventos). */
  mostrar(mesa: Record<string, CanalMesa>) {
    for (const f of this.faixas) {
      const c = mesa[f.info.id];
      if (!c) continue;
      if (Math.abs(f.fader.valueAsNumber - c.volume) > 1e-6) f.fader.value = String(c.volume);
      f.db.textContent = textoDb(c.volume);
      f.mudo.setAttribute("aria-pressed", String(c.mudo));
      f.solo.setAttribute("aria-pressed", String(c.solo));
      f.el.toggleAttribute("data-mudo", c.mudo);
    }
  }

  marcarPreset(p: Preset | null) {
    for (const b of this.botoesPreset) b.setAttribute("aria-pressed", String(b.dataset.preset === p));
  }

  habilitar(sim: boolean) {
    this.el.toggleAttribute("data-desligada", !sim);
    for (const f of this.faixas) {
      for (const c of [f.fader, f.mudo, f.solo, f.exportar]) c.disabled = !sim;
    }
    for (const b of this.botoesPreset) b.disabled = !sim;
  }

  /** Níveis de pico (0..1+) por stem; acende os segmentos do VU. */
  medir(niveis: Record<string, number>) {
    for (const f of this.faixas) {
      const db = ganhoParaDb(niveis[f.info.id] ?? 0);
      // −36 dB .. 0 dB em 12 segmentos de 3 dB
      const acesos = Number.isFinite(db) ? Math.max(0, Math.min(SEGMENTOS_VU, Math.ceil((db + 36) / 3))) : 0;
      for (let i = 0; i < SEGMENTOS_VU; i++) {
        const aceso = i < acesos;
        if (f.vu[i].classList.contains("aceso") !== aceso) f.vu[i].classList.toggle("aceso", aceso);
      }
    }
  }
}
