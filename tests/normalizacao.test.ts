import { describe, expect, it } from "vitest";
import { desnormalizar, estatisticaMono, normalizar } from "../src/separation/demucs/normalizacao";

describe("normalização global", () => {
  it("calcula média e desvio amostral da mixagem mono", () => {
    const e = estatisticaMono([Float32Array.from([1, 3]), Float32Array.from([3, 5])]);
    // mono = [2, 4] → média 3, std amostral = sqrt(2)
    expect(e.media).toBeCloseTo(3);
    expect(e.desvio).toBeCloseTo(Math.SQRT2);
  });

  it("normalizar e desnormalizar volta ao original", () => {
    const canais = [Float32Array.from([0.1, -0.4, 0.9]), Float32Array.from([0.3, 0.2, -0.7])];
    const e = estatisticaMono(canais);
    const n = normalizar(canais, e);
    desnormalizar(n, e);
    n.forEach((c, i) => c.forEach((v, j) => expect(v).toBeCloseTo(canais[i][j], 6)));
  });

  it("não explode com silêncio", () => {
    const canais = [new Float32Array(10), new Float32Array(10)];
    const n = normalizar(canais, estatisticaMono(canais));
    expect(n[0].every((v) => v === 0)).toBe(true);
  });
});
