/** Formatações de tempo e tamanho pra tela. */

/** 83.4 → "01:23.4" */
export function tempo(seg: number, decimos = true): string {
  if (!Number.isFinite(seg) || seg < 0) seg = 0;
  const m = Math.floor(seg / 60);
  const s = seg - m * 60;
  const ss = decimos ? s.toFixed(1).padStart(4, "0") : String(Math.floor(s)).padStart(2, "0");
  return `${String(m).padStart(2, "0")}:${ss}`;
}

/** Tempo restante em linguagem de gente: "faltam ~3 min", "~40 s", "~2h10". */
export function restante(seg: number | null): string {
  if (seg === null || !Number.isFinite(seg)) return "calculando...";
  if (seg < 60) return `faltam ~${Math.max(5, Math.round(seg / 5) * 5)} s`;
  const min = Math.round(seg / 60);
  if (min < 90) return `faltam ~${min} min`;
  const h = Math.floor(min / 60);
  return `faltam ~${h}h${String(min - h * 60).padStart(2, "0")}`;
}

/** 87_654_321 → "83,6 MB" */
export function bytes(n: number): string {
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

/** Nome de arquivo sem extensão, pra nomear os stems exportados. */
export function semExtensao(nome: string): string {
  const i = nome.lastIndexOf(".");
  return i > 0 ? nome.slice(0, i) : nome;
}
