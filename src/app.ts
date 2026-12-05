import { detectarBpm } from "./audio/analise/bpm";
import { detectarTom } from "./audio/analise/tom";
import { decodificarArquivo, lerArquivo } from "./audio/decodificar";
import { baixar, exportar } from "./audio/exportar";
import { loopEmBatidas } from "./audio/grade";
import { aplicarPreset, ganhosEfetivos, type CanalMesa, type Preset } from "./audio/mixagem";
import { Player } from "./audio/player";
import { type EstadoModelo, estado, mesaInicial, STEMS } from "./estado/app";
import { lerPreferencias } from "./estado/preferencias";
import { buscarNoHistorico, chaveDoArquivo, salvarNoHistorico } from "./estado/historico";
import { modeloEmCache } from "./separation/carregador";
import { ClienteSeparacao } from "./separation/cliente";
import { encaixarTrecho, fatiarTrecho, recortarTrecho, rotuloTrecho } from "./audio/trecho";
import { criarAjuda } from "./ui/ajuda";
import { avisar, elementoAviso } from "./ui/aviso";
import { criarBandeja, ligarArrastar } from "./ui/bandeja";
import { criarCabecalho } from "./ui/cabecalho";
import { h, trocar } from "./ui/dom";
import { semExtensao, tempo } from "./ui/formato";
import { Mesa } from "./ui/mesa";
import { Ondas } from "./ui/ondas";
import { criarSeparador, OVERLAP } from "./ui/separador";
import { criarTransporte } from "./ui/transporte";
import { criarVisor } from "./ui/visor";

const TAXA = 44100;
/** Onde fica o modelo de IA (Demucs v4), o único método de separação. */
const BASE_MODELO = new URL(`${import.meta.env.BASE_URL}models/htdemucs/`, location.href).toString();

/** Deixa o navegador pintar antes de uma conta pesada na thread principal. */
const respirar = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

export function iniciarApp(raiz: HTMLElement) {
  const player = new Player();
  const ajuda = criarAjuda();
  const visor = criarVisor((fator) => {
    const b = estado.get().bpm;
    if (!b || b.bpm <= 0) return;
    const nova = { ...b, bpm: Math.round(b.bpm * fator * 100) / 100 };
    // na metade, a fase continua valendo; no dobro também (só entram batidas no meio)
    estado.set({ bpm: nova });
    ondas.definirBatida(nova);
  });
  const ondas = new Ondas();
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
  const entradaArquivo = criarBandeja((f) => void abrirArquivo(f));
  const areaOndas = h("section", { class: "rebaixo area-ondas", "aria-label": "Formas de onda" }, entradaArquivo);

  const mesa = new Mesa({
    aoMudar: (id, canal) => mudarMesa({ [id]: { ...estado.get().mesa[id], ...canal } }, null),
    aoPreset: (p) => preset(p),
    aoExportar: (id) => void exportarPacote(id),
  });

  const separador = criarSeparador({
    aoSeparar: () => void separar(),
    aoCancelar: () => {
      if (separacaoAtual !== null) cliente.cancelar(separacaoAtual);
      estado.set({ mensagem: "CANCELANDO... (TERMINA O SEGMENTO ATUAL)" });
    },
  });

  const transporte = criarTransporte({
    aoInicio: () => player.buscar(estado.get().loop?.ini ?? 0),
    aoTocar: () => alternarPlay(),
    aoParar: () => {
      player.parar();
      estado.set({ tocando: false });
    },
    aoLoop: (n) => definirLoopEmBatidas(n),
    aoExportar: (pacote) => void exportarPacote(pacote),
  });

  raiz.append(
    h(
      "main",
      { class: "chassi" },
      h("span", { class: "parafusos", "aria-hidden": "true" }),
      criarCabecalho(ajuda.abrir),
      visor.el,
      areaOndas,
      h("div", { class: "painel-inferior" }, separador, mesa.el, transporte),
    ),
    ajuda.el,
    elementoAviso(),
  );
  ligarArrastar(document.body, (f) => void abrirArquivo(f));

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
  async function abrirArquivo(f: File) {
    const s = estado.get();
    if (s.fase === "lendo") return;
    if (s.fase === "separando" && separacaoAtual !== null) cliente.cancelar(separacaoAtual);
    player.parar();
    estado.set({
      fase: "lendo",
      erro: null,
      mensagem: `LENDO ${f.name.toUpperCase()}...`,
      tocando: false,
      stems: null,
      bpm: null,
      tom: null,
      loop: null,
      progresso: null,
      mesa: mesaInicial(),
    });
    try {
      const dados = await lerArquivo(f);
      const audio = await decodificarArquivo(dados, TAXA);
      bytesArquivo = dados;
      estado.set({
        arquivo: { nome: f.name, duracao: audio.duracao, taxaOriginal: audio.original.taxa, canaisOriginal: audio.original.canais },
        audio: { canais: audio.canais, taxa: TAXA },
        mensagem: "ANALISANDO BPM E TOM...",
      });
      trocar(areaOndas, ondas.el);
      player.definirLoop(null);
      player.carregar([{ id: "mix", canais: audio.canais }], TAXA);
      ondas.definirPistas([{ id: "mix", rotulo: "MIX", cor: "var(--mix)", canais: audio.canais }], TAXA);
      ondas.definirLoop(null);
      ondas.posicionar(0);
      visor.atualizarRelogio(0);

      await respirar();
      const bpm = detectarBpm(audio.canais, TAXA);
      await respirar();
      const tom = detectarTom(audio.canais, TAXA);
      ondas.definirBatida(bpm);
      estado.set({ fase: "pronto", bpm, tom, mensagem: "PRONTO. APERTE SEPARAR." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      estado.set({ fase: estado.get().audio ? "pronto" : "vazio", erro: msg });
      avisar(msg, "erro", 6000);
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
        ? "NA BATERIA A CPU FICA LENTA: LIGUE NA TOMADA OU SEPARE SÓ O TRECHO DO LOOP."
        : "VAI DEMORAR: PRA ACELERAR, SEPARE SÓ O TRECHO DO LOOP.";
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
        estado.set({ mensagem: "JÁ TINHA SEPARADO ESSA. CARREGADA DO HISTÓRICO." });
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
      mensagem: `SEPARANDO COM IA${trecho ? " · SÓ O TRECHO" : ""}...`,
    });

    const pararDeOlharModelo = estado.observar(
      (e) => e.modelo,
      (m) => {
        if (m.situacao === "baixando" && m.total > 0) {
          estado.set({
            mensagem: `BAIXANDO MODELO ${Math.floor((100 * m.baixados) / m.total)}% (SÓ NA 1ª VEZ)`,
            progresso: { fracao: m.baixados / m.total, restante: null, rotulo: "download" },
          });
        } else if (m.situacao === "abrindo") {
          // zera a barra: senão o título da aba fica em "99%" do download
          estado.set({ mensagem: "PREPARANDO O MODELO...", progresso: { fracao: 0, restante: null, rotulo: "" } });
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
          mensagem: `SEPARANDO COM IA · SEGMENTO ${Math.min(p.feitos + 1, p.total)}/${p.total} · ${tempo(p.decorrido, false)}`,
          progresso: { fracao: p.fracao, restante: p.restante, rotulo: "separando" },
        });
      },
    });
    separacaoAtual = tarefa.id;
    try {
      const r = await tarefa.resultado;
      const saidas = recorte ? encaixarTrecho(r.saidas, recorte, total, TAXA) : r.saidas;
      receberStems(r.fontes, saidas, r.segundos, trecho);
      if (chave && estado.get().arquivo) {
        void salvarNoHistorico({
          chave,
          nome: estado.get().arquivo!.nome,
          fontes: r.fontes,
          taxa: TAXA,
          amostras: saidas[0][0].length,
          segundos: r.segundos,
          saidas,
        });
      }
    } catch (e) {
      const cancelado = e instanceof DOMException && e.name === "AbortError";
      const msg = e instanceof Error ? e.message : String(e);
      estado.set({
        fase: estado.get().stems ? "separado" : "pronto",
        progresso: null,
        erro: cancelado ? null : `FALHOU: ${msg}`,
        mensagem: cancelado ? "SEPARAÇÃO CANCELADA." : "",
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
      mensagem:
        `SEPARADO EM ${segundos < 90 ? `${segundos.toFixed(0)} S` : `${(segundos / 60).toFixed(1)} MIN`}` +
        (trecho ? ` · TRECHO ${tempo(trecho.ini, false)}-${tempo(trecho.fim, false)}` : "") +
        ". BOA MIXAGEM!",
    });
    mudarMesa(mesaNova, "tudo");
    mesa.habilitar(true);
    avisar("STEMS PRONTOS ▣");
  }

  // ---------- mesa ----------
  function mudarMesa(parcial: Record<string, CanalMesa>, presetAtivo: Preset | null) {
    const nova = { ...estado.get().mesa, ...parcial };
    estado.set({ mesa: nova });
    player.definirMesa(nova);
    mesa.mostrar(nova);
    mesa.marcarPreset(presetAtivo);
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
    const msgAntes = s.mensagem;
    if (formato === "mp3") estado.set({ mensagem: "GRAVANDO MP3 320..." });
    try {
      // separou só um trecho? grava só ele, não a música inteira com silêncio
      const { trecho } = s.stems;
      const saidas = trecho ? fatiarTrecho(s.stems.saidas, trecho, TAXA) : s.stems.saidas;
      const base = semExtensao(s.arquivo.nome) + (trecho ? ` - trecho ${rotuloTrecho(trecho)}` : "");
      const a = await exportar({ fontes: s.stems.fontes, saidas, taxa: TAXA }, pacote, base, formato);
      baixar(a);
      avisar(`GRAVADO: ${a.nome}`);
    } catch (e) {
      avisar(e instanceof Error ? e.message : String(e), "erro");
    } finally {
      gravando = false;
      if (estado.get().mensagem === "GRAVANDO MP3 320...") estado.set({ mensagem: msgAntes });
    }
  }

  // ---------- quadro a quadro ----------
  let ultimoVu = 0;
  function atualizarQuadro(forcar = false) {
    const t = player.posicao();
    if (player.tocando || forcar) {
      visor.atualizarRelogio(t);
      ondas.posicionar(t);
    }
    const agora = performance.now();
    if (agora - ultimoVu > 33) {
      mesa.medir(player.niveis());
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
