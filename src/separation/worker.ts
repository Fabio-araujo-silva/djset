/// <reference lib="webworker" />
import type * as OrtTipos from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { FONTES_CLASSICO, separarClassico } from "./classico/separar";
import { baixarModelo } from "./carregador";
import { separarDemucs } from "./demucs/separar";
import { abrirSessao, criarNucleo, type Manifesto, type ManifestoBase } from "./demucs/sessao";
import type { MotorModelo, PedidoWorker, RespostaWorker } from "./protocolo";
import { separarSpleeter } from "./spleeter/separar";
import { criarNucleoSpleeter, type ManifestoSpleeter } from "./spleeter/sessao";

/**
 * Worker de separação: baixa e abre cada modelo uma vez (o Demucs do motor
 * IA e o Spleeter do motor LEVE, só quando forem usados) e atende pedidos
 * de separação sem travar a interface. O próprio onnxruntime abre mais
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

interface Carregado {
  sessao: OrtTipos.InferenceSession | null;
  manifesto: ManifestoBase | null;
  preparando: Promise<void> | null;
}
const modelos: Record<MotorModelo, Carregado> = {
  ia: { sessao: null, manifesto: null, preparando: null },
  leve: { sessao: null, manifesto: null, preparando: null },
};
const tarefas = new Map<number, AbortController>();

function enviar(msg: RespostaWorker, transferir: Transferable[] = []) {
  self.postMessage(msg, transferir);
}

function mensagemDeErro(e: unknown): string {
  if (e instanceof Error) return e.message;
  // o onnxruntime às vezes lança só um número (ponteiro de erro do wasm)
  return typeof e === "number" ? `erro interno do onnxruntime (${e}); pode ser falta de memória` : String(e);
}

async function preparar(motor: MotorModelo, base: string, threads: number) {
  ort ??= await import("onnxruntime-web/wasm");
  ort.env.wasm.wasmPaths = { wasm: wasmUrl };
  ort.env.wasm.numThreads = self.crossOriginIsolated ? threads : 1;
  const m = await baixarModelo(base, (p) => enviar({ tipo: "download", motor, ...p }));
  const alvo = modelos[motor];
  alvo.sessao = await abrirSessao(ort, m.manifesto, m.grafo, m.pesos16);
  alvo.manifesto = m.manifesto;
  enviar({
    tipo: "pronto",
    motor,
    threads: ort.env.wasm.numThreads ?? 1,
    backend: "wasm",
    fontes: m.manifesto.fontes,
  });
}

/** Espera o modelo do motor ficar pronto (o "preparar" já foi pedido antes). */
async function modeloDe(motor: MotorModelo, taxa: number) {
  const alvo = modelos[motor];
  if (alvo.preparando) await alvo.preparando;
  if (!alvo.sessao || !alvo.manifesto) throw new Error("o modelo não foi carregado");
  if (taxa !== alvo.manifesto.taxa) throw new Error(`o modelo espera ${alvo.manifesto.taxa} Hz`);
  return { sessao: alvo.sessao, manifesto: alvo.manifesto };
}

async function separar(pedido: Extract<PedidoWorker, { tipo: "separar" }>) {
  const ctrl = new AbortController();
  tarefas.set(pedido.id, ctrl);
  const t0 = performance.now();
  const aoProgresso = (p: { feitos: number; total: number }) => enviar({ tipo: "progresso", id: pedido.id, ...p });
  try {
    let fontes: string[];
    let saidas: Float32Array[][];
    if (pedido.motor === "rapido") {
      fontes = [...FONTES_CLASSICO];
      saidas = separarClassico(pedido.canais, pedido.taxa, {
        aoProgresso: (f) => aoProgresso({ feitos: Math.round(f * 100), total: 100 }),
      });
    } else if (pedido.motor === "leve") {
      const { sessao, manifesto } = await modeloDe("leve", pedido.taxa);
      const cfg = manifesto as ManifestoSpleeter;
      fontes = cfg.fontes;
      saidas = await separarSpleeter(pedido.canais, cfg, criarNucleoSpleeter(ort, sessao, cfg), {
        sinal: ctrl.signal,
        aoProgresso,
      });
    } else {
      const { sessao, manifesto } = await modeloDe("ia", pedido.taxa);
      const cfg = manifesto as Manifesto;
      fontes = cfg.fontes;
      saidas = await separarDemucs(pedido.canais, cfg, criarNucleo(ort, sessao, cfg), {
        overlap: pedido.overlap,
        sinal: ctrl.signal,
        aoProgresso,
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
    case "preparar": {
      const alvo = modelos[msg.motor];
      alvo.preparando ??= preparar(msg.motor, msg.base, msg.threads).catch((e) => {
        alvo.preparando = null;
        enviar({ tipo: "erro", motor: msg.motor, mensagem: mensagemDeErro(e) });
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
