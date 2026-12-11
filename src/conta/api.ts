/**
 * Conversa com o servidor do djset (Modal): conta, cota, separação e a
 * parte do admin. Todo pedido leva o token do login.
 */
export const API_PADRAO = "https://fabio-araujo-silva--djset-api.us-east.modal.run";

export interface Conta {
  email: string;
  nome: string;
  foto: string;
  admin: boolean;
  plano: "gratis" | "premium";
  /** músicas separadas neste mês */
  usadas: number;
  /** quantas pode por mês; null = sem limite */
  limite: number | null;
  mes: string;
  /** por que não pode separar agora (null = pode) */
  bloqueio: "cota" | "teto" | "tentativas" | null;
  /** separação que ainda roda no servidor */
  andamento: string | null;
}

export interface Pessoa extends Conta {
  /** separações desde sempre */
  total: number;
  /** premium liberado pra um e-mail que ainda não entrou */
  nunca_entrou?: boolean;
}

export interface Pessoas {
  mes: string;
  gratis_no_mes: number;
  teto_gratis: number;
  pessoas: Pessoa[];
}

export type Etapa = "fila" | "voz" | "banda" | "empacotando";

export type EstadoTrabalho =
  | { estado: "rodando"; etapa: Etapa }
  | { estado: "pronto" }
  | { estado: "erro"; mensagem: string };

export class ErroApi extends Error {
  constructor(
    readonly status: number,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = "ErroApi";
  }
  /** 401: o login venceu ou não vale */
  get semLogin() {
    return this.status === 401;
  }
  /** 402: acabou a cota grátis do mês */
  get semCota() {
    return this.status === 402;
  }
}

/** Quantas músicas ainda dá pra separar no mês; null = sem limite. */
export function sobram(c: Pick<Conta, "limite" | "usadas">): number | null {
  return c.limite === null ? null : Math.max(0, c.limite - c.usadas);
}

async function erroDe(r: Response): Promise<ErroApi> {
  let msg = `o servidor respondeu ${r.status}`;
  try {
    const j = (await r.json()) as { detail?: unknown };
    if (typeof j.detail === "string") msg = j.detail;
  } catch {
    /* corpo sem JSON: fica a mensagem genérica */
  }
  return new ErroApi(r.status, msg);
}

export interface Api {
  eu(): Promise<Conta>;
  /** Manda a música (MP3) e devolve o id do trabalho. `aoEnviar` recebe de 0 a 1. */
  enviar(audio: Uint8Array, aoEnviar?: (fracao: number) => void, sinal?: AbortSignal): Promise<string>;
  estado(id: string): Promise<EstadoTrabalho>;
  resultado(id: string, sinal?: AbortSignal): Promise<ArrayBuffer>;
  cancelar(id: string): Promise<void>;
  pessoas(): Promise<Pessoas>;
  premium(email: string, ativo: boolean): Promise<void>;
}

export function criarApi(token: () => string | null, base: string = API_PADRAO): Api {
  const cabecalhos = (extra: Record<string, string> = {}) => {
    const t = token();
    if (!t) throw new ErroApi(401, "Entre com o Google pra continuar.");
    return { authorization: `Bearer ${t}`, ...extra };
  };

  async function pedir<T>(caminho: string, init: RequestInit = {}): Promise<T> {
    let r: Response;
    try {
      r = await fetch(base + caminho, { ...init, headers: cabecalhos(init.body ? { "content-type": "application/json" } : {}) });
    } catch (e) {
      if (e instanceof ErroApi || (e instanceof DOMException && e.name === "AbortError")) throw e;
      throw new ErroApi(0, "Sem conexão com o servidor do djset.");
    }
    if (!r.ok) throw await erroDe(r);
    return (await r.json()) as T;
  }

  return {
    eu: () => pedir<Conta>("/eu"),

    enviar(audio, aoEnviar, sinal) {
      // XMLHttpRequest: o fetch não avisa o quanto já subiu
      return new Promise<string>((resolver, rejeitar) => {
        let cab: Record<string, string>;
        try {
          cab = cabecalhos({ "content-type": "audio/mpeg" });
        } catch (e) {
          rejeitar(e);
          return;
        }
        const x = new XMLHttpRequest();
        x.open("POST", `${base}/separar`);
        for (const [k, v] of Object.entries(cab)) x.setRequestHeader(k, v);
        x.responseType = "json";
        x.upload.onprogress = (ev) => ev.lengthComputable && aoEnviar?.(ev.loaded / ev.total);
        x.onerror = () => rejeitar(new ErroApi(0, "Sem conexão com o servidor do djset."));
        x.onabort = () => rejeitar(new DOMException("cancelado", "AbortError"));
        x.onload = () => {
          const j = x.response as { id?: string; detail?: unknown } | null;
          if (x.status >= 200 && x.status < 300 && j?.id) resolver(j.id);
          else rejeitar(new ErroApi(x.status, typeof j?.detail === "string" ? j.detail : `o servidor respondeu ${x.status}`));
        };
        sinal?.addEventListener("abort", () => x.abort());
        x.send(new Blob([audio as Uint8Array<ArrayBuffer>], { type: "audio/mpeg" }));
      });
    },

    estado: (id) => pedir<EstadoTrabalho>(`/trabalhos/${encodeURIComponent(id)}`),

    async resultado(id, sinal) {
      const r = await fetch(`${base}/trabalhos/${encodeURIComponent(id)}/resultado`, { headers: cabecalhos(), signal: sinal });
      if (!r.ok) throw await erroDe(r);
      return r.arrayBuffer();
    },

    async cancelar(id) {
      await pedir(`/trabalhos/${encodeURIComponent(id)}/cancelar`, { method: "POST" });
    },

    pessoas: () => pedir<Pessoas>("/admin/contas"),

    async premium(email, ativo) {
      await pedir("/admin/premium", { method: "POST", body: JSON.stringify({ email, ativo }) });
    },
  };
}
