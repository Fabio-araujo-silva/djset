/**
 * Store observável minúsculo: um objeto de estado, `set` com patch parcial
 * e assinantes avisados de forma síncrona. Seletores evitam re-render à toa.
 */
export type Ouvinte<T> = (estado: T, anterior: T) => void;

export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((s: T) => Partial<T>)): void;
  assinar(fn: Ouvinte<T>): () => void;
  /** Só chama `fn` quando o valor selecionado muda (comparação por ===). */
  observar<V>(seletor: (s: T) => V, fn: (valor: V, anterior: V) => void): () => void;
}

export function criarStore<T extends object>(inicial: T): Store<T> {
  let estado = inicial;
  const ouvintes = new Set<Ouvinte<T>>();

  return {
    get: () => estado,
    set(patch) {
      const anterior = estado;
      const p = typeof patch === "function" ? patch(estado) : patch;
      estado = { ...estado, ...p };
      for (const fn of [...ouvintes]) fn(estado, anterior);
    },
    assinar(fn) {
      ouvintes.add(fn);
      return () => ouvintes.delete(fn);
    },
    observar(seletor, fn) {
      let atual = seletor(estado);
      const ouvinte: Ouvinte<T> = (s) => {
        const novo = seletor(s);
        if (novo !== atual) {
          const ant = atual;
          atual = novo;
          fn(novo, ant);
        }
      };
      ouvintes.add(ouvinte);
      return () => ouvintes.delete(ouvinte);
    },
  };
}
