/**
 * Filtro de mediana deslizante (janela ímpar 2·raio+1) num vetor com passo
 * arbitrário, mantendo a janela ordenada: cada passo remove um valor e
 * insere outro por busca binária, O(k) em vez de reordenar tudo.
 * Nas bordas a janela é truncada (só os vizinhos que existem).
 */
export function medianaDeslizante(
  x: Float32Array,
  inicio: number,
  passo: number,
  n: number,
  raio: number,
  saida: Float32Array,
  inicioSaida = inicio,
  passoSaida = passo,
): void {
  const janela: number[] = [];
  const valor = (i: number) => x[inicio + i * passo];

  const inserir = (v: number) => {
    let lo = 0;
    let hi = janela.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (janela[m] < v) lo = m + 1;
      else hi = m;
    }
    janela.splice(lo, 0, v);
  };
  const remover = (v: number) => {
    let lo = 0;
    let hi = janela.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (janela[m] < v) lo = m + 1;
      else hi = m;
    }
    janela.splice(lo, 1);
  };

  for (let i = 0; i < Math.min(n, raio + 1); i++) inserir(valor(i));
  for (let i = 0; i < n; i++) {
    const meio = janela.length >> 1;
    const med = janela.length & 1 ? janela[meio] : 0.5 * (janela[meio - 1] + janela[meio]);
    saida[inicioSaida + i * passoSaida] = med;
    const entra = i + raio + 1;
    const sai = i - raio;
    if (entra < n) inserir(valor(entra));
    if (sai >= 0) remover(valor(sai));
  }
}
