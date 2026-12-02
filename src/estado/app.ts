import type { ResultadoBpm } from "../audio/analise/bpm";
import type { ResultadoTom } from "../audio/analise/tom";
import type { CanalMesa } from "../audio/mixagem";
import type { Motor, MotorModelo } from "../separation/protocolo";
import { lerPreferencias } from "./preferencias";
import { criarStore } from "./store";

export type StemId = "vocals" | "drums" | "bass" | "other";

export interface InfoStem {
  id: StemId;
  rotulo: string;
  curto: string;
  cor: string;
  /** tecla de mute rápido */
  tecla: string;
}

/** Ordem na tela: voz primeiro, que é o que o DJ mais procura. */
export const STEMS: InfoStem[] = [
  { id: "vocals", rotulo: "VOZ", curto: "VOZ", cor: "var(--voz)", tecla: "1" },
  { id: "drums", rotulo: "BATERIA", curto: "BAT", cor: "var(--bateria)", tecla: "2" },
  { id: "bass", rotulo: "BAIXO", curto: "BXO", cor: "var(--baixo)", tecla: "3" },
  { id: "other", rotulo: "OUTROS", curto: "OUT", cor: "var(--outros)", tecla: "4" },
];

export type Fase = "vazio" | "lendo" | "pronto" | "separando" | "separado";

export interface Arquivo {
  nome: string;
  duracao: number;
  taxaOriginal: number;
  canaisOriginal: number;
}

export interface Stems {
  fontes: string[];
  saidas: Float32Array[][];
  motor: Motor;
  segundos: number;
  /** quando só um trecho foi separado: início e fim em segundos */
  trecho: { ini: number; fim: number } | null;
}

export interface EstadoModelo {
  situacao: "parado" | "baixando" | "abrindo" | "pronto" | "erro";
  baixados: number;
  total: number;
  doCache: boolean;
  threads: number;
}

export interface EstadoApp {
  fase: Fase;
  arquivo: Arquivo | null;
  audio: { canais: Float32Array[]; taxa: number } | null;
  stems: Stems | null;
  motor: Motor;
  /** um modelo por motor que baixa rede (o RÁPIDO não baixa nada) */
  modelos: Record<MotorModelo, EstadoModelo>;
  /** separar só o trecho do loop em vez da música toda */
  soTrecho: boolean;
  progresso: { fracao: number; restante: number | null; rotulo: string } | null;
  bpm: ResultadoBpm | null;
  tom: ResultadoTom | null;
  mesa: Record<string, CanalMesa>;
  tocando: boolean;
  loop: { ini: number; fim: number } | null;
  /** linha de status do visor */
  mensagem: string;
  erro: string | null;
}

function modeloParado(): EstadoModelo {
  return { situacao: "parado", baixados: 0, total: 0, doCache: false, threads: 0 };
}

/** O estado do modelo do motor escolhido (null no RÁPIDO). */
export function modeloDoMotor(s: Pick<EstadoApp, "motor" | "modelos">): EstadoModelo | null {
  return s.motor === "rapido" ? null : s.modelos[s.motor];
}

export function mesaInicial(): Record<string, CanalMesa> {
  return Object.fromEntries(STEMS.map((s) => [s.id, { volume: 0.8, mudo: false, solo: false }]));
}

export const estado = criarStore<EstadoApp>({
  fase: "vazio",
  arquivo: null,
  audio: null,
  stems: null,
  motor: lerPreferencias().motor,
  modelos: { ia: modeloParado(), leve: modeloParado() },
  soTrecho: false,
  progresso: null,
  bpm: null,
  tom: null,
  mesa: mesaInicial(),
  tocando: false,
  loop: null,
  mensagem: "INSIRA UMA MÚSICA",
  erro: null,
});
