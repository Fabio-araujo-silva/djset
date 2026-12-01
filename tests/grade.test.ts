import { describe, expect, it } from "vitest";
import { batidaMaisProxima, loopEmBatidas } from "../src/audio/grade";

const b = { bpm: 120, fase: 0.1 }; // batidas em 0.1, 0.6, 1.1...

describe("grade de batidas", () => {
  it("acha a batida mais próxima", () => {
    expect(batidaMaisProxima(0.8, b)).toBeCloseTo(0.6);
    expect(batidaMaisProxima(0.9, b)).toBeCloseTo(1.1);
  });

  it("loop começa na batida anterior e dura N tempos", () => {
    const l = loopEmBatidas(1.3, 4, b, 100);
    expect(l.ini).toBeCloseTo(1.1);
    expect(l.fim).toBeCloseTo(3.1);
  });

  it("em cima da batida começa nela mesma", () => {
    expect(loopEmBatidas(1.1, 1, b, 100).ini).toBeCloseTo(1.1);
  });

  it("no fim da música recua pra caber", () => {
    const l = loopEmBatidas(99.5, 8, b, 100);
    expect(l.fim).toBe(100);
    expect(l.ini).toBeCloseTo(96);
  });

  it("sem BPM usa 120 a partir do zero", () => {
    const l = loopEmBatidas(1.2, 2, null, 100);
    expect(l.ini).toBeCloseTo(1);
    expect(l.fim).toBeCloseTo(2);
  });

  it("antes da primeira batida não começa negativo", () => {
    expect(loopEmBatidas(0.05, 4, b, 100).ini).toBeGreaterThanOrEqual(0);
  });
});
