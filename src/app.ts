import { detectarBpm } from "./audio/analise/bpm";
import { detectarTom } from "./audio/analise/tom";
import { decodificarArquivo, lerArquivo } from "./audio/decodificar";
import { baixar, exportar } from "./audio/exportar";
import { loopEmBatidas } from "./audio/grade";
import { aplicarPreset, ganhosEfetivos, type CanalMesa, type Preset } from "./audio/mixagem";
import { Player } from "./audio/player";
import type { Profundidade } from "./audio/wav";
import { estado, mesaInicial, STEMS } from "./estado/app";
import { buscarNoHistorico, chaveDoArquivo, salvarNoHistorico } from "./estado/historico";
import { modeloEmCache } from "./separation/carregador";
import { ClienteSeparacao } from "./separation/cliente";
import type { Motor } from "./separation/protocolo";
import { criarAjuda } from "./ui/ajuda";
import { avisar, elementoAviso } from "./ui/aviso";
import { criarBandeja, ligarArrastar } from "./ui/bandeja";
import { criarCabecalho } from "./ui/cabecalho";
import { h, trocar } from "./ui/dom";
import { semExtensao, tempo } from "./ui/formato";
import { Mesa } from "./ui/mesa";
import { Ondas } from "./ui/ondas";
import { criarSeparador, OVERLAP, type Qualidade } from "./ui/separador";
import { criarTransporte } from "./ui/transporte";
import { criarVisor } from "./ui/visor";

const TAXA = 44100;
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

  const cliente = new ClienteSeparacao({
    aoBaixar: (baixados, total, doCache) =>
      estado.set((s) => ({ modelo: { ...s.modelo, situacao: baixados >= total ? "abrindo" : "baixando", baixados, total, doCache } })),
    aoPronto: ({ threads }) => estado.set((s) => ({ modelo: { ...s.modelo, situacao: "pronto", threads } })),
    aoErroGeral: (msg) => {
      estado.set((s) => ({ modelo: { ...s.modelo, situacao: "erro" }, erro: `MODELO: ${msg}` }));
      avisar(msg, "erro", 6000);
    },
  });

  // ---------- montagem da tela ----------
  const entradaArquivo = criarBandeja((f) => void abrirArquivo(f));
  const areaOndas = h("section", { class: "rebaixo area-ondas", "aria-label": "Formas de onda" }, entradaArquivo);

  const mesa = new Mesa({
    aoMudar: (id, canal) => mudarMesa({ [id]: { ...estado.get().mesa[id], ...canal } }, null),
    aoPreset: (p) => preset(p),
    aoExportar: (id) => exportarPacote(id, 24),
  });

  const separador = criarSeparador({
    aoSeparar: (motor, q) => void separar(motor, q),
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
    aoExportar: (pacote, bits) => exportarPacote(pacote, bits),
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
      estado.set({ fase: "pronto", bpm, tom, mensagem: "PRONTO. ESCOLHA O MOTOR E APERTE SEPARAR." });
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
   * 1,2 GHz roda a IA umas 3x mais devagar); o modo RÁPIDO resolve em segundos.
   */
  async function dicaDeDemora() {
    type Bateria = { charging: boolean };
    const nav = navigator as Navigator & { getBattery?: () => Promise<Bateria> };
    const bateria = await nav.getBattery?.().catch(() => null);
    const texto =
      bateria && !bateria.charging
        ? "NA BATERIA A CPU FICA LENTA: LIGUE NA TOMADA, FECHE OUTRAS ABAS OU USE O MODO RÁPIDO."
        : "VAI DEMORAR: FECHE OUTRAS ABAS E PROGRAMAS PESADOS, OU USE O MODO RÁPIDO.";
    avisar(texto, "info", 12000);
  }
  async function separar(motor: Motor, qualidade: Qualidade) {
    const s = estado.get();
    if (!s.audio || s.fase === "separando") return;

    const overlap = OVERLAP[qualidade];
    const chave = bytesArquivo ? await chaveDoArquivo(bytesArquivo, motor, overlap) : null;
    if (chave) {
      const salvo = await buscarNoHistorico(chave);
      if (salvo) {
        receberStems(salvo.fontes, salvo.saidas, salvo.motor, salvo.segundos);
        estado.set({ mensagem: "JÁ TINHA SEPARADO ESSA. CARREGADA DO HISTÓRICO." });
        return;
      }
    }

    if (motor === "ia" && s.modelo.situacao !== "pronto") {
      cliente.preparar(BASE_MODELO);
      if (s.modelo.situacao === "parado" || s.modelo.situacao === "erro") {
        estado.set((e) => ({ modelo: { ...e.modelo, situacao: "baixando" } }));
      }
    }
    estado.set({
      fase: "separando",
      erro: null,
      progresso: { fracao: 0, restante: null, rotulo: "" },
      mensagem: motor === "ia" ? "SEPARANDO COM IA..." : "SEPARANDO (RÁPIDO)...",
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
          estado.set({ mensagem: "PREPARANDO O MODELO..." });
        }
      },
    );

    let jaDeuDica = false;
    const tarefa = cliente.separar(s.audio.canais, s.audio.taxa, motor, {
      overlap,
      aoProgresso: (p) => {
        if (!jaDeuDica && motor === "ia" && p.restante !== null && p.restante > LONGO_DEMAIS) {
          jaDeuDica = true;
          void dicaDeDemora();
        }
        estado.set({
          mensagem:
            motor === "ia"
              ? `SEPARANDO COM IA · SEGMENTO ${Math.min(p.feitos + 1, p.total)}/${p.total} · ${tempo(p.decorrido, false)}`
              : `SEPARANDO · ${Math.round(p.fracao * 100)}%`,
          progresso: { fracao: p.fracao, restante: p.restante, rotulo: "separando" },
        });
      },
    });
    separacaoAtual = tarefa.id;
    try {
      const r = await tarefa.resultado;
      receberStems(r.fontes, r.saidas, motor, r.segundos);
      if (chave && estado.get().arquivo) {
        void salvarNoHistorico({
          chave,
          nome: estado.get().arquivo!.nome,
          motor,
          fontes: r.fontes,
          taxa: TAXA,
          amostras: r.saidas[0][0].length,
          segundos: r.segundos,
          saidas: r.saidas,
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

  function receberStems(fontes: string[], saidas: Float32Array[][], motor: Motor, segundos: number) {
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
      stems: { fontes, saidas, motor, segundos },
      progresso: null,
      mesa: mesaNova,
      mensagem: `SEPARADO EM ${segundos < 90 ? `${segundos.toFixed(0)} S` : `${(segundos / 60).toFixed(1)} MIN`}. BOA MIXAGEM!`,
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

  function exportarPacote(pacote: string, bits: Profundidade) {
    const s = estado.get();
    if (!s.stems || !s.arquivo) return;
    try {
      const a = exportar({ fontes: s.stems.fontes, saidas: s.stems.saidas, taxa: TAXA }, pacote, semExtensao(s.arquivo.nome), bits);
      baixar(a);
      avisar(`GRAVADO: ${a.nome}`);
    } catch (e) {
      avisar(e instanceof Error ? e.message : String(e), "erro");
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

  // Se o modelo já está no cache, abre em segundo plano: a 1ª separação começa na hora.
  void modeloEmCache(BASE_MODELO).then((sim) => {
    if (sim) {
      cliente.preparar(BASE_MODELO);
      estado.set((s) => ({ modelo: { ...s.modelo, situacao: "abrindo", doCache: true } }));
    }
  });

  return { abrirArquivo, alternarPlay, preset, definirLoopEmBatidas, mudarMesa, player, ajuda };
}
