import { describe, expect, it } from "vitest";
import { framesPara, ispecHTDemucs, specHTDemucs } from "../src/separation/demucs/spec";

function seno(n: number, f: number, sr = 44100) {
  return Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / sr));
}

describe("spec do HTDemucs", () => {
  it("gera ceil(L/hop) frames e 2048 bins", () => {
    const z = specHTDemucs(new Float32Array(343980));
    expect(z.bins).toBe(2048);
    expect(z.frames).toBe(framesPara(343980));
    expect(z.frames).toBe(336);
  });

  // O _ispec zera os 2 frames de cada ponta, então a borda não volta
  // perfeita (no Demucs isso é coberto pela sobreposição dos segmentos).
  it("ida e volta reconstrói o miolo do sinal", () => {
    const x = seno(44100, 440);
    for (let i = 0; i < x.length; i++) x[i] += 0.2 * Math.sin(i * 0.37);
    const y = ispecHTDemucs(specHTDemucs(x), x.length);
    let erro = 0;
    for (let i = 4096; i < x.length - 4096; i++) erro = Math.max(erro, Math.abs(x[i] - y[i]));
    expect(erro).toBeLessThan(1e-4);
  });
});
