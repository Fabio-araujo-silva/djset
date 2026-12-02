import type * as OrtTipos from "onnxruntime-web";
import { fp16ParaFp32 } from "./fp16";
import type { ConfigModelo, Nucleo } from "./separar";

type Ort = typeof OrtTipos;

/** O que todo modelo publicado em public/models tem no manifesto. */
export interface ManifestoBase {
  nome: string;
  fontes: string[];
  taxa: number;
  canais: number;
  nfft: number;
  hop: number;
  grafo: { arquivo: string; bytes: number; sha256: string };
  pesos: {
    nome: string;
    formato: "float16";
    bytes: number;
    partes: { arquivo: string; bytes: number; sha256: string }[];
  };
  licenca: string;
}

/** Manifesto do Demucs (motor IA). */
export interface Manifesto extends ManifestoBase, ConfigModelo {}

export interface OpcoesSessao {
  /** "wasm" (CPU, funciona em tudo) ou "webgpu" (experimental). */
  backend?: "wasm" | "webgpu";
}

/**
 * Abre a sessão do ONNX Runtime a partir do grafo e dos pesos em fp16.
 * Os pesos são expandidos pra fp32 e entregues como "external data" com o
 * mesmo nome que o grafo referencia.
 */
export async function abrirSessao(
  ort: Ort,
  manifesto: ManifestoBase,
  grafo: Uint8Array,
  pesos16: Uint8Array,
  opts: OpcoesSessao = {},
): Promise<OrtTipos.InferenceSession> {
  if (pesos16.byteLength !== manifesto.pesos.bytes) {
    throw new Error(`pesos com ${pesos16.byteLength} bytes, o manifesto diz ${manifesto.pesos.bytes}`);
  }
  const halfs = new Uint16Array(pesos16.buffer, pesos16.byteOffset, pesos16.byteLength / 2);
  const pesos32 = fp16ParaFp32(halfs);
  return ort.InferenceSession.create(grafo, {
    executionProviders: [opts.backend ?? "wasm"],
    graphOptimizationLevel: "all",
    externalData: [{ path: manifesto.pesos.nome, data: new Uint8Array(pesos32.buffer) }],
  });
}

/** Embrulha a sessão no formato de núcleo que o laço de separação usa. */
export function criarNucleo(ort: Ort, sessao: OrtTipos.InferenceSession, cfg: ConfigModelo): Nucleo {
  return async (mix, mag) => {
    const feeds = {
      mix: new ort.Tensor("float32", mix, [1, cfg.canais, cfg.segmento]),
      mag: new ort.Tensor("float32", mag, [1, cfg.canais * 2, cfg.bins, cfg.frames]),
    };
    const out = await sessao.run(feeds);
    const spec = out.spec.data as Float32Array;
    const wave = out.wave.data as Float32Array;
    // Copia antes de liberar os tensores de saída.
    const resultado = { spec: spec.slice(), wave: wave.slice() };
    out.spec.dispose();
    out.wave.dispose();
    return resultado;
  };
}
