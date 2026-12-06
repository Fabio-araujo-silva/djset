import { detectarBpm } from "./audio/analise/bpm";
import { detectarTom } from "./audio/analise/tom";
import { decodificarArquivo, lerArquivo } from "./audio/decodificar";
import { baixar, exportar, somarStems } from "./audio/exportar";
import { loopEmBatidas } from "./audio/grade";
import { aplicarPreset, ganhosEfetivos, type CanalMesa, type Preset } from "./audio/mixagem";
import { Player } from "./audio/player";
import { type Arquivo, type EstadoModelo, estado, mesaInicial, STEMS } from "./estado/app";
import { lerPreferencias } from "./estado/preferencias";
import { atualizarFaixa, buscarNoHistorico, chaveDoArquivo, type FaixaListada, salvarNoHistorico } from "./estado/historico";
import { modeloEmCache } from "./separation/carregador";
import { ClienteSeparacao } from "./separation/cliente";
import { encaixarTrecho, fatiarTrecho, recortarTrecho, rotuloTrecho } from "./audio/trecho";
import { criarAjuda } from "./ui/ajuda";
import { avisar, elementoAviso } from "./ui/aviso";
import { criarBandeja, ligarArrastar } from "./ui/bandeja";
import { h } from "./ui/dom";
import { criarJanelaExportar } from "./ui/exportar-janela";
import { criarFaixaTopo } from "./ui/faixa-topo";
import { criarHistorico } from "./ui/historico";
import { semExtensao, tempo } from "./ui/formato";
import { criarLateral } from "./ui/lateral";
import { criarPlayerBarra } from "./ui/player-barra";
import { criarSeparacao, OVERLAP } from "./ui/separacao";
import { Trilhas } from "./ui/trilhas";

const TAXA = 44100;
/** Onde fica o modelo de IA (Demucs v4), o único método de separação. */
const BASE_MODELO = new URL(`${import.meta.env.BASE_URL}models/htdemucs/`, location.href).toString();

/** Deixa o navegador pintar antes de uma conta pesada na thread principal. */
const respirar = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

export function iniciarApp(raiz: HTMLElement) {
  const player = new Player();
  const ajuda = criarAjuda();
  let separacaoAtual: number | null = null;
  /** bytes do arquivo aberto, só pra calcular a chave do histórico */
  let bytesArquivo: ArrayBuffer | null = null;

  /** Atualiza o estado do modelo. */
  const mudarModelo = (parcial: Partial<EstadoModelo>) => estado.set((s) => ({ modelo: { ...s.modelo, ...parcial } }));

  const cliente = new ClienteSeparacao({
    aoBaixar: (baixados, total, doCache) =>
      mudarModelo({ situacao: baixados >= total ? "abrindo" : "baixando", baixados, total, doCache }),
    aoPronto: ({ threads }) => mudarModelo({ situacao: "pronto", threads }),
    aoErroGeral: (msg, doModelo) => {
      if (doModelo) mudarModelo({ situacao: "erro" });
      estado.set({ erro: `MODELO: ${msg}` });
      avisar(msg, "erro", 6000);
    },
  });

  // ---------- montagem da tela ----------
  // Duas telas, como nos apps de stems: a biblioteca (enviar e reabrir
  // músicas) e a música aberta (trilhas por stem). O player fica fixo embaixo.
  const irPara = (tela: "biblioteca" | "faixa") => {
    estado.set({ tela });
    window.scrollTo({ top: 0 });
  };

  const historico = criarHistorico((f) => void abrirDoHistorico(f));
  const envio = criarBandeja((f) => void abrirArquivo(f));
  const telaBiblioteca = h(
    "section",
    { class: "tela", "aria-labelledby": "titulo-biblioteca" },
    h("h1", { class: "titulo-tela", id: "titulo-biblioteca" }, "Biblioteca"),
    envio,
    historico.el,
  );

  const trilhas = new Trilhas({
    aoMudar: (id, canal) => mudarMesa({ [id]: { ...estado.get().mesa[id], ...canal } }, null),
    aoPreset: (p) => preset(p),
    aoExportar: (id) => void exportarPacote(id),
  });
  const ondas = trilhas.ondas;
  const exportarJanela = criarJanelaExportar((pacote) => void exportarPacote(pacote));

  const separacao = criarSeparacao({
    aoSeparar: () => void separar(),
    aoCancelar: () => {
      if (separacaoAtual !== null) cliente.cancelar(separacaoAtual);
      estado.set({ mensagem: "Cancelando... (termina o pedaço atual)" });
    },
  });

  const statusLinha = h("p", { class: "status-linha", role: "status", "aria-live": "polite" });
  estado.assinar((s, a) => {
    if (s.mensagem === a.mensagem && s.erro === a.erro && s.fase === a.fase) return;
    // durante a separação a mensagem aparece no cartão, com a barra
    const texto = s.fase === "separando" ? "" : (s.erro ?? s.mensagem);
    statusLinha.textContent = texto;
    statusLinha.hidden = !texto;
    statusLinha.toggleAttribute("data-erro", !!s.erro);
  });

  const telaFaixa = h(
    "section",
    { class: "tela", hidden: true },
    criarFaixaTopo({
      aoVoltar: () => irPara("biblioteca"),
      aoExportar: () => exportarJanela.abrir(),
      aoCorrigirBpm: (fator) => {
        const b = estado.get().bpm;
        if (!b || b.bpm <= 0) return;
        const nova = { ...b, bpm: Math.round(b.bpm * fator * 100) / 100 };
        // na metade, a fase continua valendo; no dobro também (só entram batidas no meio)
        estado.set({ bpm: nova });
        ondas.definirBatida(nova);
      },
    }),
    statusLinha,
    separacao,
    trilhas.el,
  );

  const playerBarra = criarPlayerBarra({
    aoTocar: () => alternarPlay(),
    aoPular: (d) => {
      player.buscar(player.posicao() + d);
      if (!player.tocando) atualizarQuadro(true);
    },
    aoBuscar: (t) => {
      player.buscar(t);
      if (!player.tocando) atualizarQuadro(true);
    },
    aoLoop: (n) => definirLoopEmBatidas(n),
  });

  const casca = h(
    "div",
    { class: "app" },
    criarLateral({
      aoNova: () => {
        irPara("biblioteca");
        envio.click();
      },
      aoBiblioteca: () => irPara("biblioteca"),
      aoFaixa: () => irPara("faixa"),
      aoAjuda: ajuda.abrir,
    }),
    h("main", { class: "conteudo" }, telaBiblioteca, telaFaixa),
  );
  raiz.append(casca, playerBarra.el, ajuda.el, exportarJanela.el, elementoAviso());
  ligarArrastar(document.body, (f) => void abrirArquivo(f));
  // a ajuda pode limpar a biblioteca: relista ao fechar
  ajuda.el.addEventListener("close", () => void historico.atualizar());

  estado.observar(
    (s) => s.tela,
    (tela) => {
      telaBiblioteca.hidden = tela !== "biblioteca";
      telaFaixa.hidden = tela !== "faixa";
    },
  );
  estado.observar(
    (s) => !!s.audio,
    (tem) => casca.toggleAttribute("data-com-audio", tem),
  );

  ondas.aoBuscar = (t) => {
    player.buscar(t);
    if (!player.tocando) atualizarQuadro(true);
  };
  ondas.aoLoop = (loop) => {
    estado.set({ loop });
    player.definirLoop(loop);
  };
  player.aoTerminar = () => estado.set({ tocando: false });

  // ---------- arquivo ----------
  /** Zera a tela pra uma música nova. Devolve false se não dá agora. */
  function comecarLeitura(nome: string): boolean {
    const s = estado.get();
    if (s.fase === "lendo") return false;
    if (s.fase === "separando" && separacaoAtual !== null) cliente.cancelar(separacaoAtual);
    player.parar();
    estado.set({
      fase: "lendo",
      erro: null,
      mensagem: `Lendo ${nome}...`,
      tela: "faixa",
      tocando: false,
      stems: null,
      bpm: null,
      tom: null,
      loop: null,
      progresso: null,
      mesa: mesaInicial(),
    });
    return true;
  }

  /** Põe a mixagem na tela e no player e analisa BPM e tom. */
  async function carregarMix(arquivo: Arquivo, canais: Float32Array[]) {
    estado.set({ arquivo, audio: { canais, taxa: TAXA }, mensagem: "Analisando BPM e tom..." });
    player.definirLoop(null);
    player.carregar([{ id: "mix", canais }], TAXA);
    trilhas.habilitar(false);
    ondas.definirPistas([{ id: "mix", rotulo: "Música original", cor: "var(--mix)", canais }], TAXA);
    ondas.definirLoop(null);
    ondas.posicionar(0);
    playerBarra.posicionar(0);

    await respirar();
    const bpm = detectarBpm(canais, TAXA);
    await respirar();
    const tom = detectarTom(canais, TAXA);
    ondas.definirBatida(bpm);
    estado.set({ bpm, tom });
    return { bpm, tom };
  }

  function falhouLeitura(e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    const temAudio = !!estado.get().audio;
    estado.set({ fase: temAudio ? "pronto" : "vazio", erro: msg, tela: temAudio ? "faixa" : "biblioteca" });
    avisar(msg, "erro", 6000);
  }

  async function abrirArquivo(f: File) {
    if (!comecarLeitura(f.name)) return;
    try {
      const dados = await lerArquivo(f);
      const audio = await decodificarArquivo(dados, TAXA);
      bytesArquivo = dados;
      const arquivo = { nome: f.name, duracao: audio.duracao, taxaOriginal: audio.original.taxa, canaisOriginal: audio.original.canais };
      await carregarMix(arquivo, audio.canais);
      estado.set({ fase: "pronto", mensagem: "" });
    } catch (e) {
      falhouLeitura(e);
    }
  }

  /** Reabre uma faixa do histórico: os stems voltam sem rodar a IA. */
  async function abrirDoHistorico(f: FaixaListada) {
    if (!f.temStems) {
      avisar("Os stems dessa música saíram pra liberar espaço. Envie o arquivo de novo pra separar.", "info", 7000);
      return;
    }
    if (estado.get().fase === "separando") {
      avisar("Espere a separação terminar (ou cancele) pra abrir outra.", "info", 5000);
      return;
    }
    if (!comecarLeitura(f.nome)) return;
    try {
      const salvo = await buscarNoHistorico(f.chave);
      if (!salvo) throw new Error("não achei os stems dessa faixa no navegador");
      bytesArquivo = null; // sem o arquivo original: refazer separa a própria mixagem
      const mix = somarStems({ fontes: salvo.fontes, saidas: salvo.saidas, taxa: salvo.taxa }, salvo.fontes);
      const arquivo = { nome: f.nome, duracao: mix[0].length / TAXA, taxaOriginal: TAXA, canaisOriginal: mix.length };
      const { bpm, tom } = await carregarMix(arquivo, mix);
      if (f.bpm === null || f.tom === null) {
        // separação antiga, de antes da ficha ter BPM e tom: completa agora
        void atualizarFaixa(f.chave, {
          bpm: bpm.bpm > 0 ? bpm.bpm : null,
          tom: tom ? { camelot: tom.camelot, curto: tom.curto, nome: tom.nome } : null,
        });
      }
      receberStems(salvo.fontes, salvo.saidas, salvo.segundos, f.trecho);
      avisar("Aberta da biblioteca, sem precisar separar de novo.");
      void historico.atualizar();
    } catch (e) {
      falhouLeitura(e);
    }
  }

  // ---------- separação ----------
  /** Acima disso (s) vale avisar como acelerar. */
  const LONGO_DEMAIS = 20 * 60;

  /**
   * Notebook na bateria costuma prender a CPU na frequência base (o i3 de
   * 1,2 GHz roda a IA umas 3x mais devagar). Tomada ou o trecho resolvem.
   */
  async function dicaDeDemora() {
    type Bateria = { charging: boolean };
    const nav = navigator as Navigator & { getBattery?: () => Promise<Bateria> };
    const bateria = await nav.getBattery?.().catch(() => null);
    const texto =
      bateria && !bateria.charging
        ? "Na bateria a CPU fica lenta: ligue na tomada ou separe só o trecho do loop."
        : "Vai demorar: pra acelerar, separe só o trecho do loop.";
    avisar(texto, "info", 12000);
  }
  async function separar() {
    const s = estado.get();
    if (!s.audio || s.fase === "separando") return;

    const trecho = s.soTrecho && s.loop ? { ...s.loop } : null;
    const chave = bytesArquivo ? await chaveDoArquivo(bytesArquivo, OVERLAP, trecho) : null;
    if (chave) {
      const salvo = await buscarNoHistorico(chave);
      if (salvo) {
        receberStems(salvo.fontes, salvo.saidas, salvo.segundos, trecho);
        avisar("Essa música já tinha sido separada: abri da biblioteca.");
        return;
      }
    }

    if (s.modelo.situacao !== "pronto") {
      cliente.preparar(BASE_MODELO);
      if (s.modelo.situacao === "parado" || s.modelo.situacao === "erro") mudarModelo({ situacao: "baixando" });
    }
    estado.set({
      fase: "separando",
      erro: null,
      progresso: { fracao: 0, restante: null, rotulo: "" },
      mensagem: `Preparando${trecho ? " (só o trecho do loop)" : ""}...`,
    });

    const pararDeOlharModelo = estado.observar(
      (e) => e.modelo,
      (m) => {
        if (m.situacao === "baixando" && m.total > 0) {
          estado.set({
            mensagem: `Baixando a IA (só na 1ª vez): ${Math.floor((100 * m.baixados) / m.total)}%`,
            progresso: { fracao: m.baixados / m.total, restante: null, rotulo: "download" },
          });
        } else if (m.situacao === "abrindo") {
          // zera a barra: senão o título da aba fica em "99%" do download
          estado.set({ mensagem: "Preparando a IA...", progresso: { fracao: 0, restante: null, rotulo: "" } });
        }
      },
    );

    let jaDeuDica = false;
    const recorte = trecho ? recortarTrecho(s.audio.canais, s.audio.taxa, trecho) : null;
    const total = s.audio.canais[0].length;
    const tarefa = cliente.separar(recorte ? recorte.canais : s.audio.canais, s.audio.taxa, {
      overlap: OVERLAP,
      aoProgresso: (p) => {
        if (!jaDeuDica && p.restante !== null && p.restante > LONGO_DEMAIS) {
          jaDeuDica = true;
          void dicaDeDemora();
        }
        estado.set({
          mensagem: `Pedaço ${Math.min(p.feitos + 1, p.total)} de ${p.total} · ${tempo(p.decorrido, false)} decorridos`,
          progresso: { fracao: p.fracao, restante: p.restante, rotulo: "separando" },
        });
      },
    });
    separacaoAtual = tarefa.id;
    try {
      const r = await tarefa.resultado;
      const saidas = recorte ? encaixarTrecho(r.saidas, recorte, total, TAXA) : r.saidas;
      receberStems(r.fontes, saidas, r.segundos, trecho);
      const agora = estado.get();
      if (chave && agora.arquivo) {
        void salvarNoHistorico({
          chave,
          nome: agora.arquivo.nome,
          fontes: r.fontes,
          taxa: TAXA,
          amostras: saidas[0][0].length,
          segundos: r.segundos,
          saidas,
          duracao: agora.arquivo.duracao,
          bpm: agora.bpm && agora.bpm.bpm > 0 ? agora.bpm.bpm : null,
          tom: agora.tom ? { camelot: agora.tom.camelot, curto: agora.tom.curto, nome: agora.tom.nome } : null,
        }).then(() => historico.atualizar());
      }
    } catch (e) {
      const cancelado = e instanceof DOMException && e.name === "AbortError";
      const msg = e instanceof Error ? e.message : String(e);
      estado.set({
        fase: estado.get().stems ? "separado" : "pronto",
        progresso: null,
        erro: cancelado ? null : `A separação falhou: ${msg}`,
        mensagem: cancelado ? "Separação cancelada." : "",
      });
      if (!cancelado) avisar(msg, "erro", 8000);
    } finally {
      pararDeOlharModelo();
      separacaoAtual = null;
    }
  }

  function receberStems(
    fontes: string[],
    saidas: Float32Array[][],
    segundos: number,
    trecho: { ini: number; fim: number } | null,
  ) {
    const pistas = STEMS.filter((st) => fontes.includes(st.id)).map((st) => ({
      id: st.id,
      rotulo: st.rotulo,
      cor: st.cor,
      canais: saidas[fontes.indexOf(st.id)],
    }));
    player.carregar(pistas, TAXA);
    ondas.definirPistas(pistas, TAXA);
    const mesaNova = mesaInicial();
    estado.set({
      fase: "separado",
      stems: { fontes, saidas, segundos, trecho },
      progresso: null,
      mesa: mesaNova,
      mensagem: "",
    });
    mudarMesa(mesaNova, "tudo");
    trilhas.habilitar(true);
    if (segundos > 0) {
      avisar(`Stems prontos em ${segundos < 90 ? `${segundos.toFixed(0)} s` : `${(segundos / 60).toFixed(1).replace(".", ",")} min`}`);
    }
  }

  // ---------- mesa ----------
  function mudarMesa(parcial: Record<string, CanalMesa>, presetAtivo: Preset | null) {
    const nova = { ...estado.get().mesa, ...parcial };
    estado.set({ mesa: nova });
    player.definirMesa(nova);
    trilhas.mostrar(nova);
    trilhas.marcarPreset(presetAtivo);
    const g = ganhosEfetivos(nova);
    ondas.definirAudiveis(Object.fromEntries(Object.entries(g).map(([id, v]) => [id, v > 0])));
  }

  function preset(p: Preset) {
    if (!estado.get().stems) return;
    mudarMesa(aplicarPreset(STEMS.map((s) => s.id), p, estado.get().mesa), p);
  }

  // ---------- transporte ----------
  function alternarPlay() {
    if (!estado.get().audio) return;
    void player.alternar().then((tocando) => estado.set({ tocando }));
    estado.set({ tocando: player.tocando });
  }

  function definirLoopEmBatidas(n: number | null) {
    const s = estado.get();
    if (!s.audio) return;
    const loop = n === null ? null : loopEmBatidas(player.posicao(), n, s.bpm, player.duracao);
    estado.set({ loop });
    player.definirLoop(loop);
    ondas.definirLoop(loop);
  }

  let gravando = false;
  async function exportarPacote(pacote: string) {
    const s = estado.get();
    if (!s.stems || !s.arquivo || gravando) return;
    const formato = lerPreferencias().formato;
    gravando = true;
    avisar(formato === "mp3" ? "Gravando MP3 320..." : "Gravando WAV...", "info", 60000);
    try {
      // separou só um trecho? grava só ele, não a música inteira com silêncio
      const { trecho } = s.stems;
      const saidas = trecho ? fatiarTrecho(s.stems.saidas, trecho, TAXA) : s.stems.saidas;
      const base = semExtensao(s.arquivo.nome) + (trecho ? ` - trecho ${rotuloTrecho(trecho)}` : "");
      const a = await exportar({ fontes: s.stems.fontes, saidas, taxa: TAXA }, pacote, base, formato);
      baixar(a);
      avisar(`Pronto: ${a.nome}`);
    } catch (e) {
      avisar(e instanceof Error ? e.message : String(e), "erro");
    } finally {
      gravando = false;
    }
  }

  // ---------- quadro a quadro ----------
  let ultimoVu = 0;
  function atualizarQuadro(forcar = false) {
    const t = player.posicao();
    if (player.tocando || forcar) {
      ondas.posicionar(t);
      playerBarra.posicionar(t);
    }
    const agora = performance.now();
    if (agora - ultimoVu > 33) {
      trilhas.medir(player.niveis());
      ultimoVu = agora;
    }
  }
  const laco = () => {
    atualizarQuadro();
    requestAnimationFrame(laco);
  };
  requestAnimationFrame(laco);

  // Se o modelo já está no cache, abre em segundo plano: a 1ª separação
  // começa na hora.
  void modeloEmCache(BASE_MODELO).then((sim) => {
    if (sim && estado.get().modelo.situacao === "parado") {
      cliente.preparar(BASE_MODELO);
      mudarModelo({ situacao: "abrindo", doCache: true });
    }
  });

  return { abrirArquivo, alternarPlay, preset, definirLoopEmBatidas, mudarMesa, player, ajuda };
}
