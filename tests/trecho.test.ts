import { describe, expect, it } from "vitest";
import { encaixarTrecho, recortarTrecho } from "../src/audio/trecho";

const TAXA = 1000;

function rampa(n: number) {
  return new Float32Array(n).map((_, i) => i);
}

describe("separar só o trecho do loop", () => {
  it("recorta o trecho com margem de contexto dos dois lados", () => {
    const x = rampa(10_000);
    const r = recortarTrecho([x, x], TAXA, { ini: 4, fim: 6 }, 1);
    expect(r.a).toBe(4000);
    expect(r.b).toBe(6000);
    expect(r.inicio).toBe(3000);
    expect(r.canais[0].length).toBe(4000);
    expect(r.canais[1][0]).toBe(3000);
  });

  it("a margem não passa do começo nem do fim da música", () => {
    const x = rampa(5000);
    const r = recortarTrecho([x], TAXA, { ini: 0.2, fim: 4.9 }, 1);
    expect(r.inicio).toBe(0);
    expect(r.canais[0].length).toBe(5000);
  });

  it("encaixa de volta na posição original, com silêncio fora do trecho", () => {
    const x = rampa(10_000);
    const r = recortarTrecho([x], TAXA, { ini: 4, fim: 6 }, 1);
    const [[y]] = encaixarTrecho([r.canais], r, 10_000, TAXA);
    expect(y.length).toBe(10_000);
    expect(y[3999]).toBe(0);
    expect(y[6000]).toBe(0);
    expect(y[5000]).toBe(5000); // meio do trecho: igual à música
    // bordas com rampa curta: começa em 0 e sobe
    expect(y[4000]).toBe(0);
    expect(y[4002]).toBeGreaterThan(0);
    expect(y[4002]).toBeLessThan(4002);
  });

  it("trecho invertido ou fora da música não quebra", () => {
    const x = rampa(1000);
    const r = recortarTrecho([x], TAXA, { ini: 5, fim: 9 }, 1);
    expect(r.b).toBe(r.a);
    const [[y]] = encaixarTrecho([r.canais], r, 1000, TAXA);
    expect(y.every((v) => v === 0)).toBe(true);
  });
});

describe("gravar só o trecho", () => {
  it("corta as faixas no trecho", async () => {
    const { fatiarTrecho } = await import("../src/audio/trecho");
    const x = rampa(10_000);
    const [[y]] = fatiarTrecho([[x]], { ini: 2, fim: 3.5 }, TAXA);
    expect(y.length).toBe(1500);
    expect(y[0]).toBe(2000);
  });

  it("rótulo do trecho serve de nome de arquivo", async () => {
    const { rotuloTrecho } = await import("../src/audio/trecho");
    expect(rotuloTrecho({ ini: 65.4, fim: 81.9 })).toBe("01m05s-01m21s");
  });
});
