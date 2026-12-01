/**
 * Grade de batidas: com o BPM e a fase, acha onde caem as batidas e monta
 * loops encaixados nelas, como o auto-loop de um CDJ.
 */
export interface Batida {
  bpm: number;
  fase: number;
}

/** Instante da batida mais próxima de t (pra "quantizar" um clique). */
export function batidaMaisProxima(t: number, b: Batida): number {
  const p = 60 / b.bpm;
  return b.fase + Math.round((t - b.fase) / p) * p;
}

/**
 * Loop de `batidas` tempos começando na batida em que t está (a anterior,
 * ou a própria se t cair em cima dela). Sem BPM, usa 120 como reserva.
 */
export function loopEmBatidas(
  t: number,
  batidas: number,
  b: Batida | null,
  duracao: number,
): { ini: number; fim: number } {
  const bpm = b && b.bpm > 0 ? b.bpm : 120;
  const fase = b && b.bpm > 0 ? b.fase : 0;
  const p = 60 / bpm;
  let ini = fase + Math.floor((t - fase) / p + 1e-6) * p;
  if (ini < 0) ini += p * Math.ceil(-ini / p);
  let fim = ini + batidas * p;
  if (fim > duracao) {
    fim = duracao;
    ini = Math.max(0, fim - batidas * p);
  }
  return { ini, fim };
}
