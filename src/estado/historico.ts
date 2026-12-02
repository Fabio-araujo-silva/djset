import { fp16ParaFp32, fp32ParaFp16 } from "../separation/demucs/fp16";
import type { Motor } from "../separation/protocolo";

/**
 * Histórico de separações no IndexedDB: reabrir a mesma música carrega os
 * stems na hora, sem rodar a IA de novo (que leva minutos numa CPU comum).
 *
 * A chave é o SHA-256 do arquivo + motor + sobreposição. Os stems ficam em
 * float16 (metade do espaço; ~66 dB de faixa útil por amostra, folgado pra
 * escuta e mixagem). Guarda as últimas N separações e apaga as mais velhas.
 */
const BANCO = "djset";
const LOJA = "separacoes";
const VERSAO = 1;
export const MAXIMO = 4;

export interface RegistroHistorico {
  chave: string;
  nome: string;
  motor: Motor;
  fontes: string[];
  taxa: number;
  amostras: number;
  segundos: number;
  quando: number;
  /** [fonte][canal] em float16 */
  dados: Uint16Array[][];
}

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, erro) => {
    const req = indexedDB.open(BANCO, VERSAO);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LOJA)) {
        db.createObjectStore(LOJA, { keyPath: "chave" }).createIndex("quando", "quando");
      }
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => erro(req.error);
  });
}

function pedir<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((ok, erro) => {
    req.onsuccess = () => ok(req.result);
    req.onerror = () => erro(req.error);
  });
}

export async function chaveDoArquivo(
  dados: ArrayBuffer,
  motor: Motor,
  overlap: number,
  trecho: { ini: number; fim: number } | null = null,
): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", dados);
  const hex = Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
  const base = `${hex}:${motor}:${motor === "ia" ? overlap : 0}`;
  // trecho em milissegundos: o mesmo loop marcado de novo acha a separação
  return trecho ? `${base}:${Math.round(trecho.ini * 1000)}-${Math.round(trecho.fim * 1000)}` : base;
}

export async function salvarNoHistorico(r: Omit<RegistroHistorico, "dados" | "quando"> & { saidas: Float32Array[][] }) {
  try {
    const db = await abrir();
    const registro: RegistroHistorico = {
      chave: r.chave,
      nome: r.nome,
      motor: r.motor,
      fontes: r.fontes,
      taxa: r.taxa,
      amostras: r.amostras,
      segundos: r.segundos,
      quando: Date.now(),
      dados: r.saidas.map((f) => f.map((c) => fp32ParaFp16(c))),
    };
    const tx = db.transaction(LOJA, "readwrite");
    const loja = tx.objectStore(LOJA);
    loja.put(registro);
    // poda: mantém só as MAXIMO mais recentes
    const chaves = (await pedir(loja.index("quando").getAllKeys())) as string[];
    for (const velha of chaves.slice(0, Math.max(0, chaves.length - MAXIMO))) loja.delete(velha);
    await new Promise<void>((ok, erro) => {
      tx.oncomplete = () => ok();
      tx.onerror = () => erro(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false; // sem espaço ou modo anônimo: segue sem histórico
  }
}

export async function buscarNoHistorico(
  chave: string,
): Promise<{ fontes: string[]; saidas: Float32Array[][]; motor: Motor; segundos: number } | null> {
  try {
    const db = await abrir();
    const r = (await pedir(db.transaction(LOJA).objectStore(LOJA).get(chave))) as RegistroHistorico | undefined;
    db.close();
    if (!r) return null;
    return {
      fontes: r.fontes,
      motor: r.motor,
      segundos: r.segundos,
      saidas: r.dados.map((f) => f.map((c) => fp16ParaFp32(c))),
    };
  } catch {
    return null;
  }
}

export async function limparHistorico(): Promise<void> {
  try {
    const db = await abrir();
    await pedir(db.transaction(LOJA, "readwrite").objectStore(LOJA).clear());
    db.close();
  } catch {
    /* nada a limpar */
  }
}
