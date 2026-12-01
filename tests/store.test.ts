import { describe, expect, it, vi } from "vitest";
import { criarStore } from "../src/estado/store";

describe("store", () => {
  it("aplica patch parcial e avisa os assinantes", () => {
    const s = criarStore({ a: 1, b: "x" });
    const fn = vi.fn();
    s.assinar(fn);
    s.set({ a: 2 });
    expect(s.get()).toEqual({ a: 2, b: "x" });
    expect(fn).toHaveBeenCalledWith({ a: 2, b: "x" }, { a: 1, b: "x" });
  });

  it("aceita patch em função do estado atual", () => {
    const s = criarStore({ n: 1 });
    s.set((e) => ({ n: e.n + 1 }));
    expect(s.get().n).toBe(2);
  });

  it("observar só dispara quando o pedaço selecionado muda", () => {
    const s = criarStore({ a: 1, b: 1 });
    const fn = vi.fn();
    s.observar((e) => e.a, fn);
    s.set({ b: 2 });
    expect(fn).not.toHaveBeenCalled();
    s.set({ a: 5 });
    expect(fn).toHaveBeenCalledWith(5, 1);
  });

  it("cancelar a assinatura para de avisar", () => {
    const s = criarStore({ a: 1 });
    const fn = vi.fn();
    const sair = s.assinar(fn);
    sair();
    s.set({ a: 2 });
    expect(fn).not.toHaveBeenCalled();
  });
});
