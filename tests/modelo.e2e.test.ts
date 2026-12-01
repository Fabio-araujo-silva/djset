/**
 * Teste ponta a ponta com o modelo de verdade, comparando com o demucs
 * oficial em Python. É pesado (baixa nada, mas roda o modelo na CPU), então
 * só roda com DJSET_MODELO=1 e depois de `python tools/referencia.py`.
 *
 *   DJSET_MODELO=1 npx vitest run tests/modelo.e2e.test.ts
 */
import { existsSync, readFileSync } from "node:fs";
import * as ort from "onnxruntime-web";
import { describe, expect, it } from "vitest";
import { separarDemucs } from "../src/separation/demucs/separar";
import { abrirSessao, criarNucleo, type Manifesto } from "../src/separation/demucs/sessao";

const raiz = new URL("../", import.meta.url);
const pastaModelo = new URL("public/models/htdemucs/", raiz);
const pastaRef = new URL("tools/out/ref/", raiz);
const ligado = process.env.DJSET_MODELO === "1" && existsSync(new URL("meta.json", pastaRef));

function f32(url: URL) {
  const b = readFileSync(url);
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
}

function sdr(ref: Float32Array, est: Float32Array) {
  let s = 0;
  let r = 0;
  for (let i = 0; i < ref.length; i++) {
    s += ref[i] ** 2;
    r += (ref[i] - est[i]) ** 2;
  }
  return 10 * Math.log10(s / (r + 1e-12));
}

describe.runIf(ligado)("htdemucs de verdade (onnxruntime-web, wasm)", () => {
  it(
    "bate com o demucs em python",
    async () => {
      const manifesto = JSON.parse(readFileSync(new URL("manifesto.json", pastaModelo), "utf8")) as Manifesto;
      const grafo = readFileSync(new URL(manifesto.grafo.arquivo, pastaModelo));
      const pesos = Buffer.concat(manifesto.pesos.partes.map((p) => readFileSync(new URL(p.arquivo, pastaModelo))));

      ort.env.wasm.numThreads = Number(process.env.DJSET_THREADS ?? 4);
      const t0 = performance.now();
      const sessao = await abrirSessao(ort, manifesto, new Uint8Array(grafo), new Uint8Array(pesos));
      const tAbrir = performance.now() - t0;

      const meta = JSON.parse(readFileSync(new URL("meta.json", pastaRef), "utf8"));
      const N = meta.amostras as number;
      const entrada = f32(new URL("entrada.f32", pastaRef));
      const canais = [entrada.slice(0, N), entrada.slice(N, 2 * N)];
      const esperado = f32(new URL("saida.f32", pastaRef));

      const tempos: number[] = [];
      let marca = performance.now();
      const fontes = await separarDemucs(canais, manifesto, criarNucleo(ort, sessao, manifesto), {
        aoProgresso: () => {
          const agora = performance.now();
          tempos.push(agora - marca);
          marca = agora;
        },
      });
      const segundosAudio = N / meta.taxa;
      const segundosGastos = tempos.reduce((a, b) => a + b, 0) / 1000;
      console.log(
        `abrir sessão: ${(tAbrir / 1000).toFixed(1)} s | ${tempos.length} segmentos, ` +
          `${(segundosGastos / tempos.length).toFixed(1)} s cada | ` +
          `${(segundosGastos / segundosAudio).toFixed(2)}x o tempo real`,
      );

      manifesto.fontes.forEach((nome, s) => {
        for (let c = 0; c < 2; c++) {
          const ref = esperado.subarray((s * 2 + c) * N, (s * 2 + c + 1) * N);
          const valor = sdr(ref, fontes[s][c]);
          console.log(`  ${nome.padStart(7)} canal ${c}: SDR vs python = ${valor.toFixed(1)} dB`);
          expect(valor).toBeGreaterThan(40);
        }
      });
      await sessao.release();
    },
    30 * 60 * 1000,
  );
});
