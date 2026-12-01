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

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** float32 → half, arredondando pro par mais próximo (como o numpy). */
export function floatParaHalf(v: number): number {
  f32[0] = v;
  const x = u32[0];
  const sinal = (x >>> 16) & 0x8000;
  const exp = (x >>> 23) & 0xff;
  let mant = x & 0x7fffff;

  if (exp === 0xff) return sinal | 0x7c00 | (mant ? 0x200 : 0); // inf / NaN
  let e = exp - 127 + 15;
  if (e >= 0x1f) return sinal | 0x7c00; // estoura → infinito
  if (e <= 0) {
    // subnormal em half (ou zero)
    if (e < -10) return sinal;
    mant |= 0x800000;
    const desloc = 14 - e;
    const resto = mant & ((1 << desloc) - 1);
    const meio = 1 << (desloc - 1);
    let h = mant >>> desloc;
    if (resto > meio || (resto === meio && h & 1)) h++;
    return sinal | h;
  }
  const resto = mant & 0x1fff;
  let h = (e << 10) | (mant >>> 13);
  if (resto > 0x1000 || (resto === 0x1000 && h & 1)) h++; // pode subir o expoente: tudo bem
  return sinal | h;
}

export function fp32ParaFp16(v: Float32Array): Uint16Array {
  const out = new Uint16Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = floatParaHalf(v[i]);
  return out;
}
