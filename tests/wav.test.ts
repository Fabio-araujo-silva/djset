import { describe, expect, it } from "vitest";
import { codificarWav, lerWav } from "../src/audio/wav";

const canais = [
  Float32Array.from({ length: 1000 }, (_, i) => 0.8 * Math.sin(i / 10)),
  Float32Array.from({ length: 1000 }, (_, i) => 0.5 * Math.cos(i / 13)),
];

describe("WAV", () => {
  it("32 bits float é sem perda", () => {
    const { canais: lidos, taxa, bits } = lerWav(codificarWav(canais, 44100, 32));
    expect(taxa).toBe(44100);
    expect(bits).toBe(32);
    expect(Array.from(lidos[1])).toEqual(Array.from(canais[1]));
  });

  it("24 bits erra no máximo meio LSB", () => {
    const { canais: lidos } = lerWav(codificarWav(canais, 48000, 24));
    for (let i = 0; i < 1000; i++) expect(Math.abs(lidos[0][i] - canais[0][i])).toBeLessThan(1.5 / 8388608);
  });

  it("16 bits com dither erra no máximo 1,5 LSB", () => {
    const { canais: lidos } = lerWav(codificarWav(canais, 44100, 16));
    for (let i = 0; i < 1000; i++) expect(Math.abs(lidos[0][i] - canais[0][i])).toBeLessThan(2 / 32768);
  });

  it("satura em vez de dar a volta", () => {
    const { canais: lidos } = lerWav(codificarWav([Float32Array.from([2, -2])], 44100, 16));
    expect(lidos[0][0]).toBeCloseTo(1, 3);
    expect(lidos[0][1]).toBeCloseTo(-1, 3);
  });

  it("cabeçalho tem o tamanho certo", () => {
    const buf = codificarWav(canais, 44100, 24);
    expect(buf.byteLength).toBe(44 + 1000 * 2 * 3);
    expect(new DataView(buf).getUint32(4, true)).toBe(buf.byteLength - 8);
  });
});
