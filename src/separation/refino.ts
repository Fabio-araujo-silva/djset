import { istft, stft } from "../dsp/stft";

/**
 * Refino de Wiener depois da IA: limpa o vazamento entre os stems.
 *
 * O Demucs entrega cada stem já "quase" separado, mas sempre sobra um pouco
 * de instrumento na voz (e vice-versa). Aqui, em cada ponto do espectrograma
 * (frequência × tempo), a mixagem original é repartida entre os stems na
 * proporção |S_i|^p / Σ|S_j|^p. Com p = 2 (Wiener), onde a voz domina ela
 * fica com quase tudo e onde ela é fraca (o que costuma ser vazamento) quase
 * nada vai pra ela. Os stems continuam somando exatamente a mixagem.
 *
 * Processa em blocos com margem, pra não alocar o espectrograma da música
 * inteira (4 stems × 2 canais de uma faixa de 4 min passariam de 1 GB).
 */
export interface OpcoesRefino {
  /** expoente da máscara: 1 = proporcional, 2 = Wiener (padrão) */
  expoente?: number;
  nfft?: number;
  hop?: number;
  /** tamanho útil de cada bloco, em amostras */
  bloco?: number;
  aoProgresso?: (fracao: number) => void;
  sinal?: AbortSignal;
}

const ceder = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * @param stems [fonte][canal] amostras, como sai do Demucs
 * @param mix [canal] amostras da mixagem
 * @returns stems novos, mesmo formato
 */
export async function refinarWiener(
  stems: Float32Array[][],
  mix: Float32Array[],
  opts: OpcoesRefino = {},
): Promise<Float32Array[][]> {
  const p = opts.expoente ?? 2;
  const nfft = opts.nfft ?? 4096;
  const hop = opts.hop ?? 1024;
  const util = opts.bloco ?? 44100 * 10;
  const margem = 2 * nfft;
  const nf = stems.length;
  const nc = mix.length;
  const n = mix[0].length;
  const saida = stems.map((f) => f.map(() => new Float32Array(n)));
  const totalBlocos = Math.ceil(n / util) * nc;
  let feitos = 0;

  for (let c = 0; c < nc; c++) {
    for (let ini = 0; ini < n; ini += util) {
      if (opts.sinal?.aborted) throw new DOMException("cancelado", "AbortError");
      const fim = Math.min(n, ini + util);
      const a = Math.max(0, ini - margem);
      const b = Math.min(n, fim + margem);
      const len = b - a;

      const X = stft(mix[c].subarray(a, b), nfft, hop);
      const S = stems.map((f) => stft(f[c].subarray(a, b), nfft, hop));
      const total = X.re.length;
      // pesos |S_i|^p, depois normalizados pela soma
      const pesos = S.map(() => new Float32Array(total));
      const soma = new Float32Array(total);
      for (let i = 0; i < nf; i++) {
        const { re, im } = S[i];
        const w = pesos[i];
        for (let k = 0; k < total; k++) {
          const pot = re[k] * re[k] + im[k] * im[k];
          const v = p === 2 ? pot : Math.pow(pot, p / 2);
          w[k] = v;
          soma[k] += v;
        }
      }
      for (let i = 0; i < nf; i++) {
        const w = pesos[i];
        const re = new Float32Array(total);
        const im = new Float32Array(total);
        for (let k = 0; k < total; k++) {
          // sem energia em nenhum stem: reparte por igual
          const m = soma[k] > 1e-20 ? w[k] / soma[k] : 1 / nf;
          re[k] = X.re[k] * m;
          im[k] = X.im[k] * m;
        }
        const y = istft({ re, im, bins: X.bins, frames: X.frames }, hop, len);
        saida[i][c].set(y.subarray(ini - a, fim - a), ini);
      }
      feitos++;
      opts.aoProgresso?.(feitos / totalBlocos);
      await ceder();
    }
  }
  return saida;
}
