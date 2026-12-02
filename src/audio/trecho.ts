/**
 * Separar só um trecho (o loop marcado na onda) em vez da música toda.
 *
 * A IA recebe o trecho com uma margem de contexto dos dois lados (os
 * modelos erram mais nas bordas do que recebem), e a saída volta para a
 * posição original numa faixa do tamanho da música, com silêncio fora do
 * trecho. Assim a onda, o player, o loop e a exportação continuam
 * alinhados com a música, sem caso especial em lugar nenhum.
 */
export interface Recorte {
  /** os canais que vão pro separador (trecho + margens) */
  canais: Float32Array[];
  /** onde o recorte começa na música, em amostras */
  inicio: number;
  /** o trecho pedido, em amostras da música: [a, b) */
  a: number;
  b: number;
}

/** Margem de contexto de cada lado, em segundos. */
export const MARGEM = 1;
/** Rampa nas bordas do trecho, pra não estalar ao tocar fora do loop. */
const RAMPA_S = 0.005;

export function recortarTrecho(
  canais: Float32Array[],
  taxa: number,
  trecho: { ini: number; fim: number },
  margem = MARGEM,
): Recorte {
  const n = canais[0].length;
  const a = Math.max(0, Math.min(n, Math.round(trecho.ini * taxa)));
  const b = Math.max(a, Math.min(n, Math.round(trecho.fim * taxa)));
  const inicio = Math.max(0, a - Math.round(margem * taxa));
  const fim = Math.min(n, b + Math.round(margem * taxa));
  return { canais: canais.map((c) => c.slice(inicio, fim)), inicio, a, b };
}

/** Põe as fontes separadas do recorte de volta numa faixa do tamanho da música. */
export function encaixarTrecho(saidas: Float32Array[][], recorte: Recorte, total: number, taxa: number): Float32Array[][] {
  const { inicio, a, b } = recorte;
  const rampa = Math.min(Math.round(RAMPA_S * taxa), Math.floor((b - a) / 2));
  return saidas.map((fonte) =>
    fonte.map((c) => {
      const y = new Float32Array(total);
      for (let i = a; i < b; i++) {
        let g = 1;
        if (i - a < rampa) g = (i - a) / rampa;
        else if (b - 1 - i < rampa) g = (b - 1 - i) / rampa;
        y[i] = c[i - inicio] * g;
      }
      return y;
    }),
  );
}

/** Na hora de gravar, só o trecho interessa: corta as faixas em [ini, fim). */
export function fatiarTrecho(saidas: Float32Array[][], trecho: { ini: number; fim: number }, taxa: number): Float32Array[][] {
  return saidas.map((fonte) =>
    fonte.map((c) => {
      const a = Math.max(0, Math.min(c.length, Math.round(trecho.ini * taxa)));
      const b = Math.max(a, Math.min(c.length, Math.round(trecho.fim * taxa)));
      return c.slice(a, b);
    }),
  );
}

/** "01m05s-01m21s": vai no nome do arquivo (sem ":", que o Windows não aceita). */
export function rotuloTrecho(trecho: { ini: number; fim: number }): string {
  const f = (t: number) => {
    const s = Math.floor(t);
    return `${String(Math.floor(s / 60)).padStart(2, "0")}m${String(s % 60).padStart(2, "0")}s`;
  };
  return `${f(trecho.ini)}-${f(trecho.fim)}`;
}
