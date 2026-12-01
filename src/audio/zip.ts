/**
 * ZIP mínimo, só "store" (sem compressão): WAV praticamente não comprime,
 * então empacotar sem deflate é mais rápido e o arquivo sai do mesmo
 * tamanho. Usa ZIP64? Não: cada stem de 10 min em float32 tem ~210 MB,
 * e o total cabe no limite de 4 GB do ZIP clássico.
 */
const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(dados: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < dados.length; i++) c = TABELA_CRC[(c ^ dados[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

export interface EntradaZip {
  nome: string;
  dados: Uint8Array;
}

/** Data/hora no formato MS-DOS que o ZIP usa. */
function dataDos(d: Date) {
  const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dia = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { hora, dia };
}

export function criarZip(entradas: EntradaZip[], quando = new Date()): Blob {
  const enc = new TextEncoder();
  const { hora, dia } = dataDos(quando);
  const partes: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const e of entradas) {
    const nome = enc.encode(e.nome);
    const crc = crc32(e.dados);
    const tam = e.dados.length;

    const local = new Uint8Array(30 + nome.length);
    const v = new DataView(local.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true); // versão necessária
    v.setUint16(6, 0x0800, true); // nome em UTF-8
    v.setUint16(8, 0, true); // store
    v.setUint16(10, hora, true);
    v.setUint16(12, dia, true);
    v.setUint32(14, crc, true);
    v.setUint32(18, tam, true);
    v.setUint32(22, tam, true);
    v.setUint16(26, nome.length, true);
    v.setUint16(28, 0, true);
    local.set(nome, 30);
    partes.push(local, e.dados as Uint8Array<ArrayBuffer>);

    const cab = new Uint8Array(46 + nome.length);
    const c = new DataView(cab.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true); // feito por
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, hora, true);
    c.setUint16(14, dia, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, tam, true);
    c.setUint32(24, tam, true);
    c.setUint16(28, nome.length, true);
    c.setUint32(42, offset, true);
    cab.set(nome, 46);
    central.push(cab);

    offset += local.length + tam;
  }

  const tamCentral = central.reduce((s, c) => s + c.length, 0);
  const fim = new Uint8Array(22);
  const f = new DataView(fim.buffer);
  f.setUint32(0, 0x06054b50, true);
  f.setUint16(8, entradas.length, true);
  f.setUint16(10, entradas.length, true);
  f.setUint32(12, tamCentral, true);
  f.setUint32(16, offset, true);

  return new Blob([...partes, ...(central as Uint8Array<ArrayBuffer>[]), fim], { type: "application/zip" });
}
