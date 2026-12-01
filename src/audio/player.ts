import { ganhosEfetivos, type CanalMesa } from "./mixagem";

/**
 * Player multipista no Web Audio: todas as pistas começam no mesmo
 * instante do relógio do AudioContext, então ficam em sincronia perfeita
 * (amostra a amostra). Mute/solo/volume mexem só nos ganhos, com rampa
 * curta pra não estalar.
 */
export interface Pista {
  id: string;
  canais: Float32Array[];
}

const RAMPA = 0.012; // s

export class Player {
  readonly ctx: AudioContext;
  private readonly mestre: GainNode;
  readonly analisador: AnalyserNode;
  private buffers = new Map<string, AudioBuffer>();
  private ganhos = new Map<string, GainNode>();
  private medidores = new Map<string, AnalyserNode>();
  private amostrasMedidor = new Float32Array(512);
  private fontes: AudioBufferSourceNode[] = [];
  private mesa: Record<string, CanalMesa> = {};
  private inicioNoRelogio = 0;
  private posicaoPausada = 0;
  private _tocando = false;
  private loop: { ini: number; fim: number } | null = null;
  duracao = 0;
  aoTerminar?: () => void;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.mestre = this.ctx.createGain();
    this.analisador = this.ctx.createAnalyser();
    this.analisador.fftSize = 2048;
    this.mestre.connect(this.analisador).connect(this.ctx.destination);
  }

  get tocando() {
    return this._tocando;
  }

  /** Troca o conjunto de pistas (ex.: original → stems), mantendo a posição. */
  carregar(pistas: Pista[], taxa: number) {
    const pos = this.posicao();
    const tocava = this._tocando;
    this.pararFontes();
    for (const g of this.ganhos.values()) g.disconnect();
    for (const m of this.medidores.values()) m.disconnect();
    this.buffers.clear();
    this.ganhos.clear();
    this.medidores.clear();

    for (const p of pistas) {
      const buf = this.ctx.createBuffer(p.canais.length, p.canais[0].length, taxa);
      p.canais.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
      this.buffers.set(p.id, buf);
      const g = this.ctx.createGain();
      g.connect(this.mestre);
      this.ganhos.set(p.id, g);
      // medidor depois do ganho: o VU mostra o que realmente sai
      const m = this.ctx.createAnalyser();
      m.fftSize = 512;
      g.connect(m);
      this.medidores.set(p.id, m);
      this.mesa[p.id] ??= { volume: 0.8, mudo: false, solo: false };
    }
    for (const id of Object.keys(this.mesa)) if (!this.buffers.has(id)) delete this.mesa[id];
    this.duracao = Math.max(0, ...[...this.buffers.values()].map((b) => b.duration));
    this.aplicarGanhos(true);
    this.posicaoPausada = Math.min(pos, this.duracao);
    if (tocava) this.tocar();
  }

  posicao(): number {
    if (!this._tocando) return this.posicaoPausada;
    let t = this.ctx.currentTime - this.inicioNoRelogio;
    if (this.loop && t >= this.loop.fim) {
      const tam = this.loop.fim - this.loop.ini;
      t = this.loop.ini + ((t - this.loop.ini) % tam);
    }
    return Math.min(t, this.duracao);
  }

  async tocar(desde = this.posicaoPausada) {
    // marca antes do await: quem consultar logo depois já vê "tocando"
    this._tocando = true;
    if (this.ctx.state === "suspended") await this.ctx.resume();
    this.pararFontes();
    if (desde >= this.duracao) desde = 0;
    const quando = this.ctx.currentTime + 0.03;
    for (const [id, buf] of this.buffers) {
      const f = this.ctx.createBufferSource();
      f.buffer = buf;
      if (this.loop) {
        f.loop = true;
        f.loopStart = this.loop.ini;
        f.loopEnd = this.loop.fim;
      }
      f.connect(this.ganhos.get(id)!);
      f.start(quando, desde);
      this.fontes.push(f);
    }
    const primeira = this.fontes[0];
    if (primeira) {
      primeira.onended = () => {
        if (this.fontes[0] === primeira && this._tocando) {
          this._tocando = false;
          this.posicaoPausada = 0;
          this.fontes = [];
          this.aoTerminar?.();
        }
      };
    }
    this.inicioNoRelogio = quando - desde;
    this._tocando = true;
  }

  pausar() {
    if (!this._tocando) return;
    this.posicaoPausada = this.posicao();
    this.pararFontes();
    this._tocando = false;
  }

  /** Alterna e devolve o estado final (tocar espera o AudioContext acordar). */
  async alternar(): Promise<boolean> {
    if (this._tocando) this.pausar();
    else await this.tocar();
    return this._tocando;
  }

  parar() {
    this.pararFontes();
    this._tocando = false;
    this.posicaoPausada = this.loop?.ini ?? 0;
  }

  buscar(t: number) {
    const alvo = Math.max(0, Math.min(t, this.duracao));
    if (this._tocando) void this.tocar(alvo);
    else this.posicaoPausada = alvo;
  }

  definirLoop(loop: { ini: number; fim: number } | null) {
    this.loop = loop && loop.fim - loop.ini > 0.05 ? loop : null;
    if (this._tocando) {
      const pos = this.posicao();
      const dentro = this.loop && (pos < this.loop.ini || pos >= this.loop.fim) ? this.loop.ini : pos;
      void this.tocar(dentro);
    }
  }

  definirMesa(mesa: Record<string, CanalMesa>) {
    this.mesa = { ...this.mesa, ...mesa };
    this.aplicarGanhos(false);
  }

  /** Pico atual (linear) de cada pista, pós-fader, pro VU. */
  niveis(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, m] of this.medidores) {
      if (!this._tocando) {
        out[id] = 0;
        continue;
      }
      m.getFloatTimeDomainData(this.amostrasMedidor);
      let pico = 0;
      for (const v of this.amostrasMedidor) pico = Math.max(pico, Math.abs(v));
      out[id] = pico;
    }
    return out;
  }

  definirVolumeMestre(g: number) {
    this.mestre.gain.setTargetAtTime(g, this.ctx.currentTime, RAMPA);
  }

  private aplicarGanhos(imediato: boolean) {
    const alvo = ganhosEfetivos(this.mesa);
    for (const [id, g] of this.ganhos) {
      const v = alvo[id] ?? 0;
      if (imediato) g.gain.value = v;
      else g.gain.setTargetAtTime(v, this.ctx.currentTime, RAMPA);
    }
  }

  private pararFontes() {
    for (const f of this.fontes) {
      f.onended = null;
      try {
        f.stop();
      } catch {
        /* já parou */
      }
      f.disconnect();
    }
    this.fontes = [];
  }
}
