import { stft } from "../../dsp/stft";
import { mediaMovel, monoReduzido } from "./comum";

/**
 * Detecção de andamento (BPM) e fase da batida.
 *
 *  1. mono a ~11 kHz;
 *  2. envelope de ataques por fluxo espectral com compressão logarítmica
 *     (só aumentos de energia contam), em 4 bandas normalizadas, pra o
 *     bumbo pesar tanto quanto a caixa;
 *  3. autocorrelação do envelope, ponderada por um prior log-normal
 *     centrado em 128 BPM (o miolo da música de pista), escolhe o período;
 *  4. refino fino: um pente que soma a autocorrelação em 1..16 períodos
 *     varre ±2 BPM em passos de 0,01, o que dá precisão de centésimos;
 *  5. a fase é o deslocamento que mais acerta ataques numa grade de batidas
 *     (no envelope linear, que não adianta o pico como o log).
 */
export interface ResultadoBpm {
  bpm: number;
  /** Segundos até a primeira batida da grade. */
  fase: number;
  /** 0..1, quão destacado é o pico escolhido. */
  confianca: number;
}

const FATOR = 4;
const NFFT = 1024;
const HOP = 128;

/** Limites das bandas (Hz) do fluxo: grave, médio-grave, médio, agudo. */
const BANDAS = [0, 150, 400, 1500, 6000];

/**
 * Envelope de ataques por bandas: o fluxo de cada banda é calculado à
 * parte, tem a média local removida e é dividido pelo próprio desvio
 * antes de somar. Sem isso a caixa (ruído de banda larga, que mexe em
 * todos os bins) afoga o bumbo (poucos bins graves), e uma música com
 * caixa no 2 e no 4 parece ter metade do andamento.
 */
export function envelopeDeAtaques(canais: Float32Array[], taxa: number) {
  const x = monoReduzido(canais, FATOR);
  const z = stft(x, NFFT, HOP);
  const { bins, frames } = z;
  const sr = taxa / FATOR;
  const nb = BANDAS.length - 1;
  const bandaDoBin = new Int8Array(bins).fill(-1);
  for (let k = 1; k < bins; k++) {
    const f = (k * sr) / NFFT;
    for (let b = 0; b < nb; b++) if (f >= BANDAS[b] && f < BANDAS[b + 1]) bandaDoBin[k] = b;
  }

  const porBanda = Array.from({ length: nb }, () => new Float32Array(frames));
  // Fluxo linear (sem log, sem bandas) à parte: o log adianta o pico do
  // ataque, o que atrapalha a fase, mas ajuda a achar o período.
  const linear = new Float32Array(frames);
  const ant = new Float32Array(bins);
  const antLin = new Float32Array(bins);
  for (let t = 0; t < frames; t++) {
    let fluxoLin = 0;
    for (let k = 1; k < bins; k++) {
      const a = Math.hypot(z.re[k * frames + t], z.im[k * frames + t]);
      const m = Math.log1p(100 * a);
      const b = bandaDoBin[k];
      if (t > 0) {
        if (b >= 0) porBanda[b][t] += Math.max(0, m - ant[k]);
        fluxoLin += Math.max(0, a - antLin[k]);
      }
      ant[k] = m;
      antLin[k] = a;
    }
    linear[t] = fluxoLin;
  }

  const env = new Float32Array(frames);
  for (const banda of porBanda) {
    const local = mediaMovel(banda, 8);
    let quad = 0;
    for (let t = 0; t < frames; t++) {
      banda[t] = Math.max(0, banda[t] - local[t]);
      quad += banda[t] * banda[t];
    }
    const desvio = Math.sqrt(quad / Math.max(1, frames));
    if (desvio < 1e-9) continue; // banda muda: não soma ruído
    for (let t = 0; t < frames; t++) env[t] += banda[t] / desvio;
  }
  const fps = taxa / FATOR / HOP;
  return { env, linear, fps };
}

function autocorrelacao(env: Float32Array, maxLag: number): Float32Array {
  const n = env.length;
  const ac = new Float32Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += env[i] * env[i - lag];
    ac[lag] = s / (n - lag);
  }
  return ac;
}

function acInterp(ac: Float32Array, lag: number): number {
  const i = Math.floor(lag);
  if (i < 0 || i + 1 >= ac.length) return 0;
  const f = lag - i;
  return ac[i] * (1 - f) + ac[i + 1] * f;
}

export function detectarBpm(
  canais: Float32Array[],
  taxa: number,
  faixa: [number, number] = [60, 200],
): ResultadoBpm {
  const { env, linear, fps } = envelopeDeAtaques(canais, taxa);
  if (env.length < fps * 4) return { bpm: 0, fase: 0, confianca: 0 };

  const lagMin = Math.floor((60 * fps) / faixa[1]);
  const lagMax = Math.ceil((60 * fps) / faixa[0]);
  const ac = autocorrelacao(env, Math.min(env.length - 1, lagMax * 16 + 2));

  // 1) período grosso com prior log-normal em 128 BPM (σ = 1 oitava)
  let melhor = 0;
  let melhorLag = lagMin;
  let soma = 0;
  let cont = 0;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.log2(bpm / 128) ** 2);
    const v = ac[lag] * prior;
    soma += v;
    cont++;
    if (v > melhor) {
      melhor = v;
      melhorLag = lag;
    }
  }
  const grosso = (60 * fps) / melhorLag;

  // 2) refino fino por pente de 1..16 períodos
  const pente = (bpm: number) => {
    const periodo = (60 * fps) / bpm;
    let s = 0;
    for (let k = 1; k <= 16; k++) s += acInterp(ac, k * periodo);
    return s;
  };
  let bpm = grosso;
  let notaMax = -Infinity;
  for (let b = grosso - 2; b <= grosso + 2; b += 0.01) {
    const nota = pente(b);
    if (nota > notaMax) {
      notaMax = nota;
      bpm = b;
    }
  }
  bpm = Math.round(bpm * 100) / 100;

  // 3) fase: deslocamento da grade que mais coincide com ataques
  const periodo = (60 * fps) / bpm;
  let melhorFase = 0;
  let notaFase = -Infinity;
  for (let f = 0; f < periodo; f += 0.25) {
    let s = 0;
    for (let t = f; t < linear.length; t += periodo) s += linear[Math.round(t)] ?? 0;
    if (s > notaFase) {
      notaFase = s;
      melhorFase = f;
    }
  }

  const media = soma / Math.max(1, cont);
  const confianca = media > 0 ? Math.min(1, Math.max(0, (melhor / media - 1) / 4)) : 0;
  return { bpm, fase: melhorFase / fps, confianca };
}
