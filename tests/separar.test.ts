import { describe, expect, it, vi } from "vitest";
import { separarDemucs, type ConfigModelo, type Nucleo } from "../src/separation/demucs/separar";
import { framesPara } from "../src/separation/demucs/spec";

// Um "modelo" pequeno: segmento de 8192 amostras em vez de 343 980.
const L = 8192;
const cfg: ConfigModelo = {
  fontes: ["tempo", "freq"],
  taxa: 44100,
  canais: 2,
  segmento: L,
  bins: 2048,
  frames: framesPara(L),
};

/** Fonte 0 = o mix pelo ramo de tempo; fonte 1 = o mix pelo ramo de frequência. */
const nucleoEspelho: Nucleo = async (mix, mag) => {
  const plano = cfg.bins * cfg.frames;
  const spec = new Float32Array(2 * 4 * plano);
  spec.set(mag, 4 * plano); // fonte 1 recebe o próprio espectro
  const wave = new Float32Array(2 * 2 * L);
  wave.set(mix, 0); // fonte 0 recebe o próprio áudio
  return { spec, wave };
};

function musica(n: number) {
  return [0, 1].map((c) =>
    Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin(i * (0.01 + 0.003 * c)) + 0.1 * Math.sin(i * 0.31)),
  );
}

describe("separarDemucs", () => {
  it("ramo de tempo: devolve a música exata (normalização + fatias + pesos)", async () => {
    const canais = musica(30000);
    const [tempo] = await separarDemucs(canais, cfg, nucleoEspelho);
    for (let c = 0; c < 2; c++) {
      for (let i = 0; i < canais[c].length; i += 97) expect(tempo[c][i]).toBeCloseTo(canais[c][i], 4);
    }
  });

  it("ramo de frequência: reconstrói o miolo (bordas da música são aproximadas)", async () => {
    const canais = musica(30000);
    const [, freq] = await separarDemucs(canais, cfg, nucleoEspelho);
    let erro = 0;
    for (let i = 4096; i < 30000 - 4096; i++) erro = Math.max(erro, Math.abs(freq[0][i] - canais[0][i]));
    expect(erro).toBeLessThan(0.02);
  });

  it("avisa o progresso a cada segmento", async () => {
    const fn = vi.fn();
    await separarDemucs(musica(20000), cfg, nucleoEspelho, { aoProgresso: fn });
    expect(fn).toHaveBeenNthCalledWith(1, { feitos: 0, total: 4 });
    expect(fn).toHaveBeenLastCalledWith({ feitos: 4, total: 4 });
  });

  it("para quando cancelado", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(separarDemucs(musica(20000), cfg, nucleoEspelho, { sinal: ctrl.signal })).rejects.toThrow();
  });

  it("cancela no meio, entre segmentos (evento de macrotarefa)", async () => {
    const ctrl = new AbortController();
    let chamadas = 0;
    const lento: Nucleo = async (mix, mag) => {
      chamadas++;
      // o cancelamento chega como mensagem (macrotarefa) durante o 1º segmento
      if (chamadas === 1) setTimeout(() => ctrl.abort(), 0);
      return nucleoEspelho(mix, mag);
    };
    await expect(separarDemucs(musica(30000), cfg, lento, { sinal: ctrl.signal })).rejects.toThrow();
    expect(chamadas).toBe(1);
  });

  it("recusa mono", async () => {
    await expect(separarDemucs([new Float32Array(100)], cfg, nucleoEspelho)).rejects.toThrow(/canais/);
  });
});
