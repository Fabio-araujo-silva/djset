import { describe, expect, it } from "vitest";
import { refinarWiener } from "../src/separation/refino";

const TAXA = 44100;
const seno = (n: number, f: number, a: number) =>
  Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / TAXA));
const soma = (...xs: Float32Array[]) => xs[0].map((_, i) => xs.reduce((s, x) => s + x[i], 0));
const energia = (x: Float32Array) => x.reduce((s, v) => s + v * v, 0);
/** energia do componente de frequência f (projeção em seno e cosseno) */
const componente = (x: Float32Array, f: number) => {
  let a = 0;
  let b = 0;
  for (let i = 0; i < x.length; i++) {
    a += x[i] * Math.sin((2 * Math.PI * f * i) / TAXA);
    b += x[i] * Math.cos((2 * Math.PI * f * i) / TAXA);
  }
  return (a * a + b * b) / x.length;
};

describe("refino de Wiener", () => {
  const n = TAXA * 3;
  const voz = seno(n, 880, 0.4);
  const baixo = seno(n, 110, 0.5);
  const mix = [soma(voz, baixo), soma(voz, baixo)];
  // a "IA" deixou 10% do baixo vazando na voz (e tirou do baixo)
  const vazada = soma(voz, seno(n, 110, 0.05));
  const baixoEst = seno(n, 110, 0.45);
  const stems = [
    [baixoEst, baixoEst],
    [vazada, vazada],
  ];

  it("tira o vazamento da voz e os stems continuam somando a mixagem", async () => {
    const [b, v] = await refinarWiener(stems, mix, { bloco: TAXA });
    const meio = (x: Float32Array) => x.subarray(TAXA / 2, n - TAXA / 2);
    // vazamento do baixo na voz: (0,05²/(0,05²+0,45²))·0,5 ≈ 0,006, uns 18 dB a menos
    const antes = componente(meio(vazada), 110);
    const depois = componente(meio(v[0]), 110);
    expect(10 * Math.log10(antes / depois)).toBeGreaterThan(15);
    // a voz continua lá
    expect(componente(meio(v[0]), 880)).toBeGreaterThan(0.9 * componente(meio(voz), 880));
    // soma = mixagem
    const resto = soma(b[0], v[0]).map((x, i) => x - mix[0][i]);
    expect(energia(resto) / energia(mix[0])).toBeLessThan(1e-6);
  });

  it("emenda dos blocos não deixa marca", async () => {
    const [, emBlocos] = await refinarWiener(stems, mix, { bloco: 20000 });
    const [, inteiro] = await refinarWiener(stems, mix, { bloco: n });
    const dif = emBlocos[0].map((x, i) => x - inteiro[0][i]);
    expect(energia(dif) / energia(inteiro[0])).toBeLessThan(1e-6);
  });

  it("respeita o cancelamento", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(refinarWiener(stems, mix, { sinal: ctrl.signal })).rejects.toThrow();
  });
});
