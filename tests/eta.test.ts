import { describe, expect, it } from "vitest";
import { EstimadorEta } from "../src/separation/eta";

describe("estimativa de tempo da separação", () => {
  it("não conta o tempo antes do 0/N (download e abertura do modelo)", () => {
    const e = new EstimadorEta();
    // o pedido saiu no t=0, mas o modelo levou 120 s pra abrir
    e.marcar(0, 10, 120_000);
    e.marcar(1, 10, 140_000);
    const l = e.ler(140_000);
    expect(l.restante).toBeCloseTo(9 * 20, 5);
    expect(l.decorrido).toBeCloseTo(20, 5);
  });

  it("antes do 1º segmento não chuta tempo e a barra fica em 0", () => {
    const e = new EstimadorEta();
    e.marcar(0, 50, 0);
    const l = e.ler(15_000);
    expect(l.restante).toBeNull();
    expect(l.fracao).toBe(0);
    expect(l.decorrido).toBeCloseTo(15, 5);
  });

  it("a barra anda entre um segmento e outro, sem passar do próximo", () => {
    const e = new EstimadorEta();
    e.marcar(0, 4, 0);
    e.marcar(1, 4, 10_000);
    expect(e.ler(15_000).fracao).toBeCloseTo((1 + 0.5) / 4, 5);
    expect(e.ler(60_000).fracao).toBeLessThan(2 / 4);
    expect(e.ler(15_000).restante).toBeCloseTo(25, 5);
    // segmento atrasado: o resto não some
    expect(e.ler(60_000).restante).toBeCloseTo(20, 5);
  });

  it("segue o ritmo recente: 1º segmento lento não domina a conta", () => {
    const e = new EstimadorEta();
    e.marcar(0, 100, 0);
    let t = 60_000; // aquecimento: 60 s no 1º
    e.marcar(1, 100, t);
    for (let k = 2; k <= 11; k++) {
      t += 10_000;
      e.marcar(k, 100, t);
    }
    const porSeg = (e.ler(t).restante ?? 0) / 89;
    expect(porSeg).toBeLessThan(11);
    expect(porSeg).toBeGreaterThan(10);
  });

  it("no fim a fração é 1 e não falta nada", () => {
    const e = new EstimadorEta();
    e.marcar(0, 3, 0);
    for (let k = 1; k <= 3; k++) e.marcar(k, 3, k * 1000);
    const l = e.ler(5000);
    expect(l.fracao).toBe(1);
    expect(l.restante).toBe(0);
  });
});
