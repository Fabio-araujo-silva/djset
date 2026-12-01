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

/** Padrão de pista com backbeat: bumbo em todo tempo, caixa no 2 e no 4, chimbal em colcheias. */
function backbeat(bpm: number, segundos: number, bumboEmTodo = true, caixa = 0.6, bumboGanho = 0.8) {
  const n = Math.floor(segundos * TAXA);
  const x = new Float32Array(n);
  const p = (60 / bpm) * TAXA;
  let semente = 7;
  const ruido = () => {
    semente = (semente * 1664525 + 1013904223) % 4294967296;
    return semente / 4294967296 - 0.5;
  };
  for (let k = 0; k * p < n; k++) {
    const i0 = Math.round(k * p);
    const bumbo = bumboEmTodo || k % 4 === 0 || k % 4 === 2;
    for (let i = 0; i < 6000 && i0 + i < n; i++) {
      const t = i / TAXA;
      if (bumbo) x[i0 + i] += bumboGanho * Math.sin(2 * Math.PI * (45 + 120 * Math.exp(-t * 35)) * t) * Math.exp(-t * 8);
      if (k % 2 === 1) x[i0 + i] += caixa * ruido() * Math.exp(-t * 18);
    }
    for (const meio of [0, 0.5]) {
      const h0 = Math.round(k * p + meio * p);
      for (let i = 0; i < 1500 && h0 + i < n; i++) x[h0 + i] += 0.1 * ruido() * Math.exp(-i / 200);
    }
  }
  return [x, x];
}

describe("detecção de BPM", () => {
  it.each([124, 128, 120])("backbeat de pista a %s BPM não cai pra metade", (bpm) => {
    const r = detectarBpm(backbeat(bpm, 30), TAXA);
    expect(Math.abs(r.bpm - bpm)).toBeLessThan(0.15);
  });

  // Regressão: caixa de banda larga dominando o fluxo fazia 124 virar 62.
  it("caixa alta e bumbo baixo continuam em 124", () => {
    const r = detectarBpm(backbeat(124, 30, true, 1.5, 0.3), TAXA);
    expect(Math.abs(r.bpm - 124)).toBeLessThan(0.15);
  });

  it("hip-hop a 90 BPM (bumbo no 1 e no 3) não dobra", () => {
    const r = detectarBpm(backbeat(90, 30, false), TAXA);
    expect(Math.abs(r.bpm - 90)).toBeLessThan(0.15);
  });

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
