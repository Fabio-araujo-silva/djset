/**
 * Login com Google pela vitrine (fabio-araujo.vercel.app), que é quem fala
 * com o Google. O djset manda a pessoa pra lá e recebe de volta um token
 * assinado no fragmento da URL: `#fa_login=<JWT>`. Mesmo protocolo e mesma
 * chave de armazenamento do login.js da vitrine.
 *
 * Aqui o token só é lido pra mostrar nome e foto; quem confere a assinatura
 * é o servidor, a cada pedido.
 */
export const HUB = "https://fabio-araujo.vercel.app";

export interface Identidade {
  email: string;
  nome: string;
  foto: string;
  sub: string;
}

interface Corpo extends Identidade {
  exp: number;
}

/** Lê o corpo de um JWT sem conferir a assinatura. null se não der. */
export function lerToken(token: string): Corpo | null {
  try {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const d = JSON.parse(new TextDecoder().decode(bytes)) as Partial<Corpo>;
    if (typeof d.exp !== "number" || typeof d.email !== "string" || typeof d.sub !== "string") return null;
    return { exp: d.exp, email: d.email, sub: d.sub, nome: d.nome ?? "", foto: d.foto ?? "" };
  } catch {
    return null;
  }
}

/** O token ainda vale? (com folga de 1 min pro relógio do aparelho) */
export function tokenValido(token: string | null, agoraMs = Date.now()): token is string {
  const d = token ? lerToken(token) : null;
  return !!d && d.exp * 1000 > agoraMs + 60_000;
}

/** Tira o token (ou o erro) do fragmento da volta do login. */
export function lerVolta(hash: string): { token: string | null; erro: string | null } | null {
  const h = hash.replace(/^#/, "");
  if (!h.startsWith("fa_login")) return null;
  const p = new URLSearchParams(h);
  return { token: p.get("fa_login"), erro: p.get("fa_login_erro") };
}

export interface Login {
  token(): string | null;
  usuario(): Identidade | null;
  /** erro da última volta (ex.: "cancelado"), ou null */
  erro: string | null;
  entrar(op?: { trocar?: boolean }): void;
  sair(): void;
}

export function criarLogin(
  local: Pick<Location, "origin" | "href" | "hash" | "pathname" | "search"> = location,
  guarda: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage,
  ir: (url: string) => void = (url) => location.assign(url),
): Login {
  const chave = `fa_login:${local.origin}`;
  const volta = lerVolta(local.hash);
  if (volta) {
    if (volta.token && lerToken(volta.token)) {
      try {
        guarda.setItem(chave, volta.token);
      } catch {
        /* sem armazenamento: vale só até recarregar */
      }
    }
    // o token não fica na barra de endereço nem no histórico
    globalThis.history?.replaceState(null, "", local.pathname + local.search);
  }
  let naMemoria = volta?.token ?? null;

  const token = () => {
    let t: string | null = null;
    try {
      t = guarda.getItem(chave);
    } catch {
      t = naMemoria;
    }
    return tokenValido(t) ? t : null;
  };

  return {
    token,
    erro: volta?.erro ?? null,
    usuario() {
      const t = token();
      const d = t ? lerToken(t) : null;
      return d ? { email: d.email, nome: d.nome, foto: d.foto, sub: d.sub } : null;
    },
    entrar(op) {
      const aqui = local.href.split("#")[0];
      ir(`${HUB}/api/entrar?${op?.trocar ? "trocar=1&" : ""}volta=${encodeURIComponent(aqui)}`);
    },
    sair() {
      naMemoria = null;
      try {
        guarda.removeItem(chave);
      } catch {
        /* nada pra apagar */
      }
    },
  };
}
