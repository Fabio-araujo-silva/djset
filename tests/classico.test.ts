import { describe, expect, it } from "vitest";
import { separarClassico } from "../src/separation/classico/separar";

const TAXA = 44100;
const N = TAXA * 4;

function energia(x: Float32Array, ini = 8192, fim = x.length - 8192) {
  let s = 0;
  for (let i = ini; i < fim; i++) s += x[i] * x[i];
  return s;
}

function seno(f: number, a: number) {
  return Float32Array.from({ length: N }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / TAXA));
}

function cliques() {
  const x = new Float32Array(N);
  for (let i = 0; i < N; i += TAXA / 4) for (let k = 0; k < 64; k++) x[i + k] = (k % 2 ? -1 : 1) * 0.8 * Math.exp(-k / 10);
  return x;
}

const soma = (a: Float32Array, b: Float32Array, ka = 1, kb = 1) => a.map((v, i) => ka * v + kb * b[i]);

describe("separação clássica", () => {
  const voz = seno(440, 0.3); // no centro
  const guitarra = seno(660, 0.3); // só no canal esquerdo
  const baixo = seno(55, 0.4); // no centro, grave
  const bat = cliques(); // no centro, percussivo
  const L = soma(soma(soma(voz, guitarra), baixo), bat);
  const R = soma(soma(voz, baixo), bat);
  const [drums, bass, other, vocals] = separarClassico([L, R], TAXA);

  it("a soma dos stems devolve a música", () => {
    let erro = 0;
    for (let i = 8192; i < N - 8192; i++) {
      const s = drums[0][i] + bass[0][i] + other[0][i] + vocals[0][i];
      erro = Math.max(erro, Math.abs(s - L[i]));
    }
    expect(erro).toBeLessThan(1e-3);
  });

  it("o tom do centro cai na voz e o do canal esquerdo em outros", () => {
    // no canal R só existe a "voz" de 440 Hz entre os harmônicos agudos
    expect(energia(vocals[1])).toBeGreaterThan(5 * energia(other[1]));
    // no L, a guitarra panorâmica deixa "outros" com bastante energia
    expect(energia(other[0])).toBeGreaterThan(0.3 * energia(guitarra));
  });

  it("o grave vai pro baixo", () => {
    expect(energia(bass[1])).toBeGreaterThan(0.6 * energia(baixo));
  });

  it("os cliques vão pra bateria", () => {
    expect(energia(drums[1])).toBeGreaterThan(0.5 * energia(bat));
  });
});
