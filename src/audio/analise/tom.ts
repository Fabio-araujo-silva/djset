import { stft } from "../../dsp/stft";
import { monoReduzido } from "./comum";

/**
 * Detecção de tom (tonalidade) por cromagrama + perfis de Krumhansl-Kessler.
 *
 *  1. mono a ~11 kHz, STFT de 8192 pontos (resolução de ~1,3 Hz);
 *  2. cada bin entre 55 Hz e 2 kHz soma sua magnitude (comprimida) na
 *     classe de altura mais próxima — o cromagrama;
 *  3. o croma médio é correlacionado com os 24 perfis (12 maiores, 12
 *     menores); vence a maior correlação de Pearson.
 */
export const NOTAS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
const NOMES_PT = ["Dó", "Dó#", "Ré", "Mi♭", "Mi", "Fá", "Fá#", "Sol", "Lá♭", "Lá", "Si♭", "Si"];

// Krumhansl & Kessler (1982), a partir da tônica.
const PERFIL_MAIOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const PERFIL_MENOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export type Modo = "maior" | "menor";

export interface ResultadoTom {
  tonica: number;
  modo: Modo;
  /** "Am", "F#", ... */
  curto: string;
  /** "Lá menor", "Fá# maior", ... */
  nome: string;
  /** Roda Camelot: "8A", "11B"... */
  camelot: string;
  /** Diferença de correlação pro segundo colocado (0..1). */
  confianca: number;
}

/** Número da roda Camelot: Dó maior = 8B, Lá menor = 8A, sobe uma quinta por casa. */
export function camelot(tonica: number, modo: Modo): string {
  const relativaMaior = modo === "maior" ? tonica : (tonica + 3) % 12;
  const n = ((7 * relativaMaior + 7) % 12) + 1;
  return `${n}${modo === "maior" ? "B" : "A"}`;
}

export function descreverTom(tonica: number, modo: Modo, confianca = 1): ResultadoTom {
  return {
    tonica,
    modo,
    curto: NOTAS[tonica] + (modo === "menor" ? "m" : ""),
    nome: `${NOMES_PT[tonica]} ${modo}`,
    camelot: camelot(tonica, modo),
    confianca,
  };
}

function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export function cromaMedio(canais: Float32Array[], taxa: number): Float64Array {
  const fator = 4;
  const sr = taxa / fator;
  const x = monoReduzido(canais, fator);
  const nfft = 8192;
  const croma = new Float64Array(12);
  if (x.length < nfft) return croma;
  const z = stft(x, nfft, nfft / 2);
  const { bins, frames } = z;

  // classe de altura de cada bin (−1 = fora da faixa útil)
  const classe = new Int8Array(bins).fill(-1);
  for (let k = 1; k < bins; k++) {
    const f = (k * sr) / nfft;
    if (f < 55 || f > 2000) continue;
    const midi = 69 + 12 * Math.log2(f / 440);
    classe[k] = ((Math.round(midi) % 12) + 12) % 12;
  }

  const quadro = new Float64Array(12);
  for (let t = 0; t < frames; t++) {
    quadro.fill(0);
    for (let k = 1; k < bins; k++) {
      const c = classe[k];
      if (c < 0) continue;
      quadro[c] += Math.sqrt(Math.hypot(z.re[k * frames + t], z.im[k * frames + t]));
    }
    // normaliza cada quadro pra trechos altos não dominarem a média
    let m = 0;
    for (const v of quadro) m = Math.max(m, v);
    if (m > 1e-9) for (let c = 0; c < 12; c++) croma[c] += quadro[c] / m;
  }
  return croma;
}

export function detectarTom(canais: Float32Array[], taxa: number): ResultadoTom | null {
  const croma = cromaMedio(canais, taxa);
  if (croma.every((v) => v === 0)) return null;

  const notas: { tonica: number; modo: Modo; r: number }[] = [];
  const rot = new Float64Array(12);
  for (let tonica = 0; tonica < 12; tonica++) {
    for (let i = 0; i < 12; i++) rot[i] = croma[(i + tonica) % 12];
    notas.push({ tonica, modo: "maior", r: pearson(rot, PERFIL_MAIOR) });
    notas.push({ tonica, modo: "menor", r: pearson(rot, PERFIL_MENOR) });
  }
  notas.sort((a, b) => b.r - a.r);
  const [p, s] = notas;
  return descreverTom(p.tonica, p.modo, Math.max(0, Math.min(1, (p.r - s.r) * 5)));
}
