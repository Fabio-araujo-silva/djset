/**
 * Conversão de float16 (IEEE 754 half) para float32, usada pra expandir os
 * pesos do modelo, que viajam em fp16 pra baixar metade.
 *
 * Usa uma tabela de 65 536 entradas (256 KB): cada half vira um float32
 * com um único acesso, o que converte ~42 M pesos em poucas centenas de ms.
 */
let tabela: Float32Array | null = null;

function halfParaFloat(h: number): number {
  const sinal = h & 0x8000 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sinal * 2 ** -14 * (frac / 1024); // subnormal (ou zero)
  if (exp === 0x1f) return frac ? NaN : sinal * Infinity;
  return sinal * 2 ** (exp - 15) * (1 + frac / 1024);
}

function obterTabela(): Float32Array {
  if (!tabela) {
    tabela = new Float32Array(65536);
    for (let h = 0; h < 65536; h++) tabela[h] = halfParaFloat(h);
  }
  return tabela;
}

/** Converte um buffer de halfs (little-endian) para Float32Array. */
export function fp16ParaFp32(halfs: Uint16Array, destino?: Float32Array): Float32Array {
  const t = obterTabela();
  const out = destino ?? new Float32Array(halfs.length);
  for (let i = 0; i < halfs.length; i++) out[i] = t[halfs[i]];
  return out;
}

export { halfParaFloat };
