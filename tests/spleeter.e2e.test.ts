/**
 * Motor LEVE de ponta a ponta: pipeline TypeScript + ONNX (pesos fp16)
 * contra o Spleeter oficial (TensorFlow) no mesmo trecho. Pesado, então só
 * roda com DJSET_MODELO=1 e depois de `tools/spleeter_referencia.py`.
 *
 *   DJSET_MODELO=1 npx vitest run tests/spleeter.e2e.test.ts
 */
import { existsSync, readFileSync } from "node:fs";
import * as ort from "onnxruntime-web";
import { describe, expect, it } from "vitest";
import { abrirSessao } from "../src/separation/demucs/sessao";
import { separarSpleeter } from "../src/separation/spleeter/separar";
import { criarNucleoSpleeter, type ManifestoSpleeter } from "../src/separation/spleeter/sessao";

const raiz = new URL("../", import.meta.url);
const pastaModelo = new URL("public/models/spleeter/", raiz);
const pastaRef = new URL("tools/out/ref-spleeter/", raiz);
const ligado = process.env.DJSET_MODELO === "1" && existsSync(new URL("saida.f32", pastaRef));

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

describe.runIf(ligado)("spleeter de verdade (onnxruntime-web, wasm)", () => {
  it(
    "bate com o spleeter oficial",
    async () => {
      const manifesto = JSON.parse(readFileSync(new URL("manifesto.json", pastaModelo), "utf8")) as ManifestoSpleeter;
      const grafo = readFileSync(new URL(manifesto.grafo.arquivo, pastaModelo));
      const pesos = Buffer.concat(manifesto.pesos.partes.map((p) => readFileSync(new URL(p.arquivo, pastaModelo))));
      ort.env.wasm.numThreads = Number(process.env.DJSET_THREADS ?? 4);
      const sessao = await abrirSessao(ort, manifesto, new Uint8Array(grafo), new Uint8Array(pesos));

      const meta = JSON.parse(readFileSync(new URL("meta.json", pastaRef), "utf8"));
      const N = meta.amostras as number;
      const entrada = f32(new URL("tools/out/ref/entrada.f32", raiz));
      const canais = [entrada.slice(0, N), entrada.slice(N, 2 * N)];
      const esperado = f32(new URL("saida.f32", pastaRef));

      const t0 = performance.now();
      const fontes = await separarSpleeter(canais, manifesto, criarNucleoSpleeter(ort, sessao, manifesto));
      const s = (performance.now() - t0) / 1000;
      console.log(`${s.toFixed(1)} s para ${(N / meta.taxa).toFixed(0)} s de áudio (${(s / (N / meta.taxa)).toFixed(2)}x o tempo real)`);

      expect(meta.fontes).toEqual(manifesto.fontes);
      manifesto.fontes.forEach((nome, f) => {
        for (let c = 0; c < 2; c++) {
          const ref = esperado.subarray((f * 2 + c) * N, (f * 2 + c + 1) * N);
          const valor = sdr(ref, fontes[f][c]);
          console.log(`  ${nome.padStart(7)} canal ${c}: SDR vs spleeter = ${valor.toFixed(1)} dB`);
          expect(valor).toBeGreaterThan(40);
        }
      });
      await sessao.release();
    },
    10 * 60 * 1000,
  );
});
