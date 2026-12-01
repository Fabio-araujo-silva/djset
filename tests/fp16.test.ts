import { describe, expect, it } from "vitest";
import { fp16ParaFp32, halfParaFloat } from "../src/separation/demucs/fp16";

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
