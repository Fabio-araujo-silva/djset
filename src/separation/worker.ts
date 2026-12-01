/// <reference lib="webworker" />
import type * as OrtTipos from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { FONTES_CLASSICO, separarClassico } from "./classico/separar";
import { baixarModelo } from "./carregador";
import { separarDemucs } from "./demucs/separar";
import { abrirSessao, criarNucleo, type Manifesto } from "./demucs/sessao";
import type { PedidoWorker, RespostaWorker } from "./protocolo";

/**
 * Worker de separação: baixa e abre o modelo uma vez, e atende pedidos de
 * separação (IA ou rápido) sem travar a interface. O próprio onnxruntime
 * abre mais threads (pthreads do wasm) quando a página é cross-origin
 * isolated.
 */
declare const self: DedicatedWorkerGlobalScope;

/**
 * O onnxruntime é importado dinamicamente de propósito: assim o vite o põe
 * num chunk só dele. As threads do wasm nascem abrindo `import.meta.url`
 * como worker; se o runtime estivesse embutido neste arquivo, cada thread
 * subiria rodando o worker de separação e tudo travaria (só no build).
 */
let ort: typeof OrtTipos;
let sessao: OrtTipos.InferenceSession | null = null;
let manifesto: Manifesto | null = null;
let preparando: Promise<void> | null = null;
const tarefas = new Map<number, AbortController>();

function enviar(msg: RespostaWorker, transferir: Transferable[] = []) {
  self.postMessage(msg, transferir);
}

function mensagemDeErro(e: unknown): string {
  if (e instanceof Error) return e.message;
  // o onnxruntime às vezes lança só um número (ponteiro de erro do wasm)
  return typeof e === "number" ? `erro interno do onnxruntime (${e}); pode ser falta de memória` : String(e);
}

async function preparar(base: string, threads: number) {
  ort ??= await import("onnxruntime-web/wasm");
  ort.env.wasm.wasmPaths = { wasm: wasmUrl };
  ort.env.wasm.numThreads = self.crossOriginIsolated ? threads : 1;
  const modelo = await baixarModelo(base, (p) => enviar({ tipo: "download", ...p }));
  manifesto = modelo.manifesto;
  sessao = await abrirSessao(ort, modelo.manifesto, modelo.grafo, modelo.pesos16);
  enviar({
    tipo: "pronto",
    threads: ort.env.wasm.numThreads ?? 1,
    backend: "wasm",
    fontes: manifesto.fontes,
  });
}

async function separar(pedido: Extract<PedidoWorker, { tipo: "separar" }>) {
  const ctrl = new AbortController();
  tarefas.set(pedido.id, ctrl);
  const t0 = performance.now();
  try {
    let fontes: string[];
    let saidas: Float32Array[][];
    if (pedido.motor === "rapido") {
      fontes = [...FONTES_CLASSICO];
      saidas = separarClassico(pedido.canais, pedido.taxa, {
        aoProgresso: (f) => enviar({ tipo: "progresso", id: pedido.id, feitos: Math.round(f * 100), total: 100 }),
      });
    } else {
      if (preparando) await preparando;
      if (!sessao || !manifesto) throw new Error("o modelo não foi carregado");
      if (pedido.taxa !== manifesto.taxa) throw new Error(`o modelo espera ${manifesto.taxa} Hz`);
      fontes = manifesto.fontes;
      saidas = await separarDemucs(pedido.canais, manifesto, criarNucleo(ort, sessao, manifesto), {
        overlap: pedido.overlap,
        sinal: ctrl.signal,
        aoProgresso: (p) => enviar({ tipo: "progresso", id: pedido.id, ...p }),
      });
    }
    const buffers = saidas.flatMap((f) => f.map((c) => c.buffer));
    enviar(
      { tipo: "resultado", id: pedido.id, fontes, saidas, segundos: (performance.now() - t0) / 1000 },
      buffers,
    );
  } catch (e) {
    if (ctrl.signal.aborted) enviar({ tipo: "cancelado", id: pedido.id });
    else enviar({ tipo: "erro", id: pedido.id, mensagem: mensagemDeErro(e) });
  } finally {
    tarefas.delete(pedido.id);
  }
}

self.onmessage = (ev: MessageEvent<PedidoWorker>) => {
  const msg = ev.data;
  switch (msg.tipo) {
    case "preparar":
      preparando ??= preparar(msg.base, msg.threads).catch((e) => {
        preparando = null;
        enviar({ tipo: "erro", mensagem: mensagemDeErro(e) });
      });
      break;
    case "separar":
      void separar(msg);
      break;
    case "cancelar":
      tarefas.get(msg.id)?.abort();
      break;
  }
};
