/**
 * Resumo da forma de onda para desenhar: para cada coluna de pixels, o
 * mínimo, o máximo e o RMS do trecho. Os dois canais viram mono pela média.
 */
export interface Picos {
  min: Float32Array;
  max: Float32Array;
  rms: Float32Array;
  colunas: number;
}

export function calcularPicos(canais: Float32Array[], colunas: number): Picos {
  const n = canais[0]?.length ?? 0;
  const min = new Float32Array(colunas);
  const max = new Float32Array(colunas);
  const rms = new Float32Array(colunas);
  if (n === 0 || colunas <= 0) return { min, max, rms, colunas };

  const nc = canais.length;
  for (let col = 0; col < colunas; col++) {
    const ini = Math.floor((col * n) / colunas);
    const fim = Math.max(ini + 1, Math.floor(((col + 1) * n) / colunas));
    let lo = Infinity;
    let hi = -Infinity;
    let quad = 0;
    for (let i = ini; i < fim; i++) {
      let v = 0;
      for (let c = 0; c < nc; c++) v += canais[c][i];
      v /= nc;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      quad += v * v;
    }
    min[col] = lo;
    max[col] = hi;
    rms[col] = Math.sqrt(quad / (fim - ini));
  }
  return { min, max, rms, colunas };
}

/** Maior valor absoluto, pra normalizar o desenho de stems baixinhos. */
export function picoAbsoluto(p: Picos): number {
  let m = 0;
  for (let i = 0; i < p.colunas; i++) m = Math.max(m, -p.min[i], p.max[i]);
  return m;
}
