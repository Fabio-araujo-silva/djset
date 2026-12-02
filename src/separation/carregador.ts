import type { ManifestoBase } from "./demucs/sessao";

/**
 * Baixa o modelo (manifesto, grafo e partes dos pesos) com progresso por
 * byte, confere o sha256 de cada arquivo e guarda no Cache Storage, pra
 * segunda visita abrir offline e sem baixar de novo.
 */
const NOME_CACHE = "djset-modelo-v1";

export interface ProgressoDownload {
  baixados: number;
  total: number;
  /** true quando veio tudo do cache, sem rede. */
  doCache: boolean;
}

export interface ModeloBaixado<M extends ManifestoBase = ManifestoBase> {
  manifesto: M;
  grafo: Uint8Array;
  pesos16: Uint8Array;
}

async function sha256Hex(dados: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", dados as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function abrirCache(): Promise<Cache | null> {
  try {
    return "caches" in globalThis ? await caches.open(NOME_CACHE) : null;
  } catch {
    return null; // modo anônimo de alguns navegadores bloqueia o Cache Storage
  }
}

/** Lê o corpo de uma resposta somando os bytes em `aoLer`. */
async function lerComProgresso(resp: Response, destino: Uint8Array, aoLer: (n: number) => void) {
  if (!resp.body) {
    const b = new Uint8Array(await resp.arrayBuffer());
    destino.set(b);
    aoLer(b.byteLength);
    return b.byteLength;
  }
  const leitor = resp.body.getReader();
  let pos = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    if (pos + value.byteLength > destino.byteLength) throw new Error("arquivo do modelo maior que o esperado");
    destino.set(value, pos);
    pos += value.byteLength;
    aoLer(value.byteLength);
  }
  return pos;
}

export async function baixarModelo<M extends ManifestoBase>(
  base: string,
  aoProgresso?: (p: ProgressoDownload) => void,
  sinal?: AbortSignal,
): Promise<ModeloBaixado<M>> {
  const url = (arquivo: string) => new URL(arquivo, base).toString();
  const respManifesto = await fetch(url("manifesto.json"), { cache: "no-cache", signal: sinal });
  if (!respManifesto.ok) throw new Error(`não achei o modelo em ${base} (HTTP ${respManifesto.status})`);
  const manifesto = (await respManifesto.json()) as M;

  const arquivos = [manifesto.grafo, ...manifesto.pesos.partes];
  const total = arquivos.reduce((s, a) => s + a.bytes, 0);
  const cache = await abrirCache();
  let baixados = 0;
  let tudoDoCache = true;
  const avisar = () => aoProgresso?.({ baixados, total, doCache: tudoDoCache });

  // Cada parte é baixada direto na sua posição do buffer final: sem cópia
  // extra (são 84 MB a menos no pico de memória do worker).
  const grafo = new Uint8Array(manifesto.grafo.bytes);
  const pesos16 = new Uint8Array(manifesto.pesos.bytes);
  const destinos: Uint8Array[] = [grafo];
  let pos = 0;
  for (const p of manifesto.pesos.partes) {
    destinos.push(pesos16.subarray(pos, pos + p.bytes));
    pos += p.bytes;
  }
  if (pos !== manifesto.pesos.bytes) throw new Error("manifesto inconsistente: partes não somam o total");

  for (let i = 0; i < arquivos.length; i++) {
    const a = arquivos[i];
    const destino = destinos[i];
    sinal?.throwIfAborted();
    const chave = `${url(a.arquivo)}?sha=${a.sha256}`;
    let resp = cache ? await cache.match(chave) : undefined;
    const veioDoCache = !!resp;
    if (!resp) {
      tudoDoCache = false;
      resp = await fetch(url(a.arquivo), { signal: sinal });
      if (!resp.ok) throw new Error(`falha ao baixar ${a.arquivo} (HTTP ${resp.status})`);
    }
    const lidos = await lerComProgresso(resp, destino, (n) => {
      baixados += n;
      avisar();
    });
    if (lidos !== a.bytes) throw new Error(`${a.arquivo}: ${lidos} bytes, esperava ${a.bytes}`);
    if ((await sha256Hex(destino)) !== a.sha256) {
      if (veioDoCache && cache) await cache.delete(chave);
      throw new Error(`${a.arquivo} chegou corrompido (sha256 não confere). Tente de novo.`);
    }
    if (!veioDoCache && cache) {
      await cache.put(chave, new Response(destino as Uint8Array<ArrayBuffer>)).catch(() => {
        /* sem espaço: segue sem cache */
      });
    }
  }

  return { manifesto, grafo, pesos16 };
}

/** O modelo já está inteiro no cache? (pra mostrar "pronto offline"). */
export async function modeloEmCache(base: string): Promise<boolean> {
  const cache = await abrirCache();
  if (!cache) return false;
  try {
    const m = (await (await fetch(new URL("manifesto.json", base), { cache: "no-cache" })).json()) as ManifestoBase;
    for (const a of [m.grafo, ...m.pesos.partes]) {
      if (!(await cache.match(`${new URL(a.arquivo, base)}?sha=${a.sha256}`))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Apaga o modelo do cache (botão "liberar espaço"). */
export async function apagarModeloDoCache(): Promise<void> {
  if ("caches" in globalThis) await caches.delete(NOME_CACHE);
}
