import { estado, modeloDoMotor } from "../estado/app";
import { h } from "./dom";

type EstadoLed = "off" | "on" | "aviso" | "erro" | "piscando";

function led(rotulo: string, dica: string) {
  const el = h("div", { class: "led", title: dica, "data-estado": "off" }, h("i"), h("span", null, rotulo));
  return {
    el,
    definir(e: EstadoLed, novaDica?: string) {
      el.dataset.estado = e;
      if (novaDica) el.title = novaDica;
    },
  };
}

export function criarCabecalho(aoAjuda: () => void): HTMLElement {
  const ledModelo = led("MODELO IA", "Modelo de IA ainda não carregado");
  const ledThreads = led("MULTI-CORE", "");
  const ledArquivo = led("DISCO", "Nenhuma música carregada");

  if (globalThis.crossOriginIsolated) {
    ledThreads.definir("on", `Usando até ${navigator.hardwareConcurrency} núcleos da CPU`);
  } else {
    ledThreads.definir("aviso", "Página sem isolamento: a IA roda em 1 núcleo só (mais lenta)");
  }

  // o LED segue o modelo do motor escolhido (IA ou LEVE); no RÁPIDO fica apagado
  estado.observar(
    (s) => `${s.motor}:${modeloDoMotor(s)?.situacao ?? "nenhum"}`,
    () => {
      const s = estado.get();
      const m = modeloDoMotor(s);
      if (!m) {
        ledModelo.definir("off", "O motor RÁPIDO não usa modelo de IA");
        return;
      }
      const nome = s.motor === "ia" ? "Demucs" : "Spleeter";
      const mapa: Record<typeof m.situacao, [EstadoLed, string]> = {
        parado: ["off", `Modelo ${nome} ainda não carregado`],
        baixando: ["piscando", `Baixando o modelo ${nome}...`],
        abrindo: ["piscando", `Preparando o modelo ${nome}...`],
        pronto: ["on", `Modelo ${nome} pronto${m.doCache ? " (do cache, funciona offline)" : ""}`],
        erro: ["erro", `Falhou ao carregar o modelo ${nome}`],
      };
      ledModelo.definir(...mapa[m.situacao]);
    },
  );

  estado.observar(
    (s) => s.fase,
    (fase) => {
      const nome = estado.get().arquivo?.nome;
      if (fase === "vazio") ledArquivo.definir("off", "Nenhuma música carregada");
      else if (fase === "lendo" || fase === "separando") ledArquivo.definir("piscando", nome);
      else ledArquivo.definir("on", nome);
    },
  );

  return h(
    "header",
    { class: "topo" },
    h("h1", { class: "logo" }, "djset", h("span", { class: "selo" }, "32-BIT")),
    h("span", { class: "slogan" }, "SEPARADOR DE STEMS"),
    h("div", { class: "leds" }, ledModelo.el, ledThreads.el, ledArquivo.el),
    h("button", { class: "botao-ajuda", title: "Atalhos e ajuda (?)", "aria-label": "Ajuda", onclick: aoAjuda }, "?"),
  );
}
