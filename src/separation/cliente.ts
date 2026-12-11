import { ErroApi, type Api, type Etapa } from "../conta/api";
import { codificarMp3, ganhoSeguro } from "../audio/mp3";
import { acharAtraso, alinhar, lerPacote, resto } from "./pacote";

/** Limite do servidor por música. */
export const MAX_MINUTOS = 12;

/**
 * Separação no servidor (um método só): manda a mixagem em MP3 320 (cabe no
 * limite de tempo do envio mesmo numa música de 12 min), acompanha o trabalho
 * e monta os 4 stems. O MP3 chega no servidor com um atraso no começo: as
 * partes voltam realinhadas com a mixagem original, e o "outros" é refeito
 * aqui como o que sobra dela, pra somar exatamente a música original.
 */
export interface Separacao {
  fontes: string[];
  saidas: Float32Array[][];
  segundos: number;
}

export type EtapaCliente = "comprimindo" | "enviando" | Etapa | "baixando" | "montando";

export interface ProgressoSeparacao {
  etapa: EtapaCliente;
  fracao: number;
  /** segundos desde o começo */
  decorrido: number;
}

/** Fatia da barra que cada etapa ocupa: [começo, fim]. */
const FAIXAS: Record<EtapaCliente, [number, number]> = {
  comprimindo: [0, 0.06],
  enviando: [0.06, 0.2],
  fila: [0.2, 0.3],
  voz: [0.3, 0.62],
  banda: [0.62, 0.9],
  empacotando: [0.9, 0.93],
  baixando: [0.93, 0.98],
  montando: [0.98, 1],
};

/** Ordem em que o servidor mostra os stems na tela. */
export const FONTES = ["vocals", "drums", "bass", "other"];

/**
 * Fração da barra dentro de uma etapa. O servidor não manda porcentagem,
 * então a barra anda pelo tempo e desacelera sem nunca chegar ao fim da
 * faixa: quem fecha a etapa é o servidor.
 */
export function fracaoDaEtapa(etapa: EtapaCliente, naEtapa: number, esperado: number, parte: number | null = null): number {
  const [ini, fim] = FAIXAS[etapa];
  const p = parte ?? 1 - Math.exp(-Math.max(0, naEtapa) / Math.max(1, esperado));
  return ini + (fim - ini) * Math.max(0, Math.min(1, p));
}

export interface OpcoesCliente {
  /** decodifica um FLAC em canais na taxa pedida */
  decodificar: (dados: ArrayBuffer, taxa: number) => Promise<Float32Array[]>;
  /** intervalo entre as consultas ao servidor, em ms */
  intervalo?: number;
  agora?: () => number;
  esperar?: (ms: number) => Promise<void>;
  /** comprime a mixagem pro envio (padrão: MP3 320) */
  comprimir?: (canais: Float32Array[], taxa: number, aoProgresso: (f: number) => void, ganho: number) => Promise<Uint8Array>;
}

interface Pendente {
  aborto: AbortController;
  trabalho: string | null;
  /** o servidor já terminou (e já contou a música): cancelar não desfaz mais */
  pronto: boolean;
}

/** Falha de rede ou do servidor que vale tentar de novo (não é "não pode"). */
function passageira(e: unknown): boolean {
  return e instanceof ErroApi && (e.status === 0 || e.status === 429 || e.status >= 500);
}

const TENTATIVAS = 6;

export class ClienteSeparacao {
  private proximoId = 1;
  private readonly pendentes = new Map<number, Pendente>();

  constructor(
    private readonly api: Api,
    private readonly op: OpcoesCliente,
  ) {}

  separar(
    canais: Float32Array[],
    taxa: number,
    opts: { aoProgresso?: (p: ProgressoSeparacao) => void } = {},
  ): { id: number; resultado: Promise<Separacao> } {
    const id = this.proximoId++;
    const pendente: Pendente = { aborto: new AbortController(), trabalho: null, pronto: false };
    this.pendentes.set(id, pendente);
    const resultado = this.rodar(canais, taxa, pendente, opts.aoProgresso).finally(() => this.pendentes.delete(id));
    return { id, resultado };
  }

  /** Cancela; devolve false se já ficou pronto no servidor (aí só falta baixar). */
  cancelar(id: number): boolean {
    const p = this.pendentes.get(id);
    if (!p) return false;
    if (p.pronto) return false;
    p.aborto.abort();
    // avisa o servidor pra desligar a GPU e não contar a música
    if (p.trabalho) void this.api.cancelar(p.trabalho).catch(() => {});
    return true;
  }

  private async rodar(
    canais: Float32Array[],
    taxa: number,
    pendente: Pendente,
    aoProgresso?: (p: ProgressoSeparacao) => void,
  ): Promise<Separacao> {
    const agora = this.op.agora ?? (() => performance.now());
    const esperar = this.op.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const sinal = pendente.aborto.signal;
    const conferir = () => {
      if (sinal.aborted) throw new DOMException("cancelado", "AbortError");
    };
    const inicio = agora();
    const duracao = canais[0].length / taxa;
    let etapa: EtapaCliente = "comprimindo";
    let inicioEtapa = inicio;
    const avisar = (parte: number | null = null) => {
      // tempo esperado por etapa: chute pela duração da música, só pra barra andar
      const esperado = etapa === "fila" ? 25 : 6 + duracao * 0.1;
      aoProgresso?.({
        etapa,
        fracao: fracaoDaEtapa(etapa, (agora() - inicioEtapa) / 1000, esperado, parte),
        decorrido: (agora() - inicio) / 1000,
      });
    };
    const mudar = (nova: EtapaCliente) => {
      if (nova !== etapa) {
        etapa = nova;
        inicioEtapa = agora();
      }
      avisar();
    };

    const n = canais[0].length;
    if (duracao > MAX_MINUTOS * 60) throw new Error(`Música longa demais: o limite é ${MAX_MINUTOS} minutos.`);
    const mix = [canais[0], canais[1] ?? canais[0]];

    /** Tenta de novo quando a rede ou o servidor piscam. */
    const insistir = async <T>(pedir: () => Promise<T>): Promise<T> => {
      for (let tentativa = 1; ; tentativa++) {
        try {
          return await pedir();
        } catch (e) {
          if (!passageira(e) || tentativa >= TENTATIVAS) throw e;
          await esperar(Math.min(15000, 1000 * 2 ** tentativa));
          conferir();
        }
      }
    };

    mudar("comprimindo");
    const ganho = ganhoSeguro(mix);
    const comprimir = this.op.comprimir ?? codificarMp3;
    const audio = await comprimir(mix, taxa, (f) => avisar(f), ganho);
    conferir();
    mudar("enviando");
    const trabalho = await this.api.enviar(audio, (f) => avisar(f), sinal);
    pendente.trabalho = trabalho;
    try {
      conferir();
      mudar("fila");
      for (;;) {
        await esperar(this.op.intervalo ?? 2000);
        conferir();
        const e = await insistir(() => this.api.estado(trabalho));
        conferir();
        if (e.estado === "erro") throw new Error(e.mensagem);
        if (e.estado === "pronto") break;
        mudar(e.etapa);
      }
    } catch (e) {
      // parou de acompanhar: desliga a GPU e a música não conta
      void this.api.cancelar(trabalho).catch(() => {});
      throw e;
    }

    // daqui em diante a música já contou: cancelar não joga o resultado fora
    pendente.pronto = true;
    mudar("baixando");
    const pacote = lerPacote(await insistir(() => this.api.resultado(trabalho)));
    mudar("montando");
    const brutas = new Map<string, Float32Array[]>();
    for (const p of pacote.partes) {
      const c = await this.op.decodificar(p.dados, taxa);
      brutas.set(p.id, [c[0], c[1] ?? c[0]]);
    }
    for (const f of ["vocals", "drums", "bass"]) {
      if (!brutas.has(f)) throw new Error(`o servidor não devolveu a parte ${f}`);
    }
    // a soma das partes é a mixagem como o servidor a recebeu: mede o atraso do MP3
    const comprimento = Math.max(...[...brutas.values()].map((c) => c[0].length));
    const soma = new Float32Array(comprimento);
    for (const [c0, c1] of brutas.values()) {
      for (let i = 0; i < c0.length; i++) soma[i] += (c0[i] + c1[i]) / 2;
    }
    const meio = new Float32Array(n);
    for (let i = 0; i < n; i++) meio[i] = (mix[0][i] + mix[1][i]) / 2;
    const atraso = acharAtraso(soma, meio, ganho);

    const partes = new Map<string, Float32Array[]>();
    for (const f of ["vocals", "drums", "bass"]) {
      const [c0, c1] = brutas.get(f)!;
      partes.set(f, [alinhar(c0, atraso, n, ganho), alinhar(c1, atraso, n, ganho)]);
    }
    partes.set("other", resto(mix, [...partes.values()]));
    const saidas = FONTES.map((f) => partes.get(f)!);
    return { fontes: [...FONTES], saidas, segundos: (agora() - inicio) / 1000 };
  }
}
