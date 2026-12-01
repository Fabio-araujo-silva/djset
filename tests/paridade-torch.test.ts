import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ispecHTDemucs, specHTDemucs } from "../src/separation/demucs/spec";

// Fixtures geradas por tools/gerar_fixtures.py a partir do HTDemucs em PyTorch.
const dir = new URL("./fixtures/", import.meta.url);
const meta = JSON.parse(readFileSync(new URL("spec.json", dir), "utf8")) as {
  L: number;
  bins: number;
  frames: number;
  canais: number;
};

function f32(nome: string): Float32Array {
  const b = readFileSync(new URL(nome, dir));
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
}

function erroRelativo(a: Float32Array, b: Float32Array): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - b[i]) ** 2;
    den += b[i] ** 2;
  }
  return Math.sqrt(num / den);
}

describe("paridade com o PyTorch", () => {
  it("_spec + _magnitude (cac) iguais ao torch", () => {
    const entrada = f32("spec_entrada.f32");
    const esperado = f32("spec_saida.f32"); // [canais*2, bins, frames]
    const plano = meta.bins * meta.frames;
    for (let c = 0; c < meta.canais; c++) {
      const x = entrada.subarray(c * meta.L, (c + 1) * meta.L);
      const z = specHTDemucs(Float32Array.from(x));
      expect(z.frames).toBe(meta.frames);
      expect(erroRelativo(z.re, esperado.subarray((2 * c) * plano, (2 * c + 1) * plano))).toBeLessThan(1e-5);
      expect(erroRelativo(z.im, esperado.subarray((2 * c + 1) * plano, (2 * c + 2) * plano))).toBeLessThan(1e-5);
    }
  });

  it("_ispec igual ao torch", () => {
    const z = { re: f32("ispec_re.f32"), im: f32("ispec_im.f32"), bins: meta.bins, frames: meta.frames };
    const y = ispecHTDemucs(z, meta.L);
    expect(erroRelativo(y, f32("ispec_saida.f32"))).toBeLessThan(1e-5);
  });
});
