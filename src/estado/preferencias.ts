import type { Motor } from "../separation/protocolo";

/** Preferências que sobrevivem entre visitas (localStorage). */
export interface Preferencias {
  motor: Motor;
  qualidade: "maxima" | "normal" | "rapida";
  bits: 16 | 24 | 32;
}

const CHAVE = "djset:preferencias";
const PADRAO: Preferencias = { motor: "ia", qualidade: "normal", bits: 24 };

export function lerPreferencias(): Preferencias {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE) ?? "{}") as Partial<Preferencias>;
    return {
      motor: salvo.motor === "rapido" || salvo.motor === "leve" ? salvo.motor : "ia",
      qualidade: salvo.qualidade === "maxima" || salvo.qualidade === "rapida" ? salvo.qualidade : "normal",
      bits: salvo.bits === 16 || salvo.bits === 32 ? salvo.bits : 24,
    };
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
