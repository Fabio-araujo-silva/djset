/** Utilidades compartilhadas pelas análises (BPM, tom). */

/** Mixagem mono + redução de taxa por média de blocos (passa-baixa simples). */
export function monoReduzido(canais: Float32Array[], fator: number): Float32Array {
  const n = Math.floor(canais[0].length / fator);
  const out = new Float32Array(n);
  const nc = canais.length;
  const escala = 1 / (fator * nc);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const base = i * fator;
    for (let c = 0; c < nc; c++) {
      const ch = canais[c];
      for (let k = 0; k < fator; k++) s += ch[base + k];
    }
    out[i] = s * escala;
  }
  return out;
}

/** Média móvel centrada (janela 2·raio+1), com soma acumulada. */
export function mediaMovel(x: Float32Array, raio: number): Float32Array {
  const n = x.length;
  const acum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) acum[i + 1] = acum[i] + x[i];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - raio);
    const b = Math.min(n, i + raio + 1);
    out[i] = (acum[b] - acum[a]) / (b - a);
  }
  return out;
}

/** Interpolação parabólica do pico em torno do índice i (devolve deslocamento). */
export function refinoParabolico(y: ArrayLike<number>, i: number): number {
  if (i <= 0 || i >= y.length - 1) return 0;
  const a = y[i - 1];
  const b = y[i];
  const c = y[i + 1];
  const den = a - 2 * b + c;
  return den === 0 ? 0 : (0.5 * (a - c)) / den;
}
