import { fp16ParaFp32, fp32ParaFp16 } from "../audio/fp16";

/**
 * Histórico no IndexedDB, em duas lojas com a mesma chave:
 *
 *  - `faixas`: a ficha de cada música já separada (nome, duração, BPM, tom,
 *    quando). É leve, então guarda as últimas MAXIMO_FAIXAS: é a lista que
 *    aparece na tela.
 *  - `separacoes`: os stems em si, em float16 (metade do espaço; ~66 dB de
 *    faixa útil por amostra, folgado pra escuta e mixagem). Uma música de
 *    4 min ocupa ~170 MB, então só as últimas MAXIMO ficam. Reabrir uma
 *    delas carrega na hora, sem rodar a IA de novo.
 *
 * A chave é o SHA-256 do arquivo + sobreposição (+ trecho, se for o caso).
 */
const BANCO = "djset";
const LOJA = "separacoes";
const FAIXAS = "faixas";
const VERSAO = 2;
export const MAXIMO = 4;
export const MAXIMO_FAIXAS = 60;

export interface RegistroHistorico {
  chave: string;
  nome: string;
  fontes: string[];
  taxa: number;
  amostras: number;
  segundos: number;
  quando: number;
  /** [fonte][canal] em float16 */
  dados: Uint16Array[][];
}

/** A ficha de uma faixa já feita, pra lista do histórico. */
export interface Faixa {
  chave: string;
  nome: string;
  /** duração em segundos */
  duracao: number;
  bpm: number | null;
  /** tom na roda Camelot ("8A") e curto ("Am") */
  tom: { camelot: string; curto: string; nome: string } | null;
  /** só um trecho foi separado (início e fim em segundos) */
  trecho: { ini: number; fim: number } | null;
  /** quanto a IA levou, em segundos */
  segundos: number;
  quando: number;
}

/** Faixa na lista, sabendo se os stems ainda estão guardados. */
export type FaixaListada = Faixa & { temStems: boolean };

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, erro) => {
    const req = indexedDB.open(BANCO, VERSAO);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LOJA)) {
        db.createObjectStore(LOJA, { keyPath: "chave" }).createIndex("quando", "quando");
      }
      if (!db.objectStoreNames.contains(FAIXAS)) {
        const faixas = db.createObjectStore(FAIXAS, { keyPath: "chave" });
        faixas.createIndex("quando", "quando");
        // separações da versão 1 ganham ficha (sem BPM e tom, que saem ao reabrir)
        if (ev.oldVersion >= 1) {
          const cursor = req.transaction!.objectStore(LOJA).openCursor();
          cursor.onsuccess = () => {
            const c = cursor.result;
            if (!c) return;
            const r = c.value as RegistroHistorico;
            faixas.put(fichaDe(r.chave, r.nome, r.amostras / r.taxa, r.segundos, r.quando));
            c.continue();
          };
        }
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

function concluir(tx: IDBTransaction): Promise<void> {
  return new Promise((ok, erro) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => erro(tx.error);
    tx.onabort = () => erro(tx.error);
  });
}

/** Lê o trecho de volta da chave ("...:12340-20000"). */
function trechoDaChave(chave: string): { ini: number; fim: number } | null {
  const m = /:(\d+)-(\d+)$/.exec(chave);
  return m ? { ini: Number(m[1]) / 1000, fim: Number(m[2]) / 1000 } : null;
}

function fichaDe(chave: string, nome: string, duracao: number, segundos: number, quando: number): Faixa {
  return { chave, nome, duracao, bpm: null, tom: null, trecho: trechoDaChave(chave), segundos, quando };
}

export async function chaveDoArquivo(
  dados: ArrayBuffer,
  /** versão do motor de separação: mudou o motor, não reaproveita a separação velha */
  motor: number | string,
  trecho: { ini: number; fim: number } | null = null,
): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", dados);
  const hex = Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
  const base = `${hex}:ia:${motor}`;
  // trecho em milissegundos: o mesmo loop marcado de novo acha a separação
  return trecho ? `${base}:${Math.round(trecho.ini * 1000)}-${Math.round(trecho.fim * 1000)}` : base;
}

/** Apaga as mais velhas de uma loja, deixando só as `manter` mais novas. */
async function podar(loja: IDBObjectStore, manter: number) {
  const chaves = (await pedir(loja.index("quando").getAllKeys())) as string[];
  for (const velha of chaves.slice(0, Math.max(0, chaves.length - manter))) loja.delete(velha);
}

export interface NovaSeparacao {
  chave: string;
  nome: string;
  fontes: string[];
  taxa: number;
  amostras: number;
  segundos: number;
  saidas: Float32Array[][];
  /** duração da música inteira, em segundos */
  duracao: number;
  bpm: number | null;
  tom: Faixa["tom"];
}

export async function salvarNoHistorico(r: NovaSeparacao) {
  const quando = Date.now();
  const ficha: Faixa = { ...fichaDe(r.chave, r.nome, r.duracao, r.segundos, quando), bpm: r.bpm, tom: r.tom };
  let db: IDBDatabase | null = null;
  try {
    db = await abrir();
    // a ficha vai primeiro e sozinha: se os stems não couberem, a faixa
    // continua aparecendo na lista
    const txFicha = db.transaction(FAIXAS, "readwrite");
    txFicha.objectStore(FAIXAS).put(ficha);
    await podar(txFicha.objectStore(FAIXAS), MAXIMO_FAIXAS);
    await concluir(txFicha);

    const registro: RegistroHistorico = {
      chave: r.chave,
      nome: r.nome,
      fontes: r.fontes,
      taxa: r.taxa,
      amostras: r.amostras,
      segundos: r.segundos,
      quando,
      dados: r.saidas.map((f) => f.map((c) => fp32ParaFp16(c))),
    };
    const tx = db.transaction(LOJA, "readwrite");
    const loja = tx.objectStore(LOJA);
    loja.put(registro);
    await podar(loja, MAXIMO);
    await concluir(tx);
    return true;
  } catch {
    return false; // sem espaço ou modo anônimo: segue sem histórico
  } finally {
    db?.close();
  }
}

export interface SeparacaoSalva {
  nome: string;
  fontes: string[];
  saidas: Float32Array[][];
  taxa: number;
  segundos: number;
}

export async function buscarNoHistorico(chave: string): Promise<SeparacaoSalva | null> {
  try {
    const db = await abrir();
    const r = (await pedir(db.transaction(LOJA).objectStore(LOJA).get(chave))) as RegistroHistorico | undefined;
    if (r) {
      // reabrir conta como uso: sobe pro topo da lista e escapa da poda
      const tx = db.transaction([LOJA, FAIXAS], "readwrite");
      const agora = Date.now();
      const sep = tx.objectStore(LOJA);
      const fx = tx.objectStore(FAIXAS);
      const ficha = (await pedir(fx.get(chave))) as Faixa | undefined;
      sep.put({ ...r, quando: agora });
      if (ficha) fx.put({ ...ficha, quando: agora });
      await concluir(tx);
    }
    db.close();
    if (!r) return null;
    return {
      nome: r.nome,
      fontes: r.fontes,
      taxa: r.taxa,
      segundos: r.segundos,
      saidas: r.dados.map((f) => f.map((c) => fp16ParaFp32(c))),
    };
  } catch {
    return null;
  }
}

/** As faixas já feitas, da mais recente pra mais antiga. */
export async function listarFaixas(): Promise<FaixaListada[]> {
  try {
    const db = await abrir();
    const tx = db.transaction([FAIXAS, LOJA]);
    const faixas = (await pedir(tx.objectStore(FAIXAS).getAll())) as Faixa[];
    const comStems = new Set((await pedir(tx.objectStore(LOJA).getAllKeys())) as string[]);
    db.close();
    return faixas
      .map((f) => ({ ...f, temStems: comStems.has(f.chave) }))
      .sort((a, b) => b.quando - a.quando);
  } catch {
    return [];
  }
}

/** Completa a ficha (ex.: BPM e tom de uma separação antiga). */
export async function atualizarFaixa(chave: string, parcial: Partial<Omit<Faixa, "chave">>) {
  try {
    const db = await abrir();
    const tx = db.transaction(FAIXAS, "readwrite");
    const loja = tx.objectStore(FAIXAS);
    const atual = (await pedir(loja.get(chave))) as Faixa | undefined;
    if (atual) loja.put({ ...atual, ...parcial });
    await concluir(tx);
    db.close();
  } catch {
    /* sem histórico: nada a fazer */
  }
}

/** Tira uma faixa da lista e apaga os stems dela. */
export async function apagarFaixa(chave: string) {
  try {
    const db = await abrir();
    const tx = db.transaction([FAIXAS, LOJA], "readwrite");
    tx.objectStore(FAIXAS).delete(chave);
    tx.objectStore(LOJA).delete(chave);
    await concluir(tx);
    db.close();
  } catch {
    /* nada a apagar */
  }
}

export async function limparHistorico(): Promise<void> {
  try {
    const db = await abrir();
    const tx = db.transaction([FAIXAS, LOJA], "readwrite");
    tx.objectStore(FAIXAS).clear();
    tx.objectStore(LOJA).clear();
    await concluir(tx);
    db.close();
  } catch {
    /* nada a limpar */
  }
}
