/// <reference lib="webworker" />
import type * as OrtTipos from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { baixarModelo } from "./carregador";
import { separarDemucs } from "./demucs/separar";
import { abrirSessao, criarNucleo, type Manifesto } from "./demucs/sessao";
import type { PedidoWorker, RespostaWorker } from "./protocolo";

/**
 * Worker de separação: baixa e abre o Demucs uma vez e atende pedidos de
 * separação sem travar a interface. O próprio onnxruntime abre mais
 * threads (pthreads do wasm) quando a página é cross-origin isolated.
 */
declare const self: DedicatedWorkerGlobalScope;

/**
 * O onnxruntime é importado dinamicamente de propósito: assim o vite o põe
 * num chunk só dele. As threads do wasm nascem abrindo `import.meta.url`
 * como worker; se o runtime estivesse embutido neste arquivo, cada thread
 * subiria rodando o worker de separação e tudo travaria (só no build).
 */
let ort: typeof OrtTipos;

const modelo: {
  sessao: OrtTipos.InferenceSession | null;
  manifesto: Manifesto | null;
  preparando: Promise<void> | null;
} = { sessao: null, manifesto: null, preparando: null };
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
  const m = await baixarModelo<Manifesto>(base, (p) => enviar({ tipo: "download", ...p }));
  modelo.sessao = await abrirSessao(ort, m.manifesto, m.grafo, m.pesos16);
  modelo.manifesto = m.manifesto;
  enviar({
    tipo: "pronto",
    threads: ort.env.wasm.numThreads ?? 1,
    backend: "wasm",
    fontes: m.manifesto.fontes,
  });
}

/** Espera o modelo ficar pronto (o "preparar" já foi pedido antes). */
async function modeloPronto(taxa: number) {
  if (modelo.preparando) await modelo.preparando;
  if (!modelo.sessao || !modelo.manifesto) throw new Error("o modelo não foi carregado");
  if (taxa !== modelo.manifesto.taxa) throw new Error(`o modelo espera ${modelo.manifesto.taxa} Hz`);
  return { sessao: modelo.sessao, manifesto: modelo.manifesto };
}

async function separar(pedido: Extract<PedidoWorker, { tipo: "separar" }>) {
  const ctrl = new AbortController();
  tarefas.set(pedido.id, ctrl);
  const t0 = performance.now();
  const aoProgresso = (p: { feitos: number; total: number }) => enviar({ tipo: "progresso", id: pedido.id, ...p });
  try {
    const { sessao, manifesto } = await modeloPronto(pedido.taxa);
    const fontes = manifesto.fontes;
    const saidas = await separarDemucs(pedido.canais, manifesto, criarNucleo(ort, sessao, manifesto), {
      overlap: pedido.overlap,
      sinal: ctrl.signal,
      aoProgresso,
    });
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
    case "preparar": {
      modelo.preparando ??= preparar(msg.base, msg.threads).catch((e) => {
        modelo.preparando = null;
        enviar({ tipo: "erro", modelo: true, mensagem: mensagemDeErro(e) });
      });
      break;
    }
    case "separar":
      void separar(msg);
      break;
    case "cancelar":
      tarefas.get(msg.id)?.abort();
      break;
  }
};
