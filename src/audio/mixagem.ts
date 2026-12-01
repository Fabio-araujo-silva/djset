/**
 * Regras da mesa: volume de fader, mute e solo, como numa mesa analógica.
 *  - se algum canal está em solo, só os canais em solo soam;
 *  - mute sempre cala, mesmo em solo;
 *  - o fader segue uma curva em dB (o meio do curso é −12 dB, não metade).
 */
export interface CanalMesa {
  volume: number; // posição do fader, 0..1
  mudo: boolean;
  solo: boolean;
}

/** Posição do fader (0..1) → ganho linear. 0 = silêncio; 0,8 = 0 dB; 1 = +6 dB. */
export function faderParaGanho(pos: number): number {
  if (pos <= 0.001) return 0;
  const db = pos <= 0.8 ? -60 + (pos / 0.8) * 60 : ((pos - 0.8) / 0.2) * 6;
  // abaixo de ~−48 dB some de vez pra o fim do curso ser silêncio de verdade
  return db <= -59 ? 0 : 10 ** (db / 20);
}

export function ganhoParaDb(g: number): number {
  return g <= 0 ? -Infinity : 20 * Math.log10(g);
}

export function ganhosEfetivos(canais: Record<string, CanalMesa>): Record<string, number> {
  const algumSolo = Object.values(canais).some((c) => c.solo && !c.mudo);
  const out: Record<string, number> = {};
  for (const [id, c] of Object.entries(canais)) {
    const audivel = !c.mudo && (!algumSolo || c.solo);
    out[id] = audivel ? faderParaGanho(c.volume) : 0;
  }
  return out;
}

/** Presets de um toque que o DJ mais usa. */
export type Preset = "tudo" | "acapella" | "instrumental" | "batida" | "sem-bateria";

export function aplicarPreset(
  ids: string[],
  preset: Preset,
  atual: Record<string, CanalMesa>,
): Record<string, CanalMesa> {
  const soando: Record<Preset, (id: string) => boolean> = {
    tudo: () => true,
    acapella: (id) => id === "vocals",
    instrumental: (id) => id !== "vocals",
    batida: (id) => id === "drums" || id === "bass",
    "sem-bateria": (id) => id !== "drums",
  };
  const out: Record<string, CanalMesa> = {};
  for (const id of ids) {
    out[id] = { ...(atual[id] ?? { volume: 0.8 }), mudo: !soando[preset](id), solo: false };
  }
  return out;
}
