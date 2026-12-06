import { calcularPicos, picoAbsoluto, type Picos } from "../audio/analise/picos";
import { h } from "./dom";

/**
 * Trilhas de forma de onda (uma por pista) num canvas só. À esquerda de
 * cada trilha fica a coluna de controles, que quem usa o componente monta
 * (`criarRotulo`): nome, mudo, solo, volume...
 *
 * O desenho só refaz quando muda dado, tamanho ou mute; a cabeça de
 * leitura é um div movido por transform a cada quadro (barato sem GPU).
 */
export interface PistaOnda {
  id: string;
  rotulo: string;
  cor: string; // valor CSS, pode ser var(--x)
  canais: Float32Array[];
}

const ESCALA = 1; // pixels de tela por pixel do canvas
const ARRASTO_MIN = 6; // px até um arrasto virar seleção de loop

function resolverCor(cor: string): string {
  const m = cor.match(/^var\((--[\w-]+)\)$/);
  return m ? getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() || "#fff" : cor;
}

export class Ondas {
  readonly el: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly rotulos: HTMLElement;
  private readonly cabeca: HTMLElement;
  private readonly regiao: HTMLElement;
  private readonly grade: HTMLCanvasElement;
  private pistas: PistaOnda[] = [];
  private picos = new Map<string, { p: Picos; pico: number }>();
  private audiveis: Record<string, boolean> = {};
  private duracao = 0;
  private loop: { ini: number; fim: number } | null = null;
  private batida: { bpm: number; fase: number } | null = null;
  private colunas = 0;
  private ultimoT = 0;

  aoBuscar?: (t: number) => void;
  aoLoop?: (loop: { ini: number; fim: number } | null) => void;

  /** @param criarRotulo monta a célula de controles à esquerda de cada trilha */
  constructor(private readonly criarRotulo?: (p: PistaOnda) => HTMLElement) {
    this.canvas = h("canvas", { class: "ondas-canvas", "aria-hidden": "true" });
    this.grade = h("canvas", { class: "ondas-grade", "aria-hidden": "true" });
    this.g = this.canvas.getContext("2d", { alpha: false })!;
    this.rotulos = h("div", { class: "ondas-rotulos" });
    this.cabeca = h("div", { class: "ondas-cabeca" });
    this.regiao = h("div", { class: "ondas-loop", hidden: true });
    const area = h("div", { class: "ondas-area" }, this.grade, this.canvas, this.regiao, this.cabeca);
    this.el = h(
      "div",
      {
        class: "ondas",
        role: "slider",
        tabindex: "0",
        "aria-label": "Posição na música (clique pra ir, arraste pra criar loop)",
        "aria-valuemin": "0",
        "aria-valuenow": "0",
      },
      this.rotulos,
      area,
    );
    this.ligarPonteiro(area);
    new ResizeObserver(() => this.redimensionar()).observe(area);
  }

  definirPistas(pistas: PistaOnda[], taxa: number) {
    this.pistas = pistas;
    this.picos.clear();
    this.duracao = pistas[0] ? pistas[0].canais[0].length / taxa : 0;
    this.el.setAttribute("aria-valuemax", String(Math.round(this.duracao)));
    this.rotulos.replaceChildren(
      ...pistas.map(
        (p) =>
          this.criarRotulo?.(p) ??
          h("div", { class: "ondas-rotulo", style: { "--cor": p.cor } as unknown as Partial<CSSStyleDeclaration> }, p.rotulo),
      ),
    );
    this.el.style.setProperty("--pistas", String(Math.max(1, pistas.length)));
    this.calcularPicos();
    this.desenhar();
    this.desenharGrade();
  }

  definirDuracao(segundos: number) {
    this.duracao = segundos;
    this.el.setAttribute("aria-valuemax", String(Math.round(segundos)));
  }

  definirAudiveis(audiveis: Record<string, boolean>) {
    this.audiveis = audiveis;
    this.desenhar();
    [...this.rotulos.children].forEach((r, i) => {
      const id = this.pistas[i]?.id;
      r.toggleAttribute("data-mudo", id !== undefined && audiveis[id] === false);
    });
  }

  definirBatida(b: { bpm: number; fase: number } | null) {
    this.batida = b && b.bpm > 0 ? b : null;
    this.desenharGrade();
  }

  posicionar(t: number) {
    this.ultimoT = t;
    const w = this.canvas.clientWidth;
    const x = this.duracao > 0 ? (t / this.duracao) * w : 0;
    this.cabeca.style.transform = `translateX(${Math.round(x)}px)`;
    this.el.setAttribute("aria-valuenow", String(Math.round(t)));
    this.el.setAttribute("aria-valuetext", `${Math.floor(t / 60)} min ${Math.floor(t % 60)} s`);
  }

  definirLoop(loop: { ini: number; fim: number } | null) {
    this.loop = loop;
    this.posicionarLoop();
  }

  private posicionarLoop() {
    const w = this.canvas.clientWidth;
    if (!this.loop || this.duracao <= 0) {
      this.regiao.hidden = true;
      return;
    }
    this.regiao.hidden = false;
    this.regiao.style.left = `${(this.loop.ini / this.duracao) * w}px`;
    this.regiao.style.width = `${((this.loop.fim - this.loop.ini) / this.duracao) * w}px`;
  }

  private redimensionar() {
    const w = Math.max(1, Math.floor(this.canvas.clientWidth / ESCALA));
    const hgt = Math.max(1, Math.floor(this.canvas.clientHeight / ESCALA));
    if (this.canvas.width === w && this.canvas.height === hgt) return;
    this.canvas.width = w;
    this.canvas.height = hgt;
    this.grade.width = w;
    this.grade.height = 6;
    if (w !== this.colunas) this.calcularPicos();
    this.desenhar();
    this.desenharGrade();
    this.posicionarLoop();
    this.posicionar(this.ultimoT); // a cabeça é em px: acompanha a largura nova
  }

  private calcularPicos() {
    this.colunas = this.canvas.width;
    this.picos.clear();
    for (const p of this.pistas) {
      const picos = calcularPicos(p.canais, this.colunas);
      this.picos.set(p.id, { p: picos, pico: picoAbsoluto(picos) });
    }
  }

  private desenhar() {
    const { g, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    g.fillStyle = resolverCor("var(--trilha-fundo)");
    g.fillRect(0, 0, W, H);
    if (!this.pistas.length) return;

    const n = this.pistas.length;
    const alturaPista = H / n;
    const apagado = resolverCor("var(--trilha-apagada)");
    const divisoria = resolverCor("var(--bg)");
    const zero = resolverCor("var(--trilha-zero)");
    // escala comum, pra comparar o volume real dos stems entre si
    const picoGeral = Math.max(1e-6, ...[...this.picos.values()].map((v) => v.pico));

    this.pistas.forEach((pista, i) => {
      const dados = this.picos.get(pista.id);
      if (!dados) return;
      const topo = Math.round(i * alturaPista);
      const alt = Math.round((i + 1) * alturaPista) - topo;
      const respiro = i > 0 ? 6 : 0;
      const meio = topo + respiro + Math.floor((alt - respiro) / 2);
      const meia = Math.max(1, Math.floor((alt - respiro) / 2) - 6);
      const cor = this.audiveis[pista.id] === false ? apagado : resolverCor(pista.cor);

      // divisória entre trilhas (respiro de 6 px, da cor do fundo)
      if (i > 0) {
        g.fillStyle = divisoria;
        g.fillRect(0, topo, W, 6);
      }
      // linha do zero
      g.fillStyle = zero;
      g.fillRect(0, meio, W, 1);

      const { min, max, rms } = dados.p;
      g.globalAlpha = 0.45;
      g.fillStyle = cor;
      for (let x = 0; x < W; x++) {
        const a = Math.round((Math.max(0, max[x]) / picoGeral) * meia);
        const b = Math.round((Math.max(0, -min[x]) / picoGeral) * meia);
        if (a + b > 0) g.fillRect(x, meio - a, 1, a + b + 1);
      }
      g.globalAlpha = 1;
      for (let x = 0; x < W; x++) {
        const r = Math.round((rms[x] / picoGeral) * meia * 1.4);
        if (r > 0) g.fillRect(x, meio - r, 1, 2 * r + 1);
      }
    });
  }

  /** Régua de batidas: traço curto por batida, longo a cada compasso de 4. */
  private desenharGrade() {
    const g = this.grade.getContext("2d")!;
    const W = this.grade.width;
    g.clearRect(0, 0, W, this.grade.height);
    if (!this.batida || this.duracao <= 0) return;
    const periodo = 60 / this.batida.bpm;
    const pxPorBatida = (periodo / this.duracao) * W;
    // batidas muito juntas viram ruído: mostra só os compassos
    const soCompasso = pxPorBatida < 3;
    g.fillStyle = resolverCor("var(--texto-3)");
    let k = 0;
    for (let t = this.batida.fase; t < this.duracao; t += periodo, k++) {
      const compasso = k % 4 === 0;
      if (soCompasso && !compasso) continue;
      const x = Math.round((t / this.duracao) * W);
      g.fillRect(x, 0, 1, compasso ? 6 : 3);
    }
  }

  private ligarPonteiro(area: HTMLElement) {
    let inicio: { x: number; t: number } | null = null;
    const tempoEm = (ev: PointerEvent) => {
      const r = area.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      return f * this.duracao;
    };

    area.addEventListener("pointerdown", (ev) => {
      if (this.duracao <= 0 || ev.button !== 0) return;
      area.setPointerCapture(ev.pointerId);
      inicio = { x: ev.clientX, t: tempoEm(ev) };
    });
    area.addEventListener("pointermove", (ev) => {
      if (!inicio || Math.abs(ev.clientX - inicio.x) < ARRASTO_MIN) return;
      const t = tempoEm(ev);
      this.definirLoop({ ini: Math.min(inicio.t, t), fim: Math.max(inicio.t, t) });
    });
    area.addEventListener("pointerup", (ev) => {
      if (!inicio) return;
      const arrastou = Math.abs(ev.clientX - inicio.x) >= ARRASTO_MIN;
      if (arrastou && this.loop) this.aoLoop?.(this.loop);
      else this.aoBuscar?.(inicio.t);
      inicio = null;
    });
    area.addEventListener("dblclick", () => {
      this.definirLoop(null);
      this.aoLoop?.(null);
    });
  }
}
