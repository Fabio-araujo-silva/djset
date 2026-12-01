import { desnormalizar, estatisticaMono, normalizar } from "./normalizacao";
import { Acumulador, offsetsDosSegmentos, pesoTriangular, recortarComContexto } from "./segmentos";
import { ispecHTDemucs, specHTDemucs } from "./spec";

/** O que o manifesto do modelo diz sobre formatos. */
export interface ConfigModelo {
  fontes: string[];
  taxa: number;
  canais: number;
  segmento: number;
  bins: number;
  frames: number;
}

/**
 * Saída do grafo ONNX, achatada:
 *   spec [S, canais*2, bins, frames]
 *   wave [S, canais, segmento]
 */
export interface SaidaNucleo {
  spec: Float32Array;
  wave: Float32Array;
}

/** Roda o grafo num segmento: mix [canais, L] e mag [canais*2, bins, frames]. */
export type Nucleo = (mix: Float32Array, mag: Float32Array) => Promise<SaidaNucleo>;

export interface Progresso {
  feitos: number;
  total: number;
}

export interface OpcoesSeparacao {
  /** Fração de sobreposição entre segmentos (0.25 é o padrão do Demucs). */
  overlap?: number;
  aoProgresso?: (p: Progresso) => void;
  sinal?: AbortSignal;
}

/** Monta o tensor mag [canais*2, bins, frames] a partir do áudio do segmento. */
export function montarMag(janelas: Float32Array[], cfg: ConfigModelo): Float32Array {
  const plano = cfg.bins * cfg.frames;
  const mag = new Float32Array(cfg.canais * 2 * plano);
  janelas.forEach((x, c) => {
    const z = specHTDemucs(x);
    if (z.bins !== cfg.bins || z.frames !== cfg.frames) {
      throw new Error(`espectro ${z.bins}x${z.frames}, modelo espera ${cfg.bins}x${cfg.frames}`);
    }
    mag.set(z.re, 2 * c * plano);
    mag.set(z.im, (2 * c + 1) * plano);
  });
  return mag;
}

/** Converte a saída de um segmento em áudio: ispec(spec) + wave, por fonte/canal. */
export function decodificarSegmento(saida: SaidaNucleo, cfg: ConfigModelo): Float32Array[][] {
  const plano = cfg.bins * cfg.frames;
  const L = cfg.segmento;
  return cfg.fontes.map((_, s) =>
    Array.from({ length: cfg.canais }, (_, c) => {
      const base = (s * cfg.canais * 2 + 2 * c) * plano;
      const re = saida.spec.subarray(base, base + plano);
      const im = saida.spec.subarray(base + plano, base + 2 * plano);
      const x = ispecHTDemucs({ re, im, bins: cfg.bins, frames: cfg.frames }, L);
      const w = saida.wave.subarray((s * cfg.canais + c) * L, (s * cfg.canais + c + 1) * L);
      for (let i = 0; i < L; i++) x[i] += w[i];
      return x;
    }),
  );
}

/**
 * Separa uma música inteira (canais na taxa do modelo) em fontes.
 * Devolve saidas[fonte][canal].
 */
export async function separarDemucs(
  canais: Float32Array[],
  cfg: ConfigModelo,
  nucleo: Nucleo,
  opts: OpcoesSeparacao = {},
): Promise<Float32Array[][]> {
  if (canais.length !== cfg.canais) {
    throw new Error(`o modelo espera ${cfg.canais} canais, chegaram ${canais.length}`);
  }
  const total = canais[0].length;
  const L = cfg.segmento;
  const est = estatisticaMono(canais);
  const norm = normalizar(canais, est);

  const offsets = offsetsDosSegmentos(total, L, opts.overlap ?? 0.25);
  const acc = new Acumulador(cfg.fontes.length, cfg.canais, total, pesoTriangular(L));
  const mix = new Float32Array(cfg.canais * L);
  // avisa já no começo, pra interface mostrar "0/N" em vez de parecer parada
  opts.aoProgresso?.({ feitos: 0, total: offsets.length });

  for (let i = 0; i < offsets.length; i++) {
    // Cede uma macrotarefa: o await do modelo só libera microtarefas, e sem
    // isso a mensagem "cancelar" do worker nunca seria processada a tempo.
    await new Promise((r) => setTimeout(r, 0));
    opts.sinal?.throwIfAborted();
    const off = offsets[i];
    const comp = Math.min(L, total - off);
    const janelas = norm.map((c) => recortarComContexto(c, off, comp, L));
    janelas.forEach((j, c) => mix.set(j, c * L));
    const saida = await nucleo(mix, montarMag(janelas, cfg));
    const fontes = decodificarSegmento(saida, cfg);
    acc.somar(off, comp, (s, c) => fontes[s][c]);
    opts.aoProgresso?.({ feitos: i + 1, total: offsets.length });
  }

  const saidas = acc.finalizar();
  for (const fonte of saidas) desnormalizar(fonte, est);
  return saidas;
}
