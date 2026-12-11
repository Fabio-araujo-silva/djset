import { describe, expect, it } from "vitest";
import { acharAtraso, alinhar, ATRASO_MP3, lerPacote, resto } from "../src/separation/pacote";

/** Monta um pacote igual ao do servidor (empacotar, em servidor/djset_modal.py). */
function pacote(partes: Record<string, number[]>, extra = { taxa: 44100, amostras: 3, segundos: 1.5 }): ArrayBuffer {
  const cab = new TextEncoder().encode(
    JSON.stringify({ ...extra, partes: Object.entries(partes).map(([id, b]) => ({ id, bytes: b.length })) }),
  );
  const corpo = Object.values(partes).flat();
  const buf = new Uint8Array(4 + cab.length + corpo.length);
  new DataView(buf.buffer).setUint32(0, cab.length, true);
  buf.set(cab, 4);
  buf.set(corpo, 4 + cab.length);
  return buf.buffer;
}

describe("pacote do servidor", () => {
  it("separa o cabeçalho e os bytes de cada parte", () => {
    const p = lerPacote(pacote({ vocals: [1, 2, 3], drums: [9], bass: [7, 7] }));
    expect(p).toMatchObject({ taxa: 44100, amostras: 3, segundos: 1.5 });
    expect(p.partes.map((x) => [x.id, [...new Uint8Array(x.dados)]])).toEqual([
      ["vocals", [1, 2, 3]],
      ["drums", [9]],
      ["bass", [7, 7]],
    ]);
  });

  it("recusa resposta cortada", () => {
    const inteiro = pacote({ vocals: [1, 2, 3] });
    expect(() => lerPacote(inteiro.slice(0, inteiro.byteLength - 1))).toThrow(/incompleta/);
    expect(() => lerPacote(new ArrayBuffer(2))).toThrow(/incompleta/);
  });
});

describe("montagem dos stems", () => {
  it("alinha: tira o atraso, desfaz o ganho e acerta o tamanho", () => {
    expect([...alinhar(Float32Array.of(0, 0, 1, 2, 3), 2, 2, 0.5)]).toEqual([2, 4]);
    expect([...alinhar(Float32Array.of(0, 1, 2), 1, 4)]).toEqual([1, 2, 0, 0]);
  });

  it("acha o atraso do MP3 comparando a soma das partes com a mixagem", () => {
    const n = 60000;
    const mix = new Float32Array(n);
    let s = 3;
    for (let i = 20000; i < n; i++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      mix[i] = (s / 2 ** 32 - 0.5) * 0.6; // começa em silêncio, como muita música
    }
    for (const atraso of [0, 1105, 2047, 4096]) {
      const soma = new Float32Array(n + 5000);
      for (let i = 0; i < n; i++) soma[i + atraso] = mix[i] * 0.8 + 1e-4 * Math.sin(i); // e um pouco de erro de MP3
      expect(acharAtraso(soma, mix, 0.8)).toBe(atraso);
    }
  });

  it("música muda ou curta demais: usa o atraso conhecido do MP3", () => {
    expect(acharAtraso(new Float32Array(90000), new Float32Array(80000))).toBe(ATRASO_MP3);
    expect(acharAtraso(new Float32Array(9000), new Float32Array(2000))).toBe(ATRASO_MP3);
  });

  it("outros = mixagem menos as partes, sem mexer na mixagem", () => {
    const mix = [Float32Array.of(1, 1, 1), Float32Array.of(0.5, 0.5, 0.5)];
    const voz = [Float32Array.of(0.25, 0, 0), Float32Array.of(0.25, 0, 0)];
    const bateria = [Float32Array.of(0.25, 0.5, 0), Float32Array.of(0, 0.25, 0)];
    const outros = resto(mix, [voz, bateria]);
    expect([...outros[0]]).toEqual([0.5, 0.5, 1]);
    expect([...outros[1]]).toEqual([0.25, 0.25, 0.5]);
    expect([...mix[0]]).toEqual([1, 1, 1]);
  });
});
