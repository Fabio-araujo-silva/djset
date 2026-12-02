import { fftDoTamanho } from "../../dsp/fft";
import type { OpcoesSeparacao } from "../demucs/separar";

/**
 * Motor LEVE: Spleeter 4stems-16kHz (Deezer), com as mesmas convenções do
 * Spleeter oficial no TensorFlow:
 *
 *  - um frame de zeros (NFFT amostras) na frente do áudio;
 *  - STFT do tf.signal: janela de Hann periódica, frames em k·HOP sem
 *    centralizar, ceil(n/HOP) frames com zeros no fim;
 *  - a rede vê a magnitude dos primeiros 1536 bins (até 16 kHz) em blocos
 *    de 512 frames e devolve uma máscara por fonte (razão dos quadrados);
 *  - acima de 16 kHz a máscara é zero (extensão "zeros" do 4stems);
 *  - iSTFT do tf.signal (overlap-add com a mesma janela) × 2/3.
 *
 * Diferente do Demucs, os blocos não se sobrepõem: cada frame da STFT
 * entra em um bloco só e a iSTFT é linear, então dá pra fazer tudo bloco a
 * bloco sem guardar a STFT da música inteira (seriam ~400 MB numa faixa
 * de 5 minutos).
 */
export interface ConfigSpleeter {
  fontes: string[];
  taxa: number;
  canais: number;
  nfft: number;
  hop: number;
  /** frames por bloco (T) */
  frames: number;
  /** bins que a rede enxerga (F) */
  bins: number;
}

/** Roda a rede num bloco: mag [canais, T, F] → máscaras [fontes, canais, T, F]. */
export type NucleoSpleeter = (mag: Float32Array) => Promise<Float32Array>;

const COMPENSACAO_JANELA = 2 / 3;

export function janelaHannPeriodica(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/** Quantos frames a STFT do Spleeter tem para n amostras (já com o frame de zeros). */
export function framesSpleeter(n: number, nfft: number, hop: number): number {
  return Math.ceil((n + nfft) / hop);
}

/**
 * Separa a música inteira. `canais` são L e R na taxa do modelo; devolve
 * saidas[fonte][canal] com o mesmo comprimento da entrada.
 */
export async function separarSpleeter(
  canais: Float32Array[],
  cfg: ConfigSpleeter,
  nucleo: NucleoSpleeter,
  opts: Omit<OpcoesSeparacao, "overlap"> = {},
): Promise<Float32Array[][]> {
  if (canais.length !== 2 || cfg.canais !== 2) throw new Error("o motor leve espera áudio estéreo");
  const { nfft: N, hop: H, frames: T, bins: F } = cfg;
  const S = cfg.fontes.length;
  const n = canais[0].length;
  const B = N / 2 + 1;
  const nf = framesSpleeter(n, N, H);
  const blocos = Math.ceil(nf / T);
  const [esq, dir] = canais;

  const fft = fftDoTamanho(N);
  const w = janelaHannPeriodica(N);
  const br = new Float64Array(N);
  const bi = new Float64Array(N);

  // STFT do bloco atual, por canal: [t][bin], real e imaginário separados
  const zr = [new Float32Array(T * B), new Float32Array(T * B)];
  const zi = [new Float32Array(T * B), new Float32Array(T * B)];
  const mag = new Float32Array(2 * T * F);
  const saidas = cfg.fontes.map(() => [new Float32Array(n), new Float32Array(n)]);

  /** amostra do sinal com o frame de zeros na frente (e zeros depois do fim) */
  const amostra = (x: Float32Array, p: number) => {
    const i = p - N;
    return i >= 0 && i < n ? x[i] : 0;
  };

  opts.aoProgresso?.({ feitos: 0, total: blocos });
  for (let b = 0; b < blocos; b++) {
    await new Promise((r) => setTimeout(r, 0));
    opts.sinal?.throwIfAborted();
    const k0 = b * T;
    const nt = Math.min(T, nf - k0);

    // STFT dos dois canais de uma vez: L na parte real, R na imaginária.
    mag.fill(0);
    for (let t = 0; t < nt; t++) {
      const ini = (k0 + t) * H;
      for (let i = 0; i < N; i++) {
        br[i] = amostra(esq, ini + i) * w[i];
        bi[i] = amostra(dir, ini + i) * w[i];
      }
      fft.forward(br, bi);
      for (let k = 0; k < B; k++) {
        const j = (N - k) % N;
        // L[k] = (X[k] + conj X[N-k]) / 2 ; R[k] = (X[k] - conj X[N-k]) / 2i
        const lr = 0.5 * (br[k] + br[j]);
        const li = 0.5 * (bi[k] - bi[j]);
        const rr = 0.5 * (bi[k] + bi[j]);
        const ri = -0.5 * (br[k] - br[j]);
        const o = t * B + k;
        zr[0][o] = lr;
        zi[0][o] = li;
        zr[1][o] = rr;
        zi[1][o] = ri;
        if (k < F) {
          mag[t * F + k] = Math.hypot(lr, li);
          mag[(T + t) * F + k] = Math.hypot(rr, ri);
        }
      }
    }

    const masc = await nucleo(mag);

    // Volta pro tempo: de novo os dois canais numa FFT só (L real, R imag).
    for (let s = 0; s < S; s++) {
      const [oL, oR] = saidas[s];
      const mL = s * 2 * T * F;
      const mR = mL + T * F;
      for (let t = 0; t < nt; t++) {
        br.fill(0);
        bi.fill(0);
        for (let k = 0; k < F; k++) {
          const o = t * B + k;
          const aL = masc[mL + t * F + k];
          const aR = masc[mR + t * F + k];
          const ar = zr[0][o] * aL;
          const ai = zi[0][o] * aL;
          const cr = zr[1][o] * aR;
          const ci = zi[1][o] * aR;
          // X[k] = A[k] + i·C[k] ; X[N-k] = conj(A[k]) + i·conj(C[k])
          if (k === 0) {
            // DC: a parte imaginária some no irfft
            br[0] = ar;
            bi[0] = cr;
            continue;
          }
          br[k] = ar - ci;
          bi[k] = ai + cr;
          br[N - k] = ar + ci;
          bi[N - k] = -ai + cr;
        }
        fft.inverse(br, bi);
        const ini = (k0 + t) * H - N;
        for (let i = 0; i < N; i++) {
          const p = ini + i;
          if (p < 0 || p >= n) continue;
          const g = w[i] * COMPENSACAO_JANELA;
          oL[p] += br[i] * g;
          oR[p] += bi[i] * g;
        }
      }
    }
    opts.aoProgresso?.({ feitos: b + 1, total: blocos });
  }
  return saidas;
}
