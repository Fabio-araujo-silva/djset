import { sobram } from "../conta/api";
import { estado, type EstadoApp, type EstadoConta } from "../estado/app";
import { MAX_MINUTOS } from "../separation/cliente";
import { h } from "./dom";
import { tempo } from "./formato";

/**
 * Versão do motor de separação (um método só, no servidor). Entra na chave
 * da biblioteca: se o motor mudar, a separação antiga não é reaproveitada.
 */
export const MOTOR = "kim1";

export interface EventosSeparacao {
  aoSeparar: () => void;
  aoCancelar: () => void;
  aoEntrar: () => void;
}

/** O que o cartão mostra e deixa fazer, conforme a conta. */
/**
 * Por que não há o que mandar pro servidor (null = pode). Evita gastar uma
 * música da cota com silêncio ou com algo que o servidor vai recusar.
 */
export function semOQueSeparar(
  s: Pick<EstadoApp, "arquivo" | "stems" | "audio">,
  trecho: { ini: number; fim: number } | null,
): string | null {
  const feito = s.stems?.trecho;
  if (s.arquivo?.daBiblioteca && feito) {
    if (!trecho) return "Aqui só está o trecho que foi separado. Pra separar a música toda, abra o arquivo original de novo.";
    if (trecho.ini < feito.ini - 0.05 || trecho.fim > feito.fim + 0.05) {
      return "Fora do trecho já separado não tem música aqui. Pra separar outro pedaço, abra o arquivo original de novo.";
    }
  }
  const duracao = trecho ? trecho.fim - trecho.ini : s.audio ? s.audio.canais[0].length / s.audio.taxa : 0;
  if (duracao > MAX_MINUTOS * 60) {
    return `Música longa demais: o limite é ${MAX_MINUTOS} minutos.${trecho ? "" : " Marque um loop e separe só ele."}`;
  }
  return null;
}

export function situacaoDoBotao(conta: EstadoConta): { acao: "entrar" | "separar" | "nada"; nota: string } {
  if (conta.situacao === "fora") {
    return { acao: "entrar", nota: "Entre com o Google pra separar: são 2 músicas grátis por mês. Na volta, abra a música de novo." };
  }
  if (conta.situacao === "carregando") return { acao: "nada", nota: "Conferindo a sua conta..." };
  if (conta.situacao === "erro" || !conta.dados) return { acao: "nada", nota: "Não consegui falar com o servidor. Tente de novo em instantes." };
  const s = sobram(conta.dados);
  if (s === null) return { acao: "separar", nota: "" };
  if (s === 0 || conta.dados.bloqueio === "cota") {
    return { acao: "nada", nota: `Você já usou as ${conta.dados.limite} músicas grátis deste mês. Pra separar mais, peça o premium ao Fabio.` };
  }
  if (conta.dados.bloqueio === "teto") {
    return { acao: "nada", nota: "As separações grátis deste mês acabaram pra todo mundo. Volte no mês que vem ou peça o premium ao Fabio." };
  }
  if (conta.dados.bloqueio === "tentativas") {
    return { acao: "nada", nota: "Muitas separações começadas e não terminadas este mês. Volte no mês que vem ou peça o premium ao Fabio." };
  }
  return { acao: "separar", nota: `Grátis: ${s === 1 ? "sobra 1 música" : `sobram ${s} músicas`} este mês.` };
}

/**
 * Cartão "Separar as faixas": aparece com a música aberta e ainda não
 * separada (ou separada só num trecho). Mostra o progresso da IA.
 */
export function criarSeparacao(ev: EventosSeparacao): HTMLElement {
  const titulo = h("h2", null, "Separar as faixas");
  const sub = h("p", { class: "separacao-sub" });
  const trecho = h(
    "button",
    {
      class: "chip",
      "aria-pressed": "false",
      title: "Separa só o trecho do loop: arraste na onda ou use os loops do player",
      onclick: () => estado.set((s) => ({ soTrecho: !s.soTrecho })),
    },
    "Só o loop",
  );
  const nota = h("span");
  const botao = h("button", { class: "botao primario grande" }, "Separar");
  botao.addEventListener("click", () => {
    const s = estado.get();
    if (s.fase === "separando") ev.aoCancelar();
    else if (situacaoDoBotao(s.conta).acao === "entrar") ev.aoEntrar();
    else ev.aoSeparar();
  });

  const barra = h("i");
  const msg = h("span", { class: "progresso-msg", role: "status", "aria-live": "polite" });
  const eta = h("span", { class: "progresso-eta" });
  const progresso = h("div", { class: "progresso", hidden: true }, h("div", { class: "progresso-barra" }, barra), msg, eta);

  const opcoes = h("div", { class: "separacao-opcoes" }, trecho, nota);
  const el = h(
    "section",
    { class: "separacao", "aria-label": "Separação", hidden: true },
    h("div", null, titulo, sub),
    h("div", { class: "separacao-acoes" }, botao),
    opcoes,
    progresso,
  );

  const atualizar = () => {
    const s = estado.get();
    const separando = s.fase === "separando";
    // separado por inteiro: o cartão sai; separado só um trecho: fica, pra separar a música toda
    el.hidden = !s.audio || (!!s.stems && !s.stems.trecho && !separando);

    if (separando) {
      titulo.textContent = "Separando com IA...";
      sub.textContent = "Pode continuar ouvindo a música enquanto isso. A aba precisa ficar aberta.";
    } else if (s.stems?.trecho) {
      titulo.textContent = "Só um trecho foi separado";
      sub.textContent = `Trecho ${tempo(s.stems.trecho.ini, false)}–${tempo(s.stems.trecho.fim, false)}. Separe a música toda quando quiser.`;
    } else {
      titulo.textContent = "Separar as faixas";
      sub.textContent = "Voz, bateria, baixo e outros instrumentos, com IA no servidor.";
    }
    const conta = situacaoDoBotao(s.conta);
    const temLoop = !!s.loop && s.loop.fim > s.loop.ini;
    const motivo = separando ? null : semOQueSeparar(s, s.soTrecho && temLoop && s.loop ? s.loop : null);
    // pronto no servidor (já contou): agora só baixa, não dá mais pra cancelar
    const baixando = separando && (s.progresso?.rotulo === "baixando" || s.progresso?.rotulo === "montando");
    botao.textContent = separando
      ? "Cancelar"
      : conta.acao === "entrar"
        ? "Entrar com Google"
        : s.stems?.trecho
          ? "Separar a música toda"
          : "Separar";
    botao.className = `botao grande ${separando ? "perigo" : "primario"}`;
    botao.disabled = separando
      ? baixando
      : s.fase === "vazio" || s.fase === "lendo" || conta.acao === "nada" || (conta.acao === "separar" && !!motivo);

    trecho.disabled = separando || !temLoop;
    trecho.setAttribute("aria-pressed", String(s.soTrecho && temLoop));
    trecho.textContent = temLoop && s.loop ? `Só o loop (${tempo(s.loop.fim - s.loop.ini, false)})` : "Só o loop";

    nota.textContent = (conta.acao === "separar" && motivo) || conta.nota || (temLoop ? "" : "Pra ir mais rápido, marque um loop na onda e separe só ele.");

    const p = s.progresso;
    progresso.hidden = !separando;
    // separando, as opções não valem mais: fica só a barra
    opcoes.hidden = separando;
    barra.style.transform = `scaleX(${p ? Math.max(0, Math.min(1, p.fracao)) : 0})`;
    msg.textContent = s.erro ?? s.mensagem;
    eta.textContent = p ? `${Math.floor(p.fracao * 100)}%` : "";
  };
  estado.assinar((s, a) => {
    if (
      s.fase !== a.fase ||
      s.audio !== a.audio ||
      s.stems !== a.stems ||
      s.conta !== a.conta ||
      s.loop !== a.loop ||
      s.soTrecho !== a.soTrecho ||
      s.progresso !== a.progresso ||
      s.mensagem !== a.mensagem ||
      s.erro !== a.erro
    ) {
      atualizar();
    }
  });
  atualizar();
  return el;
}
