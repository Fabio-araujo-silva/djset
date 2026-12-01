import { describe, expect, it } from "vitest";
import { calcularPicos, picoAbsoluto } from "../src/audio/analise/picos";

describe("picos da forma de onda", () => {
  it("acha mínimo, máximo e RMS por coluna", () => {
    const x = Float32Array.from([0, 1, -1, 0, 0.5, 0.5, -0.5, -0.5]);
    const p = calcularPicos([x], 2);
    expect(Array.from(p.min)).toEqual([-1, -0.5]);
    expect(Array.from(p.max)).toEqual([1, 0.5]);
    expect(p.rms[0]).toBeCloseTo(Math.sqrt(0.5));
    expect(p.rms[1]).toBeCloseTo(0.5);
  });

  it("faz a média dos canais", () => {
    const p = calcularPicos([Float32Array.from([1, 1]), Float32Array.from([0, 0])], 1);
    expect(p.max[0]).toBe(0.5);
  });

  it("aguenta mais colunas que amostras", () => {
    const p = calcularPicos([Float32Array.from([0.3, -0.2])], 5);
    expect(p.colunas).toBe(5);
    expect(picoAbsoluto(p)).toBeCloseTo(0.3);
  });
});
