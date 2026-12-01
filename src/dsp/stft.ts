import { fftDoTamanho } from "./fft";

/**
 * STFT / iSTFT compatíveis bit a bit (até o arredondamento) com
 * `torch.stft(..., window=hann_window(n), normalized=True, center=True,
 * pad_mode="reflect")` e o `torch.istft` correspondente.
 *
 * Layout dos espectrogramas: [bins][frames], contíguo, com real e
 * imaginário em arrays separados. É o mesmo layout que o modelo espera
 * por canal, então dá pra copiar direto pro tensor de entrada.
 */
export interface Espectro {
  re: Float32Array;
  im: Float32Array;
  bins: number;
  frames: number;
}

/** Janela de Hann periódica (o padrão do torch.hann_window). */
export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

const janelas = new Map<number, Float64Array>();
function janelaHann(n: number): Float64Array {
  let w = janelas.get(n);
  if (!w) {
    w = hann(n);
    janelas.set(n, w);
  }
  return w;
}

/**
 * Índice com reflexão sem repetir a borda (modo "reflect" do numpy/torch):
 * para [a b c d], o índice −1 vira b e o índice 4 vira c.
 */
export function refletir(i: number, n: number): number {
  if (n === 1) return 0;
  const periodo = 2 * (n - 1);
  let j = i % periodo;
  if (j < 0) j += periodo;
  return j < n ? j : periodo - j;
}

/** Copia x com `esq` amostras refletidas antes e `dir` depois. */
export function padReflexivo(x: Float32Array, esq: number, dir: number): Float32Array {
  const n = x.length;
  const y = new Float32Array(n + esq + dir);
  for (let i = 0; i < y.length; i++) y[i] = x[refletir(i - esq, n)];
  return y;
}

/** STFT centrada e normalizada (frames = 1 + floor(len / hop)). */
export function stft(x: Float32Array, nfft: number, hop: number): Espectro {
  const meio = nfft >> 1;
  const xp = padReflexivo(x, meio, meio);
  const frames = 1 + Math.floor((xp.length - nfft) / hop);
  const bins = meio + 1;
  const re = new Float32Array(bins * frames);
  const im = new Float32Array(bins * frames);

  const fft = fftDoTamanho(nfft);
  const w = janelaHann(nfft);
  const escala = 1 / Math.sqrt(nfft);
  const br = new Float64Array(nfft);
  const bi = new Float64Array(nfft);

  for (let t = 0; t < frames; t++) {
    const ini = t * hop;
    for (let i = 0; i < nfft; i++) {
      br[i] = xp[ini + i] * w[i];
      bi[i] = 0;
    }
    fft.forward(br, bi);
    for (let k = 0; k < bins; k++) {
      re[k * frames + t] = br[k] * escala;
      im[k * frames + t] = bi[k] * escala;
    }
  }
  return { re, im, bins, frames };
}

/**
 * iSTFT por overlap-add com normalização pelo envelope da janela²,
 * como o torch.istft com center=True e `length` explícito.
 */
export function istft(z: Espectro, hop: number, length: number): Float32Array {
  const { bins, frames } = z;
  const nfft = 2 * (bins - 1);
  const meio = nfft >> 1;
  const total = nfft + hop * (frames - 1);
  const y = new Float64Array(total);
  const env = new Float64Array(total);

  const fft = fftDoTamanho(nfft);
  const w = janelaHann(nfft);
  const escala = Math.sqrt(nfft);
  const br = new Float64Array(nfft);
  const bi = new Float64Array(nfft);

  for (let t = 0; t < frames; t++) {
    // Monta o espectro hermitiano completo; a parte imaginária do DC e do
    // Nyquist é descartada, como no irfft.
    for (let k = 0; k < bins; k++) {
      br[k] = z.re[k * frames + t] * escala;
      bi[k] = z.im[k * frames + t] * escala;
    }
    bi[0] = 0;
    bi[bins - 1] = 0;
    for (let k = 1; k < bins - 1; k++) {
      br[nfft - k] = br[k];
      bi[nfft - k] = -bi[k];
    }
    fft.inverse(br, bi);
    const ini = t * hop;
    for (let i = 0; i < nfft; i++) {
      y[ini + i] += br[i] * w[i];
      env[ini + i] += w[i] * w[i];
    }
  }

  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const j = meio + i;
    if (j >= total) break;
    out[i] = env[j] > 1e-11 ? y[j] / env[j] : 0;
  }
  return out;
}
