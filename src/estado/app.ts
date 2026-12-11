import type { ResultadoBpm } from "../audio/analise/bpm";
import type { ResultadoTom } from "../audio/analise/tom";
import type { CanalMesa } from "../audio/mixagem";
import type { Conta } from "../conta/api";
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
  { id: "vocals", rotulo: "Voz", curto: "VOZ", cor: "var(--voz)", tecla: "1" },
  { id: "drums", rotulo: "Bateria", curto: "BAT", cor: "var(--bateria)", tecla: "2" },
  { id: "bass", rotulo: "Baixo", curto: "BXO", cor: "var(--baixo)", tecla: "3" },
  { id: "other", rotulo: "Outros", curto: "OUT", cor: "var(--outros)", tecla: "4" },
];

export type Fase = "vazio" | "lendo" | "pronto" | "separando" | "separado";

/** Biblioteca (lista de músicas) ou a música aberta. */
export type Tela = "biblioteca" | "faixa";

export interface Arquivo {
  nome: string;
  duracao: number;
  taxaOriginal: number;
  canaisOriginal: number;
  /**
   * Reaberta da biblioteca: a "mixagem" é a soma dos stems salvos. Se só um
   * trecho tinha sido separado, fora dele é silêncio e não há o que separar.
   */
  daBiblioteca: boolean;
}

export interface Stems {
  fontes: string[];
  saidas: Float32Array[][];
  segundos: number;
  /** quando só um trecho foi separado: início e fim em segundos */
  trecho: { ini: number; fim: number } | null;
}

/** Login e cota: a separação roda no servidor e só pra quem entrou. */
export interface EstadoConta {
  /** fora = sem login; erro = não deu pra falar com o servidor */
  situacao: "fora" | "carregando" | "dentro" | "erro";
  dados: Conta | null;
}

export interface EstadoApp {
  tela: Tela;
  fase: Fase;
  arquivo: Arquivo | null;
  audio: { canais: Float32Array[]; taxa: number } | null;
  stems: Stems | null;
  conta: EstadoConta;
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

export function mesaInicial(): Record<string, CanalMesa> {
  return Object.fromEntries(STEMS.map((s) => [s.id, { volume: 0.8, mudo: false, solo: false }]));
}

export const estado = criarStore<EstadoApp>({
  tela: "biblioteca",
  fase: "vazio",
  arquivo: null,
  audio: null,
  stems: null,
  conta: { situacao: "fora", dados: null },
  soTrecho: false,
  progresso: null,
  bpm: null,
  tom: null,
  mesa: mesaInicial(),
  tocando: false,
  loop: null,
  mensagem: "",
  erro: null,
});
