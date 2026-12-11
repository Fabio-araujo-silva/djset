import { describe, expect, it, vi } from "vitest";
import { criarLogin, HUB, lerToken, lerVolta, tokenValido } from "../src/conta/login";

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (corpo: Record<string, unknown>) => `${b64({ alg: "EdDSA" })}.${b64(corpo)}.assinatura`;
const daqui1h = () => Math.floor(Date.now() / 1000) + 3600;
const ana = () => token({ sub: "google:1", email: "ana@exemplo.com", nome: "Ana Súarez", foto: "https://f/1", exp: daqui1h() });

function guarda(inicial: Record<string, string> = {}) {
  const dados = new Map(Object.entries(inicial));
  return {
    dados,
    getItem: (k: string) => dados.get(k) ?? null,
    setItem: (k: string, v: string) => void dados.set(k, v),
    removeItem: (k: string) => void dados.delete(k),
  };
}
const local = (hash = "") => ({ origin: "https://djset.exemplo", href: `https://djset.exemplo/app?x=1${hash}`, hash, pathname: "/app", search: "?x=1" });

describe("token do login", () => {
  it("lê o corpo, com acento no nome", () => {
    expect(lerToken(ana())).toMatchObject({ email: "ana@exemplo.com", nome: "Ana Súarez", sub: "google:1" });
  });
  it("devolve null pra lixo ou token sem identidade", () => {
    expect(lerToken("abc")).toBeNull();
    expect(lerToken(token({ exp: daqui1h() }))).toBeNull();
  });
  it("vencido não vale", () => {
    expect(tokenValido(token({ sub: "s", email: "e@e", exp: Math.floor(Date.now() / 1000) - 5 }))).toBe(false);
    expect(tokenValido(ana())).toBe(true);
    expect(tokenValido(null)).toBe(false);
  });
});

describe("volta do login", () => {
  it("só reconhece o fragmento do login", () => {
    expect(lerVolta("#outra-coisa")).toBeNull();
    expect(lerVolta("#fa_login=abc")).toEqual({ token: "abc", erro: null });
    expect(lerVolta("#fa_login_erro=cancelado")).toEqual({ token: null, erro: "cancelado" });
  });

  it("guarda o token na chave da vitrine e limpa a barra de endereço", () => {
    const g = guarda();
    const trocar = vi.fn();
    vi.stubGlobal("history", { replaceState: trocar });
    const t = ana();
    const login = criarLogin(local(`#fa_login=${t}`), g);
    expect(g.dados.get("fa_login:https://djset.exemplo")).toBe(t);
    expect(trocar).toHaveBeenCalledWith(null, "", "/app?x=1");
    expect(login.usuario()?.email).toBe("ana@exemplo.com");
    expect(login.token()).toBe(t);
    vi.unstubAllGlobals();
  });

  it("não guarda token que não dá pra ler", () => {
    const g = guarda();
    vi.stubGlobal("history", { replaceState: vi.fn() });
    const login = criarLogin(local("#fa_login=lixo"), g);
    expect(g.dados.size).toBe(0);
    expect(login.usuario()).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("entrar e sair", () => {
  it("sem token guardado está fora", () => {
    expect(criarLogin(local(), guarda()).usuario()).toBeNull();
  });
  it("token vencido guardado não conta", () => {
    const velho = token({ sub: "s", email: "e@e", exp: 10 });
    expect(criarLogin(local(), guarda({ "fa_login:https://djset.exemplo": velho })).token()).toBeNull();
  });
  it("entrar manda pra vitrine com o endereço de volta, sem o fragmento", () => {
    const ir = vi.fn();
    criarLogin(local(), guarda(), ir).entrar();
    expect(ir).toHaveBeenCalledWith(`${HUB}/api/entrar?volta=${encodeURIComponent("https://djset.exemplo/app?x=1")}`);
    criarLogin(local(), guarda(), ir).entrar({ trocar: true });
    expect(ir.mock.calls[1][0]).toContain("trocar=1&volta=");
  });
  it("sair esquece o token", () => {
    const g = guarda({ "fa_login:https://djset.exemplo": ana() });
    const login = criarLogin(local(), g);
    expect(login.usuario()).not.toBeNull();
    login.sair();
    expect(login.usuario()).toBeNull();
    expect(g.dados.size).toBe(0);
  });
});
