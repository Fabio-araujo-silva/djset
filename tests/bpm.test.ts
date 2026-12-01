import { describe, expect, it } from "vitest";
import { detectarBpm } from "../src/audio/analise/bpm";

const TAXA = 44100;

/** Bumbo sintético (seno descendo de 150 para 50 Hz) em cada batida + chimbal no contratempo. */
function pista(bpm: number, segundos: number, inicio = 0) {
  const n = Math.floor(segundos * TAXA);
  const x = new Float32Array(n);
  const periodo = (60 / bpm) * TAXA;
  let semente = 1;
  const ruido = () => {
    semente = (semente * 1664525 + 1013904223) % 4294967296;
    return semente / 4294967296 - 0.5;
  };
  for (let b = inicio * TAXA; b < n; b += periodo) {
    const i0 = Math.round(b);
    for (let i = 0; i < 6000 && i0 + i < n; i++) {
      const t = i / TAXA;
      x[i0 + i] += 0.8 * Math.sin(2 * Math.PI * (50 + 100 * Math.exp(-t * 30)) * t) * Math.exp(-t * 9);
    }
    const h0 = Math.round(b + periodo / 2);
    for (let i = 0; i < 1500 && h0 + i < n; i++) x[h0 + i] += 0.15 * ruido() * Math.exp(-i / 300);
  }
  for (let i = 0; i < n; i++) x[i] += 0.01 * ruido();
  return [x, x];
}

describe("detecção de BPM", () => {
  it.each([128, 124.5, 140, 100, 174])("acha %s BPM", (bpm) => {
    const r = detectarBpm(pista(bpm, 30), TAXA);
    expect(Math.abs(r.bpm - bpm)).toBeLessThan(0.15);
  });

  it("acha a fase da primeira batida", () => {
    const r = detectarBpm(pista(120, 20, 0.25), TAXA);
    expect(r.bpm).toBeCloseTo(120, 0);
    // fase módulo o período (0,5 s); o pico do ataque vem uns ms depois
    expect(Math.abs(r.fase - 0.25)).toBeLessThan(0.03);
  });

  it("silêncio dá confiança baixa e não quebra", () => {
    const r = detectarBpm([new Float32Array(TAXA * 10), new Float32Array(TAXA * 10)], TAXA);
    expect(r.confianca).toBeLessThan(0.2);
  });

  it("trecho curto demais devolve 0", () => {
    expect(detectarBpm([new Float32Array(1000)], TAXA).bpm).toBe(0);
  });
});
