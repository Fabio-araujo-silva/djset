/** Mensagens entre a página e o worker de separação. */

export type Motor = "ia" | "rapido";

export type PedidoWorker =
  | { tipo: "preparar"; base: string; threads: number }
  | {
      tipo: "separar";
      id: number;
      motor: Motor;
      canais: Float32Array[];
      taxa: number;
      overlap: number;
    }
  | { tipo: "cancelar"; id: number };

export type RespostaWorker =
  | { tipo: "download"; baixados: number; total: number; doCache: boolean }
  | { tipo: "pronto"; threads: number; backend: string; fontes: string[] }
  | { tipo: "progresso"; id: number; feitos: number; total: number }
  | { tipo: "resultado"; id: number; fontes: string[]; saidas: Float32Array[][]; segundos: number }
  | { tipo: "cancelado"; id: number }
  | { tipo: "erro"; id?: number; mensagem: string };
