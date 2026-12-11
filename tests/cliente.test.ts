import { describe, expect, it, vi } from "vitest";
import type { Api, EstadoTrabalho } from "../src/conta/api";
import { ErroApi, sobram } from "../src/conta/api";
import { ClienteSeparacao, FONTES, fracaoDaEtapa, MAX_MINUTOS, type ProgressoSeparacao } from "../src/separation/cliente";
import { ATRASO_MP3 } from "../src/separation/pacote";

const TAXA = 44100;

/** Pacote do servidor em que cada "flac" é só o nome da parte em bytes. */
function pacote(ids: string[]): ArrayBuffer {
  const enc = new TextEncoder();
  const cab = enc.encode(JSON.stringify({ taxa: TAXA, amostras: 0, segundos: 3, partes: ids.map((id) => ({ id, bytes: id.length })) }));
  const corpo = enc.encode(ids.join(""));
  const buf = new Uint8Array(4 + cab.length + corpo.length);
  new DataView(buf.buffer).setUint32(0, cab.length, true);
  buf.set(cab, 4);
  buf.set(corpo, 4 + cab.length);
  return buf.buffer;
}

/** Quanto da mixagem cada parte leva. */
const FRACAO: Record<string, number> = { vocals: 0.5, drums: 0.25, bass: 0.125, other: 0.125 };

/** Mixagem com cara de música (ruído determinístico), estéreo. */
function musica(n: number): Float32Array[] {
  let s = 7;
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    a[i] = (s / 2 ** 32 - 0.5) * 0.8;
    b[i] = a[i] * 0.5;
  }
  return [a, b];
}

/**
 * Monta um cliente com servidor falso. Como o de verdade, ele devolve as
 * partes atrasadas (o MP3 põe silêncio no começo) e no volume do envio.
 */
function montar(estados: EstadoTrabalho[], mudar: Partial<Api> = {}, n = 2000, atraso = ATRASO_MP3, ganho = 1) {
  const mix = musica(n);
  const enviados: Uint8Array[] = [];
  const ganhos: number[] = [];
  const api: Api = {
    eu: vi.fn(),
    enviar: vi.fn(async (audio: Uint8Array, aoEnviar?: (f: number) => void) => {
      enviados.push(audio);
      aoEnviar?.(0.5);
      return "fc-1";
    }),
    estado: vi.fn(async () => estados.shift() ?? { estado: "pronto" as const }),
    resultado: vi.fn(async () => pacote(["vocals", "drums", "bass", "other"])),
    cancelar: vi.fn(async () => {}),
    pessoas: vi.fn(),
    premium: vi.fn(),
    ...mudar,
  };
  let relogio = 0;
  const cliente = new ClienteSeparacao(api, {
    comprimir: async (canais, taxa, aoProgresso, g) => {
      ganhos.push(g);
      aoProgresso(1);
      return Uint8Array.of(canais.length, taxa % 256);
    },
    decodificar: async (dados) => {
      const k = FRACAO[new TextDecoder().decode(dados)] * ganho;
      // atrasada e com um pedaço a mais no fim, como sai do MP3
      return mix.map((c) => {
        const saida = new Float32Array(atraso + c.length + 700);
        for (let i = 0; i < c.length; i++) saida[atraso + i] = c[i] * k;
        return saida;
      });
    },
    agora: () => (relogio += 500),
    esperar: async () => {},
  });
  return { api, cliente, mix, enviados, ganhos };
}

const parte = (r: { saidas: Float32Array[][] }, f: string) => r.saidas[FONTES.indexOf(f)];

describe("separação no servidor", () => {
  it("comprime, acompanha as etapas e monta os 4 stems alinhados", async () => {
    const { api, cliente, mix, enviados } = montar([
      { estado: "rodando", etapa: "fila" },
      { estado: "rodando", etapa: "voz" },
      { estado: "rodando", etapa: "banda" },
      { estado: "pronto" },
    ]);
    const progresso: ProgressoSeparacao[] = [];
    const r = await cliente.separar(mix, TAXA, { aoProgresso: (p) => progresso.push(p) }).resultado;

    expect([...enviados[0]]).toEqual([2, TAXA % 256]); // sempre estéreo
    expect(api.estado).toHaveBeenCalledTimes(4);
    expect(api.resultado).toHaveBeenCalledWith("fc-1");

    expect(r.fontes).toEqual(FONTES);
    expect(r.saidas.map((s) => s.map((c) => c.length))).toEqual(FONTES.map(() => [mix[0].length, mix[0].length]));
    expect(parte(r, "vocals")[0][10]).toBeCloseTo(mix[0][10] * 0.5, 6);
    // outros = o que sobra, e a soma volta a ser a mixagem exata
    for (const i of [0, 999, mix[0].length - 1]) {
      const soma = FONTES.reduce((t, f) => t + parte(r, f)[1][i], 0);
      expect(soma).toBeCloseTo(mix[1][i], 6);
    }

    const etapas = [...new Set(progresso.map((p) => p.etapa))];
    expect(etapas).toEqual(["comprimindo", "enviando", "fila", "voz", "banda", "baixando", "montando"]);
    for (let i = 1; i < progresso.length; i++) expect(progresso[i].fracao).toBeGreaterThanOrEqual(progresso[i - 1].fracao);
    expect(progresso.at(-1)?.fracao).toBeLessThanOrEqual(1);
  });

  it("mede o atraso do MP3 e desfaz o ganho do envio", async () => {
    const { cliente, mix, ganhos } = montar([], {}, 40000, 1234, 0.7);
    const r = await cliente.separar(mix, TAXA, {}).resultado;
    expect(ganhos).toEqual([1]); // música sem estourar: vai no volume original
    for (const i of [0, 5000, 39999]) {
      expect(parte(r, "vocals")[0][i]).toBeCloseTo(mix[0][i] * 0.5 * 0.7, 5);
      expect(parte(r, "drums")[1][i]).toBeCloseTo(mix[1][i] * 0.25 * 0.7, 5);
    }
  });

  it("música alta vai com ganho menor e volta no volume certo", async () => {
    const { cliente, mix, ganhos } = montar([], {}, 40000);
    mix[0][100] = 1.6; // pico acima de 0 dBFS
    const r = await cliente.separar(mix, TAXA, {}).resultado;
    expect(ganhos[0]).toBeCloseTo(0.989 / 1.6, 6);
    // o servidor falso não sabe do ganho: aqui é só a conta de desfazer
    expect(parte(r, "vocals")[0][5000]).toBeCloseTo((mix[0][5000] * 0.5) / ganhos[0], 4);
  });

  it("falha do servidor vira erro com a mensagem dele", async () => {
    const { cliente, mix } = montar([{ estado: "erro", mensagem: "a GPU caiu" }]);
    await expect(cliente.separar(mix, TAXA).resultado).rejects.toThrow("a GPU caiu");
  });

  it("rede piscando: tenta de novo em vez de perder a música", async () => {
    let falhas = 0;
    const { cliente, mix, api } = montar([], {
      estado: vi.fn(async () => {
        if (falhas++ < 3) throw new ErroApi(0, "Sem conexão com o servidor do djset.");
        return { estado: "pronto" as const };
      }),
      resultado: vi.fn()
        .mockRejectedValueOnce(new ErroApi(503, "fora"))
        .mockResolvedValue(pacote(["vocals", "drums", "bass", "other"])),
    });
    const r = await cliente.separar(mix, TAXA).resultado;
    expect(r.fontes).toEqual(FONTES);
    expect(api.cancelar).not.toHaveBeenCalled();
  });

  it("rede fora de vez: desiste e avisa o servidor pra não contar", async () => {
    const { cliente, mix, api } = montar([], {
      estado: vi.fn(async () => {
        throw new ErroApi(0, "Sem conexão com o servidor do djset.");
      }),
    });
    await expect(cliente.separar(mix, TAXA).resultado).rejects.toThrow(/conexão/);
    expect(api.estado).toHaveBeenCalledTimes(6);
    expect(api.cancelar).toHaveBeenCalledWith("fc-1");
  });

  it("sem cota: o erro do envio sobe como está", async () => {
    const { cliente, mix, api } = montar([], {
      enviar: vi.fn(async () => {
        throw new ErroApi(402, "Você já usou as 2 músicas grátis deste mês.");
      }),
    });
    const erro = await cliente.separar(mix, TAXA).resultado.catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroApi);
    expect((erro as ErroApi).semCota).toBe(true);
    expect(api.estado).not.toHaveBeenCalled();
  });

  it("música longa demais nem é enviada", async () => {
    const { cliente, api } = montar([]);
    const longa = [new Float32Array(MAX_MINUTOS * 60 * TAXA + TAXA), new Float32Array(MAX_MINUTOS * 60 * TAXA + TAXA)];
    await expect(cliente.separar(longa, TAXA).resultado).rejects.toThrow(/longa demais/);
    expect(api.enviar).not.toHaveBeenCalled();
  });

  it("cancelar para de consultar e avisa o servidor", async () => {
    const { api, cliente, mix } = montar([]);
    let tarefa!: ReturnType<ClienteSeparacao["separar"]>;
    let cancelou: boolean | null = null;
    (api.estado as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      cancelou = cliente.cancelar(tarefa.id);
      return { estado: "rodando", etapa: "voz" };
    });
    tarefa = cliente.separar(mix, TAXA);
    await expect(tarefa.resultado).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelou).toBe(true);
    expect(api.cancelar).toHaveBeenCalledWith("fc-1");
    expect(api.resultado).not.toHaveBeenCalled();
  });

  it("depois de pronto, cancelar não joga fora a música (já contou)", async () => {
    const { api, cliente, mix } = montar([{ estado: "pronto" }]);
    let tarefa!: ReturnType<ClienteSeparacao["separar"]>;
    let cancelou: boolean | null = null;
    (api.resultado as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      cancelou = cliente.cancelar(tarefa.id);
      return pacote(["vocals", "drums", "bass", "other"]);
    });
    tarefa = cliente.separar(mix, TAXA);
    expect((await tarefa.resultado).fontes).toEqual(FONTES);
    expect(cancelou).toBe(false);
    expect(api.cancelar).not.toHaveBeenCalled();
  });

  it("parte faltando no pacote é erro, não stem mudo", async () => {
    const { cliente, mix } = montar([], { resultado: vi.fn(async () => pacote(["vocals", "drums"])) });
    await expect(cliente.separar(mix, TAXA).resultado).rejects.toThrow(/bass/);
  });
});

describe("barra de progresso", () => {
  it("cada etapa fica na sua faixa e não chega ao fim sozinha", () => {
    expect(fracaoDaEtapa("comprimindo", 0, 10, 0)).toBe(0);
    expect(fracaoDaEtapa("enviando", 0, 10, 0.5)).toBeCloseTo(0.13);
    expect(fracaoDaEtapa("voz", 0, 10)).toBeCloseTo(0.3);
    expect(fracaoDaEtapa("voz", 1e6, 10)).toBeLessThanOrEqual(0.62);
    expect(fracaoDaEtapa("voz", 5, 10)).toBeGreaterThan(fracaoDaEtapa("voz", 1, 10));
  });
});

describe("cota", () => {
  it("quanto sobra no mês", () => {
    expect(sobram({ limite: 2, usadas: 0 })).toBe(2);
    expect(sobram({ limite: 2, usadas: 5 })).toBe(0);
    expect(sobram({ limite: null, usadas: 40 })).toBeNull();
  });
});
