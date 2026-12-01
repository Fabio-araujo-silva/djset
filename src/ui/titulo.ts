import { estado } from "../estado/app";

/**
 * A separação por IA leva minutos; quem troca de aba acompanha pelo título
 * ("42% · djset") e vê "✓ pronto" quando acaba. Fechar a aba no meio pede
 * confirmação.
 */
export function ligarTitulo() {
  const base = "djset";
  estado.assinar((s, a) => {
    if (s.progresso !== a.progresso || s.fase !== a.fase || s.arquivo !== a.arquivo) {
      if (s.fase === "separando" && s.progresso) {
        document.title = `${Math.floor(s.progresso.fracao * 100)}% · ${base}`;
      } else if (s.fase === "separado" && a.fase === "separando" && document.hidden) {
        document.title = `✓ pronto · ${base}`;
      } else if (s.fase !== "separado" || !document.title.startsWith("✓")) {
        document.title = s.arquivo ? `${s.arquivo.nome} · ${base}` : base;
      }
    }
  });
  document.addEventListener("visibilitychange", () => {
    const s = estado.get();
    if (!document.hidden && document.title.startsWith("✓")) {
      document.title = s.arquivo ? `${s.arquivo.nome} · ${base}` : base;
    }
  });
  window.addEventListener("beforeunload", (ev) => {
    if (estado.get().fase === "separando") ev.preventDefault();
  });
}
