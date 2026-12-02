import { describe, expect, it } from "vitest";
import { type ConfigSpleeter, framesSpleeter, separarSpleeter } from "../src/separation/spleeter/separar";

/** Config pequena pra testar a matemática rápido (mesma estrutura do modelo). */
const CFG: ConfigSpleeter = { fontes: ["a", "b"], taxa: 44100, canais: 2, nfft: 64, hop: 16, frames: 8, bins: 33 };

function sinal(n: number, semente: number) {
  const x = new Float32Array(n);
  let s = semente;
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) % 4294967296;
    x[i] = 0.5 * Math.sin(i * 0.05 * semente) + (s / 4294967296 - 0.5) * 0.3;
  }
  return x;
}

/** Núcleo falso: fonte "a" leva `p` de cada bin, "b" o resto. */
function nucleoFixo(cfg: ConfigSpleeter, p: number) {
  const plano = cfg.canais * cfg.frames * cfg.bins;
  return async (mag: Float32Array) => {
    expect(mag.length).toBe(plano);
    const m = new Float32Array(cfg.fontes.length * plano);
    m.fill(p, 0, plano);
    m.fill(1 - p, plano);
    return m;
  };
}

function erroMax(a: Float32Array, b: Float32Array) {
  let e = 0;
  for (let i = 0; i < a.length; i++) e = Math.max(e, Math.abs(a[i] - b[i]));
  return e;
}

describe("motor leve (Spleeter): STFT/iSTFT por blocos", () => {
  it("conta os frames como o tf.signal (com o frame de zeros na frente)", () => {
    expect(framesSpleeter(10000, 4096, 1024)).toBe(Math.ceil(14096 / 1024));
    expect(framesSpleeter(1024 * 5, 4096, 1024)).toBe(9);
  });

  it("máscara 1 devolve o áudio original, inclusive no começo, no fim e entre blocos", async () => {
    // F = todos os bins: nada é zerado acima do limite
    const n = 1000; // vários blocos de 8 frames, último incompleto
    const L = sinal(n, 1);
    const R = sinal(n, 2);
    const [a, b] = await separarSpleeter([L, R], CFG, nucleoFixo(CFG, 1));
    expect(erroMax(a[0], L)).toBeLessThan(1e-5);
    expect(erroMax(a[1], R)).toBeLessThan(1e-5);
    expect(erroMax(b[0], new Float32Array(n))).toBeLessThan(1e-6);
  });

  it("canais não vazam um pro outro (FFT de dois canais reais numa só)", async () => {
    const n = 700;
    const L = sinal(n, 3);
    const R = new Float32Array(n);
    const [a] = await separarSpleeter([L, R], CFG, nucleoFixo(CFG, 1));
    expect(erroMax(a[1], R)).toBeLessThan(1e-6);
    expect(erroMax(a[0], L)).toBeLessThan(1e-5);
  });

  it("máscaras somando 1 dividem o sinal na proporção", async () => {
    const n = 900;
    const L = sinal(n, 4);
    const R = sinal(n, 5);
    const [a, b] = await separarSpleeter([L, R], CFG, nucleoFixo(CFG, 0.3));
    for (let i = 0; i < n; i++) {
      expect(a[0][i]).toBeCloseTo(0.3 * L[i], 4);
      expect(b[1][i]).toBeCloseTo(0.7 * R[i], 4);
    }
  });

  it("acima do limite de bins a máscara é zero (extensão 'zeros')", async () => {
    const cfg = { ...CFG, bins: 9 }; // só os graves
    const n = 640;
    const agudo = new Float32Array(n).map((_, i) => Math.sin((2 * Math.PI * 20 * i) / 64)); // bin 20
    const [a] = await separarSpleeter([agudo, agudo], cfg, nucleoFixo(cfg, 1));
    let energia = 0;
    for (let i = 100; i < n - 100; i++) energia += a[0][i] ** 2;
    expect(energia).toBeLessThan(1e-6);
  });

  it("avisa o progresso por bloco e cancela", async () => {
    const vistos: number[] = [];
    const n = 1000;
    await separarSpleeter([sinal(n, 1), sinal(n, 2)], CFG, nucleoFixo(CFG, 1), {
      aoProgresso: (p) => vistos.push(p.feitos),
    });
    const total = Math.ceil(framesSpleeter(n, 64, 16) / 8);
    expect(vistos).toEqual(Array.from({ length: total + 1 }, (_, i) => i));

    const ctrl = new AbortController();
    ctrl.abort();
    await expect(separarSpleeter([sinal(n, 1), sinal(n, 2)], CFG, nucleoFixo(CFG, 1), { sinal: ctrl.signal })).rejects.toThrow();
  });
});
