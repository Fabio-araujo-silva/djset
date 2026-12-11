import { detectarBpm } from "./audio/analise/bpm";
import { detectarTom } from "./audio/analise/tom";
import { decodificarArquivo, lerArquivo } from "./audio/decodificar";
import { baixar, exportar, somarStems } from "./audio/exportar";
import { loopEmBatidas } from "./audio/grade";
import { aplicarPreset, ganhosEfetivos, type CanalMesa, type Preset } from "./audio/mixagem";
import { Player } from "./audio/player";
import { criarApi, ErroApi } from "./conta/api";
import { criarLogin } from "./conta/login";
import { type Arquivo, estado, mesaInicial, STEMS } from "./estado/app";
import { lerPreferencias } from "./estado/preferencias";
import { atualizarFaixa, buscarNoHistorico, chaveDoArquivo, type FaixaListada, salvarNoHistorico } from "./estado/historico";
import { ClienteSeparacao, type EtapaCliente } from "./separation/cliente";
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
import { criarPessoas } from "./ui/pessoas";
import { criarSeparacao, MOTOR, semOQueSeparar } from "./ui/separacao";
import { Trilhas } from "./ui/trilhas";

const TAXA = 44100;
/** Servidor da separação (Modal). Dá pra trocar no build com VITE_DJSET_API. */
const API = (import.meta.env.VITE_DJSET_API as string | undefined) || undefined;

/** O que aparece em cada etapa da separação. */
const ETAPAS: Record<EtapaCliente, string> = {
  comprimindo: "Comprimindo a música pro envio...",
  enviando: "Enviando a música pro servidor...",
  fila: "Ligando a placa de vídeo (leva uns 30 s quando ela está desligada)...",
  voz: "Separando a voz...",
  banda: "Separando bateria e baixo...",
  empacotando: "Finalizando no servidor...",
  baixando: "Baixando as faixas...",
  montando: "Montando as trilhas...",
};

/** Deixa o navegador pintar antes de uma conta pesada na thread principal. */
const respirar = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

export function iniciarApp(raiz: HTMLElement) {
  const player = new Player();
  const ajuda = criarAjuda();
  let separacaoAtual: number | null = null;
  /** entre o clique em Separar e a separação começar (consulta à biblioteca) */
  let iniciando = false;
  /** pediu pra cancelar: a mensagem "Cancelando..." fica até a separação parar */
  let cancelando = false;
  /** bytes do arquivo aberto, só pra calcular a chave do histórico */
  let bytesArquivo: ArrayBuffer | null = null;

  // ---------- conta ----------
  const login = criarLogin();
  const api = criarApi(login.token, API);
  const cliente = new ClienteSeparacao(api, {
    decodificar: async (dados, taxa) => (await decodificarArquivo(dados, taxa)).canais,
  });
  const pessoas = criarPessoas(api);

  /** Pergunta ao servidor quem entrou, o plano e quanto já usou no mês. */
  async function carregarConta() {
    if (!login.token()) {
      estado.set({ conta: { situacao: "fora", dados: null } });
      return;
    }
    if (estado.get().conta.situacao !== "dentro") estado.set({ conta: { situacao: "carregando", dados: null } });
    try {
      estado.set({ conta: { situacao: "dentro", dados: await api.eu() } });
    } catch (e) {
      if (e instanceof ErroApi && e.semLogin) {
        login.sair();
        estado.set({ conta: { situacao: "fora", dados: null } });
        avisar("O login venceu. Entre com o Google de novo.", "info", 6000);
      } else {
        estado.set({ conta: { situacao: "erro", dados: null } });
      }
    }
  }
  function sair() {
    login.sair();
    estado.set({ conta: { situacao: "fora", dados: null } });
  }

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
      cancelando = true;
      if (separacaoAtual !== null) cliente.cancelar(separacaoAtual);
      estado.set({ mensagem: "Cancelando..." });
    },
    aoEntrar: () => login.entrar(),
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
      aoEntrar: () => login.entrar(),
      aoSair: sair,
      aoPessoas: pessoas.abrir,
      aoTentarDeNovo: () => void carregarConta(),
    }),
    h("main", { class: "conteudo" }, telaBiblioteca, telaFaixa),
  );
  raiz.append(casca, playerBarra.el, ajuda.el, exportarJanela.el, pessoas.el, elementoAviso());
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
    if (s.fase === "separando" && separacaoAtual !== null) {
      // a que já ficou pronta no servidor ainda baixa e vai pra biblioteca
      cliente.cancelar(separacaoAtual);
      separacaoAtual = null;
    }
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
      const arquivo = { nome: f.name, duracao: audio.duracao, taxaOriginal: audio.original.taxa, canaisOriginal: audio.original.canais, daBiblioteca: false };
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
      const arquivo = { nome: f.nome, duracao: mix[0].length / TAXA, taxaOriginal: TAXA, canaisOriginal: mix.length, daBiblioteca: true };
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
  async function separar() {
    if (iniciando) return; // clique duplo
    iniciando = true;
    try {
      await comecarSeparacao();
    } finally {
      iniciando = false;
    }
  }

  async function comecarSeparacao() {
    const s = estado.get();
    if (!s.audio || s.fase === "separando") return;

    const trecho = s.soTrecho && s.loop ? { ...s.loop } : null;
    const motivo = semOQueSeparar(s, trecho);
    if (motivo) {
      avisar(motivo, "info", 7000);
      return;
    }
    const chave = bytesArquivo ? await chaveDoArquivo(bytesArquivo, MOTOR, trecho) : null;
    if (chave) {
      const salvo = await buscarNoHistorico(chave);
      if (salvo) {
        if (estado.get().audio !== s.audio) return; // abriu outra música enquanto isso
        receberStems(salvo.fontes, salvo.saidas, salvo.segundos, trecho);
        avisar("Essa música já tinha sido separada: abri da biblioteca.");
        return;
      }
    }
    if (estado.get().audio !== s.audio || estado.get().fase === "separando") return;

    if (s.conta.situacao !== "dentro") {
      avisar("Entre com o Google pra separar.", "info", 5000);
      return;
    }
    cancelando = false;
    estado.set({
      fase: "separando",
      erro: null,
      progresso: { fracao: 0, restante: null, rotulo: "enviando" },
      mensagem: `${ETAPAS.enviando}${trecho ? " (só o trecho do loop)" : ""}`,
    });

    const recorte = trecho ? recortarTrecho(s.audio.canais, s.audio.taxa, trecho) : null;
    const total = s.audio.canais[0].length;
    let reservou = false;
    const tarefa = cliente.separar(recorte ? recorte.canais : s.audio.canais, s.audio.taxa, {
      aoProgresso: (p) => {
        if (!reservou && p.etapa === "fila") {
          reservou = true;
          void carregarConta(); // o servidor já reservou a música: a lateral mostra
        }
        if (cancelando) return;
        estado.set({
          mensagem: `${ETAPAS[p.etapa]} · ${tempo(p.decorrido, false)}`,
          progresso: { fracao: p.fracao, restante: null, rotulo: p.etapa },
        });
      },
    });
    separacaoAtual = tarefa.id;
    // a ficha é a da música de agora: se abrirem outra no meio, o resultado
    // (que já contou na cota) ainda vai pra biblioteca com o nome certo
    const ficha = s.arquivo;
    const { bpm, tom } = estado.get();
    const minha = () => separacaoAtual === tarefa.id;
    try {
      const r = await tarefa.resultado;
      const saidas = recorte ? encaixarTrecho(r.saidas, recorte, total, TAXA) : r.saidas;
      if (minha()) receberStems(r.fontes, saidas, r.segundos, trecho);
      if (chave && ficha) {
        void salvarNoHistorico({
          chave,
          nome: ficha.nome,
          fontes: r.fontes,
          taxa: TAXA,
          amostras: saidas[0][0].length,
          segundos: r.segundos,
          saidas,
          duracao: ficha.duracao,
          bpm: bpm && bpm.bpm > 0 ? bpm.bpm : null,
          tom: tom ? { camelot: tom.camelot, curto: tom.curto, nome: tom.nome } : null,
        }).then(() => historico.atualizar());
        if (!minha()) avisar(`Os stems de ${ficha.nome} ficaram prontos e foram pra biblioteca.`, "info", 6000);
      }
    } catch (e) {
      if (!minha()) return; // abriram outra música: esta tela já não é dela
      const cancelado = e instanceof DOMException && e.name === "AbortError";
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof ErroApi && e.semLogin) login.sair();
      estado.set({
        fase: estado.get().stems ? "separado" : "pronto",
        progresso: null,
        erro: cancelado ? null : `A separação falhou: ${msg}`,
        mensagem: cancelado ? "Separação cancelada." : "",
      });
      if (!cancelado) avisar(msg, "erro", 8000);
    } finally {
      if (minha()) separacaoAtual = null;
      // a cota do mês pode ter mudado (ou o login caiu)
      void carregarConta();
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

  if (login.erro) avisar("O login com o Google não foi concluído.", "info", 6000);
  void carregarConta();

  return { abrirArquivo, alternarPlay, preset, definirLoopEmBatidas, mudarMesa, player, ajuda };
}
