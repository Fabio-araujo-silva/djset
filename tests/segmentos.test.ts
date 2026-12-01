import { describe, expect, it } from "vitest";
import {
  Acumulador,
  offsetsDosSegmentos,
  pesoTriangular,
  recortarComContexto,
} from "../src/separation/demucs/segmentos";

describe("segmentos", () => {
  it("offsets seguem range(0, total, stride) do python", () => {
    expect(offsetsDosSegmentos(1000, 400, 0.25)).toEqual([0, 300, 600, 900]);
  });

  it("peso triangular igual ao do demucs (pico 1, pontas 1/max)", () => {
    const w = pesoTriangular(6);
    // python: cat(arange(1, 4), arange(3, 0, -1)) / 3
    expect(Array.from(w).map((v) => +v.toFixed(4))).toEqual([0.3333, 0.6667, 1, 1, 0.6667, 0.3333]);
  });

  it("recorta usando o áudio vizinho e zera fora da música", () => {
    const x = Float32Array.from([1, 2, 3, 4, 5, 6]);
    // pedaço [4,5,6] (offset 3, len 3) centralizado num alvo de 5 → [3,4,5,6,0]
    expect(Array.from(recortarComContexto(x, 3, 3, 5))).toEqual([3, 4, 5, 6, 0]);
    expect(Array.from(recortarComContexto(x, 0, 2, 4))).toEqual([0, 1, 2, 3]);
  });

  it("com um modelo identidade, a montagem devolve a própria música", () => {
    const total = 2500;
    const seg = 400;
    const x = Float32Array.from({ length: total }, (_, i) => Math.sin(i / 7));
    const peso = pesoTriangular(seg);
    const acc = new Acumulador(2, 1, total, peso);
    for (const off of offsetsDosSegmentos(total, seg, 0.25)) {
      const len = Math.min(seg, total - off);
      const janela = recortarComContexto(x, off, len, seg);
      acc.somar(off, len, (fonte) => janela.map((v) => v * (fonte + 1)));
    }
    const [a, b] = acc.finalizar();
    for (let i = 0; i < total; i++) {
      expect(a[0][i]).toBeCloseTo(x[i], 5);
      expect(b[0][i]).toBeCloseTo(2 * x[i], 5);
    }
  });
});
