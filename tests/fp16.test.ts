import { describe, expect, it } from "vitest";
import { floatParaHalf, fp16ParaFp32, fp32ParaFp16, halfParaFloat } from "../src/separation/demucs/fp16";

describe("fp16 → fp32", () => {
  it.each([
    [0x0000, 0],
    [0x3c00, 1],
    [0xc000, -2],
    [0x3555, 0.333251953125],
    [0x7bff, 65504],
    [0x0001, 2 ** -24],
    [0x7c00, Infinity],
    [0xfc00, -Infinity],
  ])("half 0x%s", (h, f) => {
    expect(halfParaFloat(h)).toBe(f);
  });

  it("NaN continua NaN", () => {
    expect(Number.isNaN(halfParaFloat(0x7e00))).toBe(true);
  });

  it("converte um buffer inteiro pela tabela", () => {
    const halfs = Uint16Array.from([0x3c00, 0xbc00, 0x4000, 0x0000]);
    expect(Array.from(fp16ParaFp32(halfs))).toEqual([1, -1, 2, 0]);
  });
});

describe("fp32 → fp16", () => {
  it("ida e volta é exata pra todo half finito", () => {
    for (let h = 0; h < 65536; h++) {
      const exp = (h >> 10) & 0x1f;
      if (exp === 0x1f) continue;
      const f = halfParaFloat(h);
      const volta = floatParaHalf(f);
      // +0 e −0 são iguais em valor
      if (f === 0) expect(halfParaFloat(volta) === 0).toBe(true);
      else expect(volta).toBe(h);
    }
  });

  it("arredonda pro mais próximo, empate pro par", () => {
    // 1 + 2^-11 fica bem no meio entre 1 e 1+2^-10: vai pro par (1)
    expect(floatParaHalf(1 + 2 ** -11)).toBe(0x3c00);
    expect(floatParaHalf(1 + 3 * 2 ** -11)).toBe(0x3c02);
    expect(floatParaHalf(1 + 2 ** -11 + 2 ** -20)).toBe(0x3c01);
  });

  it("estoura pra infinito e some no subnormal", () => {
    expect(floatParaHalf(1e6)).toBe(0x7c00);
    expect(floatParaHalf(-1e6)).toBe(0xfc00);
    expect(floatParaHalf(1e-10)).toBe(0);
  });

  it("erro relativo de áudio fica abaixo de 2^-11", () => {
    const x = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i) * 0.7);
    const y = fp16ParaFp32(fp32ParaFp16(x));
    for (let i = 0; i < x.length; i++) {
      if (Math.abs(x[i]) > 1e-4) expect(Math.abs(y[i] - x[i]) / Math.abs(x[i])).toBeLessThanOrEqual(2 ** -11);
    }
  });
});
