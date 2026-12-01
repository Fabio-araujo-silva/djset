/**
 * Codificador WAV (RIFF) para exportar stems.
 *
 *  - 16 bits PCM, com dither TPDF (evita distorção de quantização em fades);
 *  - 24 bits PCM;
 *  - 32 bits float (WAVE_FORMAT_IEEE_FLOAT), sem perda nenhuma.
 */
export type Profundidade = 16 | 24 | 32;

const PCM = 1;
const IEEE_FLOAT = 3;

function escreverTexto(v: DataView, pos: number, s: string) {
  for (let i = 0; i < s.length; i++) v.setUint8(pos + i, s.charCodeAt(i));
}

/** Ruído triangular (soma de dois uniformes) de ±1 LSB. */
function criarDither(semente = 0x9e3779b9) {
  let s = semente >>> 0;
  const unif = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  return () => unif() - unif();
}

export function codificarWav(canais: Float32Array[], taxa: number, bits: Profundidade = 24): ArrayBuffer {
  const nc = canais.length;
  const n = canais[0]?.length ?? 0;
  const bytesAmostra = bits / 8;
  const bloco = nc * bytesAmostra;
  const dados = n * bloco;
  const flutuante = bits === 32;
  // float leva chunk "fact" (12 bytes) e cbSize no fmt (fmt de 18 bytes)
  const tamFmt = flutuante ? 18 : 16;
  const tamFact = flutuante ? 12 : 0;
  const cabecalho = 12 + 8 + tamFmt + tamFact + 8;
  const buf = new ArrayBuffer(cabecalho + dados);
  const v = new DataView(buf);

  let p = 0;
  escreverTexto(v, p, "RIFF");
  v.setUint32(p + 4, cabecalho - 8 + dados, true);
  escreverTexto(v, p + 8, "WAVE");
  p += 12;

  escreverTexto(v, p, "fmt ");
  v.setUint32(p + 4, tamFmt, true);
  v.setUint16(p + 8, flutuante ? IEEE_FLOAT : PCM, true);
  v.setUint16(p + 10, nc, true);
  v.setUint32(p + 12, taxa, true);
  v.setUint32(p + 16, taxa * bloco, true);
  v.setUint16(p + 20, bloco, true);
  v.setUint16(p + 22, bits, true);
  if (flutuante) v.setUint16(p + 24, 0, true);
  p += 8 + tamFmt;

  if (flutuante) {
    escreverTexto(v, p, "fact");
    v.setUint32(p + 4, 4, true);
    v.setUint32(p + 8, n, true);
    p += 12;
  }

  escreverTexto(v, p, "data");
  v.setUint32(p + 4, dados, true);
  p += 8;

  if (flutuante) {
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nc; c++, p += 4) v.setFloat32(p, canais[c][i], true);
    }
  } else if (bits === 16) {
    const dither = criarDither();
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nc; c++, p += 2) {
        const q = Math.round(canais[c][i] * 32768 + dither());
        v.setInt16(p, Math.max(-32768, Math.min(32767, q)), true);
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nc; c++, p += 3) {
        let q = Math.round(canais[c][i] * 8388608);
        q = Math.max(-8388608, Math.min(8388607, q));
        v.setUint8(p, q & 0xff);
        v.setUint8(p + 1, (q >> 8) & 0xff);
        v.setUint8(p + 2, (q >> 16) & 0xff);
      }
    }
  }
  return buf;
}

/** Leitor mínimo (usado nos testes e pra conferir exportações). */
export function lerWav(buf: ArrayBuffer): { canais: Float32Array[]; taxa: number; bits: number } {
  const v = new DataView(buf);
  const texto = (p: number) => String.fromCharCode(...new Uint8Array(buf, p, 4));
  if (texto(0) !== "RIFF" || texto(8) !== "WAVE") throw new Error("não é WAV");
  let p = 12;
  let formato = 0;
  let nc = 0;
  let taxa = 0;
  let bits = 0;
  while (p + 8 <= buf.byteLength) {
    const id = texto(p);
    const tam = v.getUint32(p + 4, true);
    if (id === "fmt ") {
      formato = v.getUint16(p + 8, true);
      nc = v.getUint16(p + 10, true);
      taxa = v.getUint32(p + 12, true);
      bits = v.getUint16(p + 22, true);
    } else if (id === "data") {
      const bytes = bits / 8;
      const n = tam / (bytes * nc);
      const canais = Array.from({ length: nc }, () => new Float32Array(n));
      let q = p + 8;
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < nc; c++, q += bytes) {
          if (formato === IEEE_FLOAT) canais[c][i] = v.getFloat32(q, true);
          else if (bits === 16) canais[c][i] = v.getInt16(q, true) / 32768;
          else {
            const x = v.getUint8(q) | (v.getUint8(q + 1) << 8) | (v.getInt8(q + 2) << 16);
            canais[c][i] = x / 8388608;
          }
        }
      }
      return { canais, taxa, bits };
    }
    p += 8 + tam + (tam & 1);
  }
  throw new Error("WAV sem chunk data");
}
