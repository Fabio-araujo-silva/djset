import type { Formato } from "../audio/exportar";

/** Preferências que sobrevivem entre visitas (localStorage). */
export interface Preferencias {
  /** formato de gravação dos stems: WAV ou MP3 */
  formato: Formato;
}

const CHAVE = "djset:preferencias";
const PADRAO: Preferencias = { formato: "wav" };

export function lerPreferencias(): Preferencias {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE) ?? "{}") as Partial<Preferencias>;
    return { formato: salvo.formato === "mp3" ? "mp3" : "wav" };
  } catch {
    return { ...PADRAO };
  }
}

export function salvarPreferencias(p: Partial<Preferencias>) {
  try {
    localStorage.setItem(CHAVE, JSON.stringify({ ...lerPreferencias(), ...p }));
  } catch {
    /* armazenamento bloqueado: ignora */
  }
}
