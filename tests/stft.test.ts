import { describe, expect, it } from "vitest";
import { hann, istft, padReflexivo, refletir, stft } from "../src/dsp/stft";

function ruido(n: number, semente = 1) {
  let s = semente;
  return Float32Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296 - 0.5;
  });
}

describe("reflexão", () => {
  it("reflete sem repetir a borda", () => {
    const x = Float32Array.from([1, 2, 3, 4]);
    expect(Array.from(padReflexivo(x, 2, 2))).toEqual([3, 2, 1, 2, 3, 4, 3, 2]);
  });

  it("dá a volta quando o pad é maior que o sinal", () => {
    expect(refletir(-5, 3)).toBe(1);
    expect(refletir(7, 3)).toBe(1);
  });
});

describe("hann", () => {
  it("é periódica: começa em 0 e não termina em 0", () => {
    const w = hann(8);
    expect(w[0]).toBe(0);
    expect(w[4]).toBeCloseTo(1, 12);
    expect(w[7]).toBeGreaterThan(0);
  });
});

describe("stft / istft", () => {
  it("tem o número de frames do torch (center=True)", () => {
    const z = stft(new Float32Array(10000), 4096, 1024);
    expect(z.bins).toBe(2049);
    expect(z.frames).toBe(1 + Math.floor(10000 / 1024));
  });

  it("normalized=True preserva a energia de um ruído (Parseval aproximado)", () => {
    const x = ruido(1 << 15);
    const z = stft(x, 1024, 256);
    let ex = 0;
    for (const v of x) ex += v * v;
    let ez = 0;
    for (let i = 0; i < z.re.length; i++) ez += z.re[i] ** 2 + z.im[i] ** 2;
    // Hann com hop n/4 soma w² = 1.5 por amostra; metade do espectro conta ~½.
    expect(ez / ex).toBeGreaterThan(0.6);
    expect(ez / ex).toBeLessThan(0.9);
  });

  it("reconstrói o sinal na ida e volta", () => {
    const x = ruido(50000, 9);
    const y = istft(stft(x, 4096, 1024), 1024, x.length);
    let erro = 0;
    for (let i = 0; i < x.length; i++) erro = Math.max(erro, Math.abs(x[i] - y[i]));
    expect(erro).toBeLessThan(1e-5);
  });
});
