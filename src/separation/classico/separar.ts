import { medianaDeslizante } from "../../dsp/mediana";
import { istft, stft, type Espectro } from "../../dsp/stft";

/**
 * Separação "rápida" por algoritmos clássicos, sem rede neural.
 *
 *  - Bateria × harmônico: HPSS por filtro de mediana (Fitzgerald, 2010).
 *    Som sustentado é liso no tempo; ataque de percussão é liso na
 *    frequência. Medianas nas duas direções viram máscaras de Wiener.
 *  - Voz: extração do canal central. Em cada bin, a similaridade entre L e
 *    R (magnitude e fase) diz quão "no meio" do estéreo está o som; a voz
 *    principal quase sempre está no centro. Restrita à faixa da voz.
 *  - Baixo: a parte harmônica abaixo de ~120 Hz, com transição suave.
 *
 * As quatro máscaras somam 1 em cada bin, então somar os stems devolve a
 * música original (a menos do arredondamento da STFT).
 *
 * A ordem de saída é a mesma do Demucs: drums, bass, other, vocals.
 */
export const FONTES_CLASSICO = ["drums", "bass", "other", "vocals"] as const;

const NFFT = 4096;
const HOP = 1024;

export interface OpcoesClassico {
  /** Raio dos filtros de mediana, em frames e em bins. */
  raioTempo?: number;
  raioFreq?: number;
  aoProgresso?: (fracao: number) => void;
}

/** Rampa suave entre a e b (0 antes de a, 1 depois de b). */
function rampa(x: number, a: number, b: number): number {
  if (x <= a) return 0;
  if (x >= b) return 1;
  const t = (x - a) / (b - a);
  return t * t * (3 - 2 * t);
}

export function mascaras(L: Espectro, R: Espectro, taxa: number, opts: OpcoesClassico = {}) {
  const { bins, frames } = L;
  const n = bins * frames;
  const raioT = opts.raioTempo ?? 8;
  const raioF = opts.raioFreq ?? 8;

  // magnitude do mid e similaridade estéreo por bin
  const mag = new Float32Array(n);
  const centro = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lr = L.re[i];
    const li = L.im[i];
    const rr = R.re[i];
    const ri = R.im[i];
    const el = lr * lr + li * li;
    const er = rr * rr + ri * ri;
    mag[i] = Math.hypot(lr + rr, li + ri) / 2;
    // Re(L·R*) normalizado: 1 = igual nos dois lados, 0 = só de um lado ou fora de fase
    const sim = (2 * (lr * rr + li * ri)) / (el + er + 1e-12);
    centro[i] = sim > 0 ? sim * sim : 0;
  }
  opts.aoProgresso?.(0.2);

  const harm = new Float32Array(n);
  const perc = new Float32Array(n);
  for (let k = 0; k < bins; k++) medianaDeslizante(mag, k * frames, 1, frames, raioT, harm);
  opts.aoProgresso?.(0.5);
  for (let t = 0; t < frames; t++) medianaDeslizante(mag, t, frames, bins, raioF, perc);
  opts.aoProgresso?.(0.8);

  const drums = new Float32Array(n);
  const bass = new Float32Array(n);
  const other = new Float32Array(n);
  const vocals = new Float32Array(n);
  for (let k = 0; k < bins; k++) {
    const f = (k * taxa) / NFFT;
    const grave = 1 - rampa(f, 100, 220);
    const faixaVoz = rampa(f, 150, 300) * (1 - rampa(f, 7000, 11000));
    for (let t = 0; t < frames; t++) {
      const i = k * frames + t;
      const h2 = harm[i] * harm[i];
      const p2 = perc[i] * perc[i];
      const H = h2 + p2 > 1e-20 ? h2 / (h2 + p2) : 0.5;
      const P = 1 - H;
      const resto = H * (1 - grave);
      const v = resto * centro[i] * faixaVoz;
      drums[i] = P;
      bass[i] = H * grave;
      vocals[i] = v;
      other[i] = resto - v;
    }
  }
  return [drums, bass, other, vocals];
}

function aplicar(z: Espectro, m: Float32Array): Espectro {
  const re = new Float32Array(z.re.length);
  const im = new Float32Array(z.im.length);
  for (let i = 0; i < re.length; i++) {
    re[i] = z.re[i] * m[i];
    im[i] = z.im[i] * m[i];
  }
  return { re, im, bins: z.bins, frames: z.frames };
}

export function separarClassico(
  canais: Float32Array[],
  taxa: number,
  opts: OpcoesClassico = {},
): Float32Array[][] {
  const [l, r] = canais.length >= 2 ? canais : [canais[0], canais[0]];
  const progresso = (f: number) => opts.aoProgresso?.(f);
  const L = stft(l, NFFT, HOP);
  const R = stft(r, NFFT, HOP);
  progresso(0.15);
  const ms = mascaras(L, R, taxa, { ...opts, aoProgresso: (f) => progresso(0.15 + f * 0.6) });
  const saida = ms.map((m) => [istft(aplicar(L, m), HOP, l.length), istft(aplicar(R, m), HOP, r.length)]);
  progresso(1);
  return saida;
}
