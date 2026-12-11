/**
 * Pacote que o servidor devolve com as partes separadas:
 *   [4 bytes: tamanho do cabeçalho, little-endian][cabeçalho JSON][flac][flac]...
 */
export interface Pacote {
  taxa: number;
  amostras: number;
  /** tempo que a IA levou no servidor, em segundos */
  segundos: number;
  partes: { id: string; dados: ArrayBuffer }[];
}

export function lerPacote(buf: ArrayBuffer): Pacote {
  if (buf.byteLength < 4) throw new Error("resposta do servidor incompleta");
  const tam = new DataView(buf).getUint32(0, true);
  if (4 + tam > buf.byteLength) throw new Error("resposta do servidor incompleta");
  const cab = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, tam))) as {
    taxa: number;
    amostras: number;
    segundos: number;
    partes: { id: string; bytes: number }[];
  };
  let pos = 4 + tam;
  const partes = cab.partes.map((p) => {
    if (pos + p.bytes > buf.byteLength) throw new Error("resposta do servidor incompleta");
    const dados = buf.slice(pos, pos + p.bytes);
    pos += p.bytes;
    return { id: p.id, dados };
  });
  return { taxa: cab.taxa, amostras: cab.amostras, segundos: cab.segundos, partes };
}

/** O que sobra da mixagem depois de tirar as partes: vira o stem "outros". */
export function resto(mix: Float32Array[], partes: Float32Array[][]): Float32Array[] {
  return mix.map((canal, c) => {
    const saida = canal.slice();
    for (const parte of partes) {
      const p = parte[c];
      for (let i = 0; i < saida.length; i++) saida[i] -= p[i];
    }
    return saida;
  });
}

/**
 * Atraso que o MP3 põe no começo: o codificador (LAME, 576 amostras) e o
 * decodificador do servidor (529) somam 1105 a 44,1 kHz. Só é usado quando a
 * música é silêncio e não dá pra medir.
 */
export const ATRASO_MP3 = 1105;
const ATRASO_MAX = 4096;
const JANELA = 16384;

/**
 * Mede quantas amostras as partes vieram atrasadas em relação à mixagem.
 *
 * A soma das 4 partes é a mixagem que o servidor decodificou do MP3 (o
 * "outros" é o que sobra lá), multiplicada pelo `ganho` usado ao codificar.
 * Procura, no trecho mais forte da música, o deslocamento em que essa soma
 * mais se parece com a mixagem original.
 */
export function acharAtraso(soma: Float32Array, mix: Float32Array, ganho = 1): number {
  const n = Math.min(mix.length, soma.length - ATRASO_MAX);
  if (n < JANELA) return ATRASO_MP3;
  // trecho mais forte (de JANELA em JANELA)
  let melhorIni = 0;
  let melhorEnergia = 0;
  for (let ini = 0; ini + JANELA <= n; ini += JANELA) {
    let e = 0;
    for (let i = ini; i < ini + JANELA; i += 4) e += mix[i] * mix[i];
    if (e > melhorEnergia) {
      melhorEnergia = e;
      melhorIni = ini;
    }
  }
  if (melhorEnergia < 1e-6) return ATRASO_MP3;
  let atraso = ATRASO_MP3;
  let menorErro = Infinity;
  for (let d = 0; d <= ATRASO_MAX; d++) {
    let erro = 0;
    for (let i = melhorIni; i < melhorIni + JANELA; i++) {
      const dif = soma[i + d] / ganho - mix[i];
      erro += dif * dif;
      if (erro >= menorErro) break;
    }
    if (erro < menorErro) {
      menorErro = erro;
      atraso = d;
    }
  }
  return atraso;
}

/** Tira `atraso` amostras do começo, desfaz o ganho e deixa com `n` amostras. */
export function alinhar(canal: Float32Array, atraso: number, n: number, ganho = 1): Float32Array {
  const saida = new Float32Array(n);
  const fim = Math.min(canal.length, atraso + n);
  for (let i = atraso, j = 0; i < fim; i++, j++) saida[j] = canal[i] / ganho;
  return saida;
}
