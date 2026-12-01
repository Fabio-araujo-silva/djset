import { describe, expect, it } from "vitest";
import { medianaDeslizante } from "../src/dsp/mediana";

function ingenua(x: number[], raio: number) {
  return x.map((_, i) => {
    const j = x.slice(Math.max(0, i - raio), Math.min(x.length, i + raio + 1)).sort((a, b) => a - b);
    const m = j.length >> 1;
    return j.length & 1 ? j[m] : (j[m - 1] + j[m]) / 2;
  });
}

describe("mediana deslizante", () => {
  it("bate com a versão ingênua", () => {
    const x = [5, 1, 9, 3, 3, 8, 2, 7, 6, 0, 4, 4, 1];
    const out = new Float32Array(x.length);
    medianaDeslizante(Float32Array.from(x), 0, 1, x.length, 2, out);
    expect(Array.from(out)).toEqual(ingenua(x, 2));
  });

  it("funciona com passo (coluna de uma matriz)", () => {
    // matriz 3x4 linha a linha; mediana da coluna 1 ao longo das linhas
    const m = Float32Array.from([0, 9, 0, 0, 0, 1, 0, 0, 0, 5, 0, 0]);
    const out = new Float32Array(12);
    medianaDeslizante(m, 1, 4, 3, 1, out);
    expect([out[1], out[5], out[9]]).toEqual([5, 5, 3]);
  });

  it("remove um impulso isolado", () => {
    const x = Float32Array.from([1, 1, 1, 50, 1, 1, 1]);
    const out = new Float32Array(7);
    medianaDeslizante(x, 0, 1, 7, 1, out);
    expect(out[3]).toBe(1);
  });
});
