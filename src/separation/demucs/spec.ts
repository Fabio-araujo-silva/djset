import { istft, padReflexivo, stft, type Espectro } from "../../dsp/stft";

/**
 * Port de `HTDemucs._spec` e `HTDemucs._ispec` (demucs/htdemucs.py).
 *
 * O HTDemucs não usa a STFT "crua": ele re-enche o sinal com reflexão de
 * 1,5·hop de cada lado, joga fora o último bin (Nyquist) e os 2 frames
 * extras de cada ponta. Assim o número de frames vira exatamente
 * ceil(L / hop), o que alinha o ramo de frequência com o ramo de tempo.
 */
export const NFFT = 4096;
export const HOP = NFFT / 4;

/** Quantos frames o _spec gera para um sinal de L amostras. */
export function framesPara(length: number, hop = HOP): number {
  return Math.ceil(length / hop);
}

export function specHTDemucs(x: Float32Array, nfft = NFFT): Espectro {
  const hop = nfft / 4;
  const le = framesPara(x.length, hop);
  const pad = (hop / 2) * 3;
  const xp = padReflexivo(x, pad, pad + le * hop - x.length);
  const z = stft(xp, nfft, hop);
  if (z.frames !== le + 4) {
    throw new Error(`specHTDemucs: esperava ${le + 4} frames, saiu ${z.frames}`);
  }

  // Corta o bin de Nyquist e os frames [2, 2+le).
  const bins = z.bins - 1;
  const re = new Float32Array(bins * le);
  const im = new Float32Array(bins * le);
  for (let k = 0; k < bins; k++) {
    const origem = k * z.frames + 2;
    re.set(z.re.subarray(origem, origem + le), k * le);
    im.set(z.im.subarray(origem, origem + le), k * le);
  }
  return { re, im, bins, frames: le };
}

export function ispecHTDemucs(z: Espectro, length: number): Float32Array {
  const nfft = 2 * z.bins;
  const hop = nfft / 4;
  // Devolve o bin de Nyquist (zerado) e 2 frames vazios de cada lado.
  const bins = z.bins + 1;
  const frames = z.frames + 4;
  const re = new Float32Array(bins * frames);
  const im = new Float32Array(bins * frames);
  for (let k = 0; k < z.bins; k++) {
    re.set(z.re.subarray(k * z.frames, (k + 1) * z.frames), k * frames + 2);
    im.set(z.im.subarray(k * z.frames, (k + 1) * z.frames), k * frames + 2);
  }
  const pad = (hop / 2) * 3;
  const le = hop * Math.ceil(length / hop) + 2 * pad;
  const x = istft({ re, im, bins, frames }, hop, le);
  return x.slice(pad, pad + length);
}
