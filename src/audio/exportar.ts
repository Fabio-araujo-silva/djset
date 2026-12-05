import { codificarMp3 } from "./mp3";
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
 * Os dois formatos de gravação: WAV (24 bits, sem perda, o padrão de
 * estúdio e de CDJ) e MP3 (320 kbps, o arquivo leve que toca em tudo).
 */
export type Formato = "wav" | "mp3";
export const FORMATOS: Formato[] = ["wav", "mp3"];
/** Profundidade do WAV gravado. */
export const BITS_WAV: Profundidade = 24;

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

export function wavDe(canais: Float32Array[], taxa: number, bits: Profundidade = BITS_WAV): Uint8Array {
  return new Uint8Array(codificarWav(protegerPico(canais, bits), taxa, bits));
}

/** Codifica no formato pedido. */
export async function codificar(canais: Float32Array[], taxa: number, formato: Formato): Promise<Uint8Array> {
  return formato === "mp3" ? codificarMp3(canais, taxa) : wavDe(canais, taxa);
}

export type Pacote = "todos" | "acapella" | "instrumental" | string;

export interface ArquivoExportado {
  nome: string;
  blob: Blob;
}

const MIME: Record<Formato, string> = { wav: "audio/wav", mp3: "audio/mpeg" };

export async function exportar(
  s: StemsParaExportar,
  pacote: Pacote,
  base: string,
  formato: Formato,
): Promise<ArquivoExportado> {
  const nomeArq = (parte: string) => `${base} - ${parte}.${formato}`;
  const arquivo = async (parte: string, canais: Float32Array[]): Promise<ArquivoExportado> => ({
    nome: nomeArq(parte),
    blob: new Blob([(await codificar(canais, s.taxa, formato)) as Uint8Array<ArrayBuffer>], { type: MIME[formato] }),
  });
  const semVoz = () => somarStems(s, s.fontes.filter((f) => f !== "vocals"));

  if (pacote === "acapella") return arquivo("acapella", somarStems(s, ["vocals"]));
  if (pacote === "instrumental") return arquivo("instrumental", semVoz());
  if (pacote === "todos") {
    const entradas: EntradaZip[] = [];
    for (const [i, id] of s.fontes.entries()) {
      entradas.push({ nome: nomeArq(NOME_ARQUIVO[id] ?? id), dados: await codificar(s.saidas[i], s.taxa, formato) });
    }
    entradas.push({ nome: nomeArq("instrumental"), dados: await codificar(semVoz(), s.taxa, formato) });
    return { nome: `${base} - stems ${formato.toUpperCase()}.zip`, blob: criarZip(entradas) };
  }
  const i = s.fontes.indexOf(pacote);
  if (i < 0) throw new Error(`stem desconhecido: ${pacote}`);
  return arquivo(NOME_ARQUIVO[pacote] ?? pacote, s.saidas[i]);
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
