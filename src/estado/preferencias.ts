/** Preferências que sobrevivem entre visitas (localStorage). */
export interface Preferencias {
  bits: 16 | 24 | 32;
}

const CHAVE = "djset:preferencias";
const PADRAO: Preferencias = { bits: 24 };

export function lerPreferencias(): Preferencias {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE) ?? "{}") as Partial<Preferencias>;
    return {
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
