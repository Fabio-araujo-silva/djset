import "./styles/fontes.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/chassi.css";
import "./styles/cabecalho.css";
import "./styles/visor.css";
import "./styles/ondas.css";
import "./styles/bandeja.css";
import "./styles/botoes.css";
import "./styles/mesa.css";
import "./styles/separador.css";
import "./styles/transporte.css";
import "./styles/janela.css";
import "./styles/historico.css";
import { iniciarApp } from "./app";
import { registrarServiceWorker } from "./registrar-sw";
import { estado } from "./estado/app";
import { ligarAtalhos } from "./ui/atalhos";
import { ligarSessaoMidia } from "./ui/sessao-midia";
import { ligarTitulo } from "./ui/titulo";

const raiz = document.querySelector<HTMLDivElement>("#app");
if (!raiz) throw new Error("faltou o #app no index.html");

const app = iniciarApp(raiz);
registrarServiceWorker();
ligarTitulo();

function abrirSeletor() {
  const entrada = document.createElement("input");
  entrada.type = "file";
  entrada.accept = "audio/*";
  entrada.onchange = () => {
    const f = entrada.files?.[0];
    if (f) void app.abrirArquivo(f);
  };
  entrada.click();
}

ligarAtalhos({
  alternarPlay: app.alternarPlay,
  buscar: (d) => app.player.buscar(app.player.posicao() + d),
  inicio: () => app.player.buscar(estado.get().loop?.ini ?? 0),
  mudo: (id) => {
    const c = estado.get().mesa[id];
    if (c && estado.get().stems) app.mudarMesa({ [id]: { ...c, mudo: !c.mudo } }, null);
  },
  solo: (id) => {
    const c = estado.get().mesa[id];
    if (c && estado.get().stems) app.mudarMesa({ [id]: { ...c, solo: !c.solo } }, null);
  },
  preset: app.preset,
  loop: app.definirLoopEmBatidas,
  abrir: abrirSeletor,
  ajuda: app.ajuda.abrir,
});

ligarSessaoMidia({
  tocar: () => !app.player.tocando && app.alternarPlay(),
  pausar: () => app.player.tocando && app.alternarPlay(),
  inicio: () => app.player.buscar(0),
  buscar: (t) => app.player.buscar(t),
});
