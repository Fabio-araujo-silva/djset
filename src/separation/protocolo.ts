/** Mensagens entre a página e o worker de separação. */

/** ia = Demucs (melhor), leve = Spleeter (~9x mais rápido), rapido = DSP clássico. */
export type Motor = "ia" | "leve" | "rapido";
/** Os motores que precisam baixar um modelo. */
export type MotorModelo = Exclude<Motor, "rapido">;

export type PedidoWorker =
  | { tipo: "preparar"; motor: MotorModelo; base: string; threads: number }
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
  | { tipo: "download"; motor: MotorModelo; baixados: number; total: number; doCache: boolean }
  | { tipo: "pronto"; motor: MotorModelo; threads: number; backend: string; fontes: string[] }
  | { tipo: "progresso"; id: number; feitos: number; total: number }
  | { tipo: "resultado"; id: number; fontes: string[]; saidas: Float32Array[][]; segundos: number }
  | { tipo: "cancelado"; id: number }
  | { tipo: "erro"; id?: number; motor?: MotorModelo; mensagem: string };
