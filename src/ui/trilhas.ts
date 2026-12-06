import { faderParaGanho, ganhoParaDb, type CanalMesa, type Preset } from "../audio/mixagem";
import { STEMS, type InfoStem } from "../estado/app";
import { h } from "./dom";
import { Ondas, type PistaOnda } from "./ondas";

/**
 * As trilhas da música, uma por stem: à esquerda nome, mudo (M), solo (S),
 * volume e download; à direita a forma de onda, todas na mesma régua de
 * tempo. Em cima, os atalhos de mixagem (acapella, instrumental...).
 */
const PRESETS: { id: Preset; rotulo: string; dica: string }[] = [
  { id: "tudo", rotulo: "Tudo", dica: "Todos os stems (T)" },
  { id: "acapella", rotulo: "Acapella", dica: "Só a voz (A)" },
  { id: "instrumental", rotulo: "Instrumental", dica: "Tudo menos a voz (I)" },
  { id: "batida", rotulo: "Batida", dica: "Bateria + baixo (B)" },
  { id: "sem-bateria", rotulo: "Sem bateria", dica: "Tudo menos a bateria" },
];

function textoDb(pos: number): string {
  const db = ganhoParaDb(faderParaGanho(pos));
  if (!Number.isFinite(db)) return "-∞ dB";
  return `${db > 0 ? "+" : ""}${db.toFixed(db > -10 ? 1 : 0)} dB`;
}

interface Controle {
  info: InfoStem;
  volume: HTMLInputElement;
  db: HTMLElement;
  mudo: HTMLButtonElement;
  solo: HTMLButtonElement;
  baixar: HTMLButtonElement;
  vu: HTMLElement;
  el: HTMLElement;
}

export interface EventosTrilhas {
  aoMudar: (id: string, canal: Partial<CanalMesa>) => void;
  aoPreset: (p: Preset) => void;
  aoExportar: (id: string) => void;
}

export class Trilhas {
  readonly el: HTMLElement;
  readonly ondas: Ondas;
  private readonly controles = new Map<string, Controle>();
  private readonly botoesPreset: HTMLButtonElement[];
  private readonly barra: HTMLElement;

  constructor(ev: EventosTrilhas) {
    for (const info of STEMS) this.controles.set(info.id, this.criarControle(info, ev));
    this.ondas = new Ondas((p) => this.controles.get(p.id)?.el ?? this.rotuloSimples(p));
    this.botoesPreset = PRESETS.map((p) =>
      h("button", { class: "chip", title: p.dica, "data-preset": p.id, onclick: () => ev.aoPreset(p.id) }, p.rotulo),
    );
    this.barra = h("div", { class: "trilhas-barra", hidden: true }, h("span", { class: "rotulo" }, "Ouvir:"), ...this.botoesPreset);
    this.el = h("section", { class: "trilhas", "aria-label": "Trilhas" }, this.barra, this.ondas.el);
    this.habilitar(false);
  }

  private rotuloSimples(p: PistaOnda): HTMLElement {
    return h("div", { class: "ondas-rotulo", style: { "--cor": p.cor } as unknown as Partial<CSSStyleDeclaration> }, "Música original");
  }

  private criarControle(info: InfoStem, ev: EventosTrilhas): Controle {
    const volume = h("input", {
      type: "range",
      class: "volume",
      min: "0",
      max: "1",
      step: "0.005",
      value: "0.8",
      "aria-label": `Volume ${info.rotulo.toLowerCase()}`,
    });
    const db = h("span", { class: "trilha-db" }, "0.0 dB");
    volume.addEventListener("input", () => {
      db.textContent = textoDb(volume.valueAsNumber);
      ev.aoMudar(info.id, { volume: volume.valueAsNumber });
    });
    // duplo clique volta pro 0 dB
    volume.addEventListener("dblclick", () => {
      volume.value = "0.8";
      volume.dispatchEvent(new Event("input"));
    });

    const mudo = h("button", { class: "ms", "data-tipo": "m", "aria-pressed": "false", title: `Mudo (${info.tecla})` }, "M");
    const solo = h("button", { class: "ms", "data-tipo": "s", "aria-pressed": "false", title: `Solo (Shift+${info.tecla})` }, "S");
    mudo.addEventListener("click", () => ev.aoMudar(info.id, { mudo: mudo.getAttribute("aria-pressed") !== "true" }));
    solo.addEventListener("click", () => ev.aoMudar(info.id, { solo: solo.getAttribute("aria-pressed") !== "true" }));
    const baixar = h(
      "button",
      {
        class: "icone-botao",
        title: `Baixar só ${info.rotulo.toLowerCase()}`,
        "aria-label": `Baixar só ${info.rotulo.toLowerCase()}`,
        onclick: () => ev.aoExportar(info.id),
      },
      "⤓",
    );
    const vu = h("i");

    const el = h(
      "div",
      { class: "trilha", style: { "--cor": info.cor } as unknown as Partial<CSSStyleDeclaration> },
      h(
        "div",
        { class: "trilha-info" },
        h("div", { class: "trilha-nome" }, h("span", null, info.rotulo)),
        h("div", { class: "trilha-volume" }, volume, db),
      ),
      h("div", { class: "trilha-botoes" }, mudo, solo, baixar),
      h("div", { class: "trilha-vu", "aria-hidden": "true" }, vu),
    );
    return { info, volume, db, mudo, solo, baixar, vu, el };
  }

  /** Reflete o estado da mixagem nos controles (sem disparar eventos). */
  mostrar(mesa: Record<string, CanalMesa>) {
    for (const c of this.controles.values()) {
      const canal = mesa[c.info.id];
      if (!canal) continue;
      if (Math.abs(c.volume.valueAsNumber - canal.volume) > 1e-6) c.volume.value = String(canal.volume);
      c.db.textContent = textoDb(canal.volume);
      c.mudo.setAttribute("aria-pressed", String(canal.mudo));
      c.solo.setAttribute("aria-pressed", String(canal.solo));
      c.el.toggleAttribute("data-mudo", canal.mudo);
    }
  }

  marcarPreset(p: Preset | null) {
    for (const b of this.botoesPreset) b.setAttribute("aria-pressed", String(b.dataset.preset === p));
  }

  /** Liga os controles quando há stems; sem stems, só a música original aparece. */
  habilitar(sim: boolean) {
    this.barra.hidden = !sim;
    for (const c of this.controles.values()) {
      for (const x of [c.volume, c.mudo, c.solo, c.baixar]) x.disabled = !sim;
    }
    for (const b of this.botoesPreset) b.disabled = !sim;
  }

  /** Níveis de pico (0..1+) por stem: a barrinha embaixo do volume. */
  medir(niveis: Record<string, number>) {
    for (const c of this.controles.values()) {
      const db = ganhoParaDb(niveis[c.info.id] ?? 0);
      // −48 dB .. 0 dB
      const f = Number.isFinite(db) ? Math.max(0, Math.min(1, (db + 48) / 48)) : 0;
      const alvo = `scaleX(${f.toFixed(2)})`;
      if (c.vu.style.transform !== alvo) c.vu.style.transform = alvo;
    }
  }
}
