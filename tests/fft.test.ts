import { describe, expect, it } from "vitest";
import { FFT } from "../src/dsp/fft";

function dftIngenua(re: number[], im: number[]) {
  const n = re.length;
  const outRe = new Array<number>(n).fill(0);
  const outIm = new Array<number>(n).fill(0);
  for (let k = 0; k < n; k++) {
    for (let t = 0; t < n; t++) {
      const ang = (-2 * Math.PI * k * t) / n;
      outRe[k] += re[t] * Math.cos(ang) - im[t] * Math.sin(ang);
      outIm[k] += re[t] * Math.sin(ang) + im[t] * Math.cos(ang);
    }
  }
  return { outRe, outIm };
}

function aleatorio(n: number, semente: number) {
  let s = semente;
  return Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296 - 0.5;
  });
}

describe("FFT", () => {
  it("recusa tamanho que não é potência de 2", () => {
    expect(() => new FFT(12)).toThrow();
  });

  it.each([2, 8, 64, 256])("bate com a DFT ingênua (n=%i)", (n) => {
    const re = aleatorio(n, n);
    const im = aleatorio(n, n + 7);
    const { outRe, outIm } = dftIngenua(re, im);
    const r = Float64Array.from(re);
    const i = Float64Array.from(im);
    new FFT(n).forward(r, i);
    for (let k = 0; k < n; k++) {
      expect(r[k]).toBeCloseTo(outRe[k], 9);
      expect(i[k]).toBeCloseTo(outIm[k], 9);
    }
  });

  it("ida e volta devolve o sinal original", () => {
    const n = 4096;
    const re = Float64Array.from(aleatorio(n, 3));
    const im = new Float64Array(n);
    const original = re.slice();
    const f = new FFT(n);
    f.forward(re, im);
    f.inverse(re, im);
    for (let t = 0; t < n; t++) {
      expect(re[t]).toBeCloseTo(original[t], 10);
      expect(im[t]).toBeCloseTo(0, 10);
    }
  });

  it("um seno puro cai num único bin", () => {
    const n = 1024;
    const bin = 37;
    const re = Float64Array.from({ length: n }, (_, t) => Math.cos((2 * Math.PI * bin * t) / n));
    const im = new Float64Array(n);
    new FFT(n).forward(re, im);
    const mag = (k: number) => Math.hypot(re[k], im[k]);
    expect(mag(bin)).toBeCloseTo(n / 2, 6);
    expect(mag(bin + 1)).toBeLessThan(1e-6);
  });
});
