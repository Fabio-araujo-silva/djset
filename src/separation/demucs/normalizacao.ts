/**
 * Normalização global que o `demucs.separate` faz antes do apply_model:
 *   ref = wav.mean(0)           (mixagem mono)
 *   wav = (wav - ref.mean()) / ref.std()
 * e o inverso nas fontes separadas. O std é o amostral (n − 1), como no torch.
 */
export interface Estatistica {
  media: number;
  desvio: number;
}

export function estatisticaMono(canais: Float32Array[]): Estatistica {
  const n = canais[0].length;
  const nc = canais.length;
  let soma = 0;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let c = 0; c < nc; c++) m += canais[c][i];
    soma += m / nc;
  }
  const media = soma / n;
  let quad = 0;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let c = 0; c < nc; c++) m += canais[c][i];
    const d = m / nc - media;
    quad += d * d;
  }
  const desvio = Math.sqrt(quad / Math.max(1, n - 1));
  return { media, desvio };
}

/** Devolve cópias normalizadas; silêncio total vira desvio 1 pra não dividir por zero. */
export function normalizar(canais: Float32Array[], e: Estatistica): Float32Array[] {
  const d = e.desvio > 1e-8 ? e.desvio : 1;
  return canais.map((c) => c.map((v) => (v - e.media) / d));
}

/** Desfaz a normalização in-place. */
export function desnormalizar(canais: Float32Array[], e: Estatistica): void {
  const d = e.desvio > 1e-8 ? e.desvio : 1;
  for (const c of canais) for (let i = 0; i < c.length; i++) c[i] = c[i] * d + e.media;
}
