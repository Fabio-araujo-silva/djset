/**
 * Port do fatiamento de `demucs.apply.apply_model` (split=True, shifts=0).
 *
 * A música é cortada em segmentos do tamanho de treino do modelo, com
 * sobreposição. Cada pedaço processado é somado de volta com um peso
 * triangular, e no fim tudo é dividido pela soma dos pesos. Isso esconde
 * as bordas, onde o modelo erra mais.
 */

/** Offsets de início de cada segmento: range(0, total, stride). */
export function offsetsDosSegmentos(total: number, tamanho: number, overlap: number): number[] {
  const stride = Math.trunc((1 - overlap) * tamanho);
  if (stride <= 0) throw new Error("overlap alto demais: stride zerou");
  const offs: number[] = [];
  for (let o = 0; o < total; o += stride) offs.push(o);
  return offs;
}

/** Peso triangular normalizado: sobe de 1 até o meio e desce até 1. */
export function pesoTriangular(tamanho: number): Float32Array {
  const meio = Math.floor(tamanho / 2);
  const w = new Float32Array(tamanho);
  for (let i = 0; i < meio; i++) w[i] = i + 1;
  for (let i = meio; i < tamanho; i++) w[i] = tamanho - i;
  let max = 0;
  for (const v of w) if (v > max) max = v;
  for (let i = 0; i < tamanho; i++) w[i] /= max;
  return w;
}

/**
 * Equivalente a `TensorChunk(mix, offset, comprimento).padded(alvo)`:
 * centraliza o pedaço numa janela de `alvo` amostras, usando o áudio
 * vizinho de verdade quando existe e zeros fora da música.
 */
export function recortarComContexto(
  canal: Float32Array,
  offset: number,
  comprimento: number,
  alvo: number,
): Float32Array {
  const delta = alvo - comprimento;
  if (delta < 0) throw new Error("recortarComContexto: alvo menor que o pedaço");
  const ini = offset - Math.floor(delta / 2);
  const fim = ini + alvo;
  const iniReal = Math.max(0, ini);
  const fimReal = Math.min(canal.length, fim);
  const out = new Float32Array(alvo);
  if (fimReal > iniReal) out.set(canal.subarray(iniReal, fimReal), iniReal - ini);
  return out;
}

/**
 * Soma ponderada dos segmentos já separados.
 * Layout da saída: saidas[fonte][canal] com `total` amostras.
 */
export class Acumulador {
  readonly saidas: Float32Array[][];
  private readonly somaPesos: Float32Array;

  constructor(
    readonly fontes: number,
    readonly canais: number,
    readonly total: number,
    private readonly peso: Float32Array,
  ) {
    this.saidas = Array.from({ length: fontes }, () =>
      Array.from({ length: canais }, () => new Float32Array(total)),
    );
    this.somaPesos = new Float32Array(total);
  }

  /**
   * Recebe a saída do modelo para um segmento (já com o tamanho de treino)
   * e soma só o trecho central de `comprimento` amostras (center_trim).
   * `pedaco(fonte, canal)` devolve a saída daquela fonte/canal.
   */
  somar(
    offset: number,
    comprimento: number,
    pedaco: (fonte: number, canal: number) => Float32Array,
  ): void {
    for (let s = 0; s < this.fontes; s++) {
      for (let c = 0; c < this.canais; c++) {
        const p = pedaco(s, c);
        const corte = Math.floor((p.length - comprimento) / 2);
        const dest = this.saidas[s][c];
        for (let i = 0; i < comprimento; i++) dest[offset + i] += this.peso[i] * p[corte + i];
      }
    }
    for (let i = 0; i < comprimento; i++) this.somaPesos[offset + i] += this.peso[i];
  }

  /** Divide pela soma dos pesos e devolve as fontes. */
  finalizar(): Float32Array[][] {
    for (const fonte of this.saidas) {
      for (const canal of fonte) {
        for (let i = 0; i < this.total; i++) {
          const w = this.somaPesos[i];
          canal[i] = w > 0 ? canal[i] / w : 0;
        }
      }
    }
    return this.saidas;
  }
}
