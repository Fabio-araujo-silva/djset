import { codificarWav, type Profundidade } from "./wav";
import { criarZip, type EntradaZip } from "./zip";

/** Nomes em português nos arquivos exportados. */
export const NOME_ARQUIVO: Record<string, string> = {
  vocals: "voz",
  drums: "bateria",
  bass: "baixo",
  other: "outros",
};

export interface StemsParaExportar {
  fontes: string[];
  saidas: Float32Array[][];
  taxa: number;
}

/** Soma vários stems (ex.: instrumental = tudo menos a voz). */
export function somarStems(s: StemsParaExportar, ids: string[]): Float32Array[] {
  const idx = ids.map((id) => s.fontes.indexOf(id)).filter((i) => i >= 0);
  if (!idx.length) throw new Error(`nenhum desses stems existe: ${ids.join(", ")}`);
  const nc = s.saidas[idx[0]].length;
  const n = s.saidas[idx[0]][0].length;
  return Array.from({ length: nc }, (_, c) => {
    const out = new Float32Array(n);
    for (const i of idx) {
      const ch = s.saidas[i][c];
      for (let k = 0; k < n; k++) out[k] += ch[k];
    }
    return out;
  });
}

/**
 * Evita estourar na exportação em PCM: se o pico passar de 0 dBFS, reduz
 * o ganho do arquivo inteiro (nada de limitador, que mudaria o som).
 * Float32 guarda acima de 1.0 sem problema, então lá fica como está.
 */
export function protegerPico(canais: Float32Array[], bits: Profundidade): Float32Array[] {
  if (bits === 32) return canais;
  let pico = 0;
  for (const c of canais) for (const v of c) pico = Math.max(pico, Math.abs(v));
  if (pico <= 0.999) return canais;
  const k = 0.999 / pico;
  return canais.map((c) => c.map((v) => v * k));
}

export function wavDe(canais: Float32Array[], taxa: number, bits: Profundidade): Uint8Array {
  return new Uint8Array(codificarWav(protegerPico(canais, bits), taxa, bits));
}

export type Pacote = "todos" | "acapella" | "instrumental" | string;

export interface ArquivoExportado {
  nome: string;
  blob: Blob;
}

export function exportar(s: StemsParaExportar, pacote: Pacote, base: string, bits: Profundidade): ArquivoExportado {
  const sufixo = bits === 32 ? "32f" : `${bits}bit`;
  const nomeWav = (parte: string) => `${base} - ${parte} (${sufixo}).wav`;
  const wav = (canais: Float32Array[]) =>
    new Blob([wavDe(canais, s.taxa, bits) as Uint8Array<ArrayBuffer>], { type: "audio/wav" });

  if (pacote === "acapella") return { nome: nomeWav("acapella"), blob: wav(somarStems(s, ["vocals"])) };
  if (pacote === "instrumental") {
    const ids = s.fontes.filter((f) => f !== "vocals");
    return { nome: nomeWav("instrumental"), blob: wav(somarStems(s, ids)) };
  }
  if (pacote === "todos") {
    const entradas: EntradaZip[] = s.fontes.map((id, i) => ({
      nome: nomeWav(NOME_ARQUIVO[id] ?? id),
      dados: wavDe(s.saidas[i], s.taxa, bits),
    }));
    entradas.push({
      nome: nomeWav("instrumental"),
      dados: wavDe(somarStems(s, s.fontes.filter((f) => f !== "vocals")), s.taxa, bits),
    });
    return { nome: `${base} - stems (${sufixo}).zip`, blob: criarZip(entradas) };
  }
  const i = s.fontes.indexOf(pacote);
  if (i < 0) throw new Error(`stem desconhecido: ${pacote}`);
  return { nome: nomeWav(NOME_ARQUIVO[pacote] ?? pacote), blob: wav(s.saidas[i]) };
}

/** Dispara o download no navegador. */
export function baixar(a: ArquivoExportado) {
  const url = URL.createObjectURL(a.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = a.nome;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
