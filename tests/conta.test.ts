import { describe, expect, it } from "vitest";
import type { Conta } from "../src/conta/api";
import { rotuloPlano } from "../src/ui/conta";
import { semOQueSeparar, situacaoDoBotao } from "../src/ui/separacao";

const conta = (mudar: Partial<Conta> = {}): Conta => ({
  email: "ana@exemplo.com",
  nome: "Ana",
  foto: "",
  admin: false,
  plano: "gratis",
  usadas: 0,
  limite: 2,
  mes: "2026-12",
  bloqueio: null,
  andamento: null,
  ...mudar,
});

describe("botão de separar conforme a conta", () => {
  it("sem login, o botão vira entrar", () => {
    expect(situacaoDoBotao({ situacao: "fora", dados: null }).acao).toBe("entrar");
  });
  it("grátis com cota separa e mostra o que sobra", () => {
    expect(situacaoDoBotao({ situacao: "dentro", dados: conta() })).toEqual({ acao: "separar", nota: "Grátis: sobram 2 músicas este mês." });
    expect(situacaoDoBotao({ situacao: "dentro", dados: conta({ usadas: 1 }) }).nota).toBe("Grátis: sobra 1 música este mês.");
  });
  it("grátis sem cota trava e explica", () => {
    const s = situacaoDoBotao({ situacao: "dentro", dados: conta({ usadas: 2 }) });
    expect(s.acao).toBe("nada");
    expect(s.nota).toContain("2 músicas grátis");
  });
  it("teto geral e excesso de tentativas travam com o motivo", () => {
    const teto = situacaoDoBotao({ situacao: "dentro", dados: conta({ bloqueio: "teto" }) });
    expect([teto.acao, teto.nota]).toEqual(["nada", expect.stringContaining("pra todo mundo")]);
    const tentativas = situacaoDoBotao({ situacao: "dentro", dados: conta({ bloqueio: "tentativas" }) });
    expect([tentativas.acao, tentativas.nota]).toEqual(["nada", expect.stringContaining("não terminadas")]);
  });
  it("premium e admin separam sem aviso", () => {
    expect(situacaoDoBotao({ situacao: "dentro", dados: conta({ plano: "premium", limite: null, usadas: 30 }) })).toEqual({ acao: "separar", nota: "" });
  });
  it("carregando ou com erro, não deixa separar", () => {
    expect(situacaoDoBotao({ situacao: "carregando", dados: null }).acao).toBe("nada");
    expect(situacaoDoBotao({ situacao: "erro", dados: null }).acao).toBe("nada");
  });
});

describe("rótulo do plano", () => {
  it("diz o plano e o que sobra", () => {
    expect(rotuloPlano(conta())).toBe("Grátis · sobram 2 de 2 este mês");
    expect(rotuloPlano(conta({ usadas: 1 }))).toBe("Grátis · sobra 1 de 2 este mês");
    expect(rotuloPlano(conta({ usadas: 2 }))).toBe("Grátis · 2 de 2 usadas este mês");
    expect(rotuloPlano(conta({ plano: "premium", limite: null }))).toBe("Premium · sem limite");
    expect(rotuloPlano(conta({ plano: "premium", limite: null, admin: true }))).toBe("Admin · sem limite");
  });
});

describe("o que dá pra mandar pro servidor", () => {
  const TAXA = 44100;
  const audio = (segundos: number) => ({ canais: [new Float32Array(Math.round(segundos * TAXA))], taxa: TAXA });
  const arquivo = (daBiblioteca: boolean) => ({ nome: "x.mp3", duracao: 200, taxaOriginal: TAXA, canaisOriginal: 2, daBiblioteca });
  const stems = (trecho: { ini: number; fim: number } | null) => ({ fontes: [], saidas: [], segundos: 1, trecho });

  it("arquivo aberto: pode, até 12 minutos", () => {
    expect(semOQueSeparar({ arquivo: arquivo(false), stems: null, audio: audio(200) }, null)).toBeNull();
    expect(semOQueSeparar({ arquivo: arquivo(false), stems: null, audio: audio(13 * 60) }, null)).toMatch(/longa demais.*loop/);
    expect(semOQueSeparar({ arquivo: arquivo(false), stems: null, audio: audio(13 * 60) }, { ini: 0, fim: 30 })).toBeNull();
  });

  it("reaberta da biblioteca só com um trecho: não gasta cota com silêncio", () => {
    const s = { arquivo: arquivo(true), stems: stems({ ini: 30, fim: 60 }), audio: audio(200) };
    expect(semOQueSeparar(s, null)).toMatch(/arquivo original/);
    expect(semOQueSeparar(s, { ini: 10, fim: 50 })).toMatch(/arquivo original/);
    expect(semOQueSeparar(s, { ini: 35, fim: 55 })).toBeNull();
    // o mesmo trecho num arquivo aberto agora pode
    expect(semOQueSeparar({ ...s, arquivo: arquivo(false) }, null)).toBeNull();
  });
});
