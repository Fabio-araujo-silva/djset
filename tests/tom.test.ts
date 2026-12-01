import { describe, expect, it } from "vitest";
import { camelot, detectarTom } from "../src/audio/analise/tom";

const TAXA = 44100;

/** Toca acordes (tríades com harmônicos) por 2 s cada. */
function progressao(acordes: number[][], repeticoes = 3) {
  const porAcorde = 2 * TAXA;
  const total = acordes.length * porAcorde * repeticoes;
  const x = new Float32Array(total);
  for (let r = 0; r < repeticoes; r++) {
    acordes.forEach((midis, a) => {
      const ini = (r * acordes.length + a) * porAcorde;
      for (const midi of midis) {
        const f = 440 * 2 ** ((midi - 69) / 12);
        for (let h = 1; h <= 4; h++) {
          for (let i = 0; i < porAcorde; i++) {
            x[ini + i] += (0.1 / h) * Math.sin((2 * Math.PI * f * h * i) / TAXA) * Math.exp(-i / TAXA);
          }
        }
      }
    });
  }
  return [x, x];
}

describe("camelot", () => {
  it.each([
    [0, "maior", "8B"],
    [9, "menor", "8A"],
    [7, "maior", "9B"],
    [4, "menor", "9A"],
    [11, "maior", "1B"],
    [5, "maior", "7B"],
    [2, "menor", "7A"],
    [1, "menor", "12A"],
  ] as const)("tônica %i %s = %s", (t, m, esperado) => {
    expect(camelot(t, m)).toBe(esperado);
  });
});

describe("detecção de tom", () => {
  it("Dó maior: C - F - G - C", () => {
    const r = detectarTom(progressao([[48, 60, 64, 67], [53, 65, 69, 72], [55, 67, 71, 74], [48, 60, 64, 67]]), TAXA);
    expect(r?.curto).toBe("C");
    expect(r?.camelot).toBe("8B");
  });

  it("Lá menor: Am - Dm - E - Am", () => {
    const r = detectarTom(progressao([[45, 57, 60, 64], [50, 62, 65, 69], [52, 64, 68, 71], [45, 57, 60, 64]]), TAXA);
    expect(r?.curto).toBe("Am");
    expect(r?.nome).toBe("Lá menor");
  });

  it("Fá# maior (transposto)", () => {
    const r = detectarTom(progressao([[54, 66, 70, 73], [59, 71, 75, 78], [61, 73, 77, 80], [54, 66, 70, 73]]), TAXA);
    expect(r?.curto).toBe("F#");
    expect(r?.camelot).toBe("2B");
  });

  it("silêncio não tem tom", () => {
    expect(detectarTom([new Float32Array(TAXA * 5)], TAXA)).toBeNull();
  });
});
