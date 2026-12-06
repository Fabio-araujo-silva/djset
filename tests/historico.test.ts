import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  apagarFaixa,
  atualizarFaixa,
  buscarNoHistorico,
  chaveDoArquivo,
  limparHistorico,
  listarFaixas,
  MAXIMO,
  type NovaSeparacao,
  salvarNoHistorico,
} from "../src/estado/historico";

const sep = (chave: string, nome = chave): NovaSeparacao => ({
  chave,
  nome,
  fontes: ["drums", "bass", "other", "vocals"],
  taxa: 44100,
  amostras: 4,
  segundos: 12,
  saidas: Array.from({ length: 4 }, (_, i) => [Float32Array.from([i / 10, 0, 0, 0]), new Float32Array(4)]),
  duracao: 200,
  bpm: 124,
  tom: { camelot: "9B", curto: "G", nome: "Sol maior" },
});

// Date.now() pode repetir no mesmo milissegundo; a ordem tem que ser estável
let relogio = 1_000;
Date.now = () => ++relogio;

describe("histórico de faixas", () => {
  beforeEach(() => limparHistorico());

  it("lista com BPM e tom, da mais nova pra mais velha", async () => {
    await salvarNoHistorico(sep("a", "primeira.mp3"));
    await salvarNoHistorico(sep("b", "segunda.mp3"));
    const l = await listarFaixas();
    expect(l.map((f) => f.nome)).toEqual(["segunda.mp3", "primeira.mp3"]);
    expect(l[0]).toMatchObject({ bpm: 124, duracao: 200, temStems: true, trecho: null });
    expect(l[0].tom?.camelot).toBe("9B");
  });

  it("a ficha fica mesmo depois que os stems saem da poda", async () => {
    for (let i = 0; i < MAXIMO + 2; i++) await salvarNoHistorico(sep(`k${i}`));
    const l = await listarFaixas();
    expect(l).toHaveLength(MAXIMO + 2);
    expect(l.filter((f) => f.temStems)).toHaveLength(MAXIMO);
    expect(l.at(-1)?.temStems).toBe(false);
  });

  it("reabrir devolve os stems e sobe a faixa pro topo", async () => {
    await salvarNoHistorico(sep("a"));
    await salvarNoHistorico(sep("b"));
    const r = await buscarNoHistorico("a");
    expect(r?.saidas[3][0][0]).toBeCloseTo(0.3, 3);
    expect((await listarFaixas())[0].chave).toBe("a");
  });

  it("lê o trecho de volta da chave", async () => {
    const chave = await chaveDoArquivo(new ArrayBuffer(8), 0.25, { ini: 12.5, fim: 20 });
    await salvarNoHistorico(sep(chave));
    expect((await listarFaixas())[0].trecho).toEqual({ ini: 12.5, fim: 20 });
  });

  it("completa e apaga fichas", async () => {
    await salvarNoHistorico({ ...sep("a"), bpm: null, tom: null });
    await atualizarFaixa("a", { bpm: 98.5 });
    expect((await listarFaixas())[0].bpm).toBe(98.5);
    await apagarFaixa("a");
    expect(await listarFaixas()).toEqual([]);
    expect(await buscarNoHistorico("a")).toBeNull();
  });

  it("separações da versão 1 do banco ganham ficha", async () => {
    await new Promise((ok) => {
      const r = indexedDB.deleteDatabase("djset");
      r.onsuccess = r.onerror = ok;
    });
    await new Promise<void>((ok) => {
      const req = indexedDB.open("djset", 1);
      req.onupgradeneeded = () => {
        const loja = req.result.createObjectStore("separacoes", { keyPath: "chave" });
        loja.createIndex("quando", "quando");
        loja.put({ chave: "velha:ia:0.25", nome: "antiga.wav", fontes: [], taxa: 44100, amostras: 441000, segundos: 300, quando: 5, dados: [] });
      };
      req.onsuccess = () => {
        req.result.close();
        ok();
      };
    });
    const l = await listarFaixas();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ nome: "antiga.wav", duracao: 10, bpm: null, tom: null, temStems: true });
  });
});
