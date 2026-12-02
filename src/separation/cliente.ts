import { EstimadorEta, type LeituraEta } from "./eta";
import type { Motor, MotorModelo, PedidoWorker, RespostaWorker } from "./protocolo";

/**
 * Lado da página: conversa com o worker por promessas e callbacks.
 * O tempo restante vem do EstimadorEta, e a cada segundo a página recebe
 * um progresso novo mesmo sem segmento terminado, pra barra não parar.
 */
export interface Separacao {
  fontes: string[];
  saidas: Float32Array[][];
  segundos: number;
}

export interface EventosCliente {
  aoBaixar?: (motor: MotorModelo, baixados: number, total: number, doCache: boolean) => void;
  aoPronto?: (info: { motor: MotorModelo; threads: number; backend: string; fontes: string[] }) => void;
  /** motor definido = o modelo daquele motor não carregou */
  aoErroGeral?: (mensagem: string, motor?: MotorModelo) => void;
}

export type ProgressoSeparacao = LeituraEta;

interface Pendente {
  resolver: (s: Separacao) => void;
  rejeitar: (e: Error) => void;
  aoProgresso?: (p: ProgressoSeparacao) => void;
  eta: EstimadorEta;
  /** relógio de 1 s que reemite o progresso interpolado */
  tique?: ReturnType<typeof setInterval>;
}

export class ClienteSeparacao {
  private readonly worker: Worker;
  private proximoId = 1;
  private readonly pendentes = new Map<number, Pendente>();
  private readonly preparados = new Set<MotorModelo>();

  constructor(private readonly eventos: EventosCliente = {}) {
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "djset-separacao" });
    this.worker.onmessage = (ev: MessageEvent<RespostaWorker>) => this.receber(ev.data);
    this.worker.onerror = (ev) => this.eventos.aoErroGeral?.(ev.message || "o worker de separação caiu");
  }

  /** Baixa (ou pega do cache) e abre o modelo do motor. Pode chamar mais de uma vez. */
  preparar(motor: MotorModelo, base: string, threads = sugerirThreads()) {
    if (this.preparados.has(motor)) return;
    this.preparados.add(motor);
    this.postar({ tipo: "preparar", motor, base, threads });
  }

  separar(
    canais: Float32Array[],
    taxa: number,
    motor: Motor,
    opts: { overlap?: number; aoProgresso?: (p: ProgressoSeparacao) => void } = {},
  ): { id: number; resultado: Promise<Separacao> } {
    const id = this.proximoId++;
    const resultado = new Promise<Separacao>((resolver, rejeitar) => {
      this.pendentes.set(id, { resolver, rejeitar, aoProgresso: opts.aoProgresso, eta: new EstimadorEta() });
    });
    // Cópias: o original continua tocando na página enquanto o worker trabalha.
    const copias = canais.map((c) => c.slice());
    this.postar(
      { tipo: "separar", id, motor, canais: copias, taxa, overlap: opts.overlap ?? 0.25 },
      copias.map((c) => c.buffer),
    );
    return { id, resultado };
  }

  cancelar(id: number) {
    this.postar({ tipo: "cancelar", id });
  }

  encerrar() {
    this.worker.terminate();
    for (const p of this.pendentes.values()) {
      clearInterval(p.tique);
      p.rejeitar(new Error("encerrado"));
    }
    this.pendentes.clear();
  }

  private postar(msg: PedidoWorker, transferir: Transferable[] = []) {
    this.worker.postMessage(msg, transferir);
  }

  private tirar(id: number): Pendente | undefined {
    const p = this.pendentes.get(id);
    this.pendentes.delete(id);
    if (p) clearInterval(p.tique);
    return p;
  }

  private receber(msg: RespostaWorker) {
    switch (msg.tipo) {
      case "download":
        this.eventos.aoBaixar?.(msg.motor, msg.baixados, msg.total, msg.doCache);
        break;
      case "pronto":
        this.eventos.aoPronto?.(msg);
        break;
      case "progresso": {
        const p = this.pendentes.get(msg.id);
        if (!p) break;
        p.eta.marcar(msg.feitos, msg.total, performance.now());
        p.tique ??= setInterval(() => p.aoProgresso?.(p.eta.ler(performance.now())), 1000);
        p.aoProgresso?.(p.eta.ler(performance.now()));
        break;
      }
      case "resultado": {
        const p = this.tirar(msg.id);
        p?.resolver({ fontes: msg.fontes, saidas: msg.saidas, segundos: msg.segundos });
        break;
      }
      case "cancelado": {
        const p = this.tirar(msg.id);
        p?.rejeitar(new DOMException("cancelado", "AbortError"));
        break;
      }
      case "erro":
        if (msg.id !== undefined) {
          const p = this.tirar(msg.id);
          p?.rejeitar(new Error(msg.mensagem));
        } else {
          if (msg.motor) this.preparados.delete(msg.motor);
          this.eventos.aoErroGeral?.(msg.mensagem, msg.motor);
        }
        break;
    }
  }
}

/** Threads pro onnxruntime: os núcleos lógicos, até 8 (mais que isso não ajuda). */
export function sugerirThreads(): number {
  const n = navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(8, n));
}
