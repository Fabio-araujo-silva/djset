/**
 * FFT complexa radix-2 iterativa (Cooley-Tukey), in-place.
 *
 * Pré-calcula os twiddles e a tabela de bit-reversal uma vez por tamanho;
 * depois cada transformada só faz as borboletas. Trabalha com dois arrays
 * separados (parte real e imaginária) para não alocar nada no laço quente.
 */
export class FFT {
  readonly n: number;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly rev: Uint32Array;

  constructor(n: number) {
    if (n < 2 || (n & (n - 1)) !== 0) {
      throw new Error(`FFT: tamanho precisa ser potência de 2 (recebeu ${n})`);
    }
    this.n = n;

    const metade = n >> 1;
    this.cos = new Float64Array(metade);
    this.sin = new Float64Array(metade);
    for (let k = 0; k < metade; k++) {
      const ang = (-2 * Math.PI * k) / n;
      this.cos[k] = Math.cos(ang);
      this.sin[k] = Math.sin(ang);
    }

    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  /** Transformada direta: X[k] = Σ x[t]·e^(−2πikt/n). Sobrescreve re/im. */
  forward(re: Float64Array | Float32Array, im: Float64Array | Float32Array): void {
    this.transformar(re, im, false);
  }

  /** Transformada inversa, já dividida por n. Sobrescreve re/im. */
  inverse(re: Float64Array | Float32Array, im: Float64Array | Float32Array): void {
    this.transformar(re, im, true);
    const inv = 1 / this.n;
    for (let i = 0; i < this.n; i++) {
      re[i] *= inv;
      im[i] *= inv;
    }
  }

  private transformar(
    re: Float64Array | Float32Array,
    im: Float64Array | Float32Array,
    inversa: boolean,
  ): void {
    const n = this.n;
    if (re.length < n || im.length < n) throw new Error("FFT: buffer menor que n");

    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }

    const sinal = inversa ? -1 : 1;
    for (let tam = 2; tam <= n; tam <<= 1) {
      const meio = tam >> 1;
      const passo = n / tam;
      for (let ini = 0; ini < n; ini += tam) {
        for (let k = 0; k < meio; k++) {
          const wr = this.cos[k * passo];
          const wi = sinal * this.sin[k * passo];
          const a = ini + k;
          const b = a + meio;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
  }
}

const cache = new Map<number, FFT>();

/** Reaproveita a mesma instância (e as tabelas) para cada tamanho. */
export function fftDoTamanho(n: number): FFT {
  let f = cache.get(n);
  if (!f) {
    f = new FFT(n);
    cache.set(n, f);
  }
  return f;
}
