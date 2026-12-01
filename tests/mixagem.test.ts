import { describe, expect, it } from "vitest";
import { aplicarPreset, faderParaGanho, ganhoParaDb, ganhosEfetivos, type CanalMesa } from "../src/audio/mixagem";

const c = (volume = 0.8, mudo = false, solo = false): CanalMesa => ({ volume, mudo, solo });

describe("fader", () => {
  it("0 é silêncio, 0,8 é 0 dB e 1 é +6 dB", () => {
    expect(faderParaGanho(0)).toBe(0);
    expect(faderParaGanho(0.8)).toBeCloseTo(1);
    expect(ganhoParaDb(faderParaGanho(1))).toBeCloseTo(6);
  });

  it("é monotônico", () => {
    let ant = -1;
    for (let p = 0; p <= 1; p += 0.01) {
      const g = faderParaGanho(p);
      expect(g).toBeGreaterThanOrEqual(ant);
      ant = g;
    }
  });
});

describe("mute e solo", () => {
  it("sem solo, só o mute cala", () => {
    const g = ganhosEfetivos({ a: c(), b: c(0.8, true) });
    expect(g.a).toBeCloseTo(1);
    expect(g.b).toBe(0);
  });

  it("com solo, só os solados soam", () => {
    const g = ganhosEfetivos({ a: c(0.8, false, true), b: c(), d: c(0.8, false, true) });
    expect(g.a).toBeGreaterThan(0);
    expect(g.b).toBe(0);
    expect(g.d).toBeGreaterThan(0);
  });

  it("mute vence o solo, e um solo mudo não cala os outros", () => {
    const g = ganhosEfetivos({ a: c(0.8, true, true), b: c() });
    expect(g.a).toBe(0);
    expect(g.b).toBeGreaterThan(0);
  });
});

describe("presets", () => {
  const ids = ["drums", "bass", "other", "vocals"];
  const base = Object.fromEntries(ids.map((id) => [id, c(0.5)]));

  it("acapella deixa só a voz e mantém os volumes", () => {
    const m = aplicarPreset(ids, "acapella", base);
    expect(ids.filter((id) => !m[id].mudo)).toEqual(["vocals"]);
    expect(m.vocals.volume).toBe(0.5);
  });

  it("instrumental cala só a voz", () => {
    const m = aplicarPreset(ids, "instrumental", base);
    expect(ids.filter((id) => m[id].mudo)).toEqual(["vocals"]);
  });

  it("batida deixa bateria e baixo", () => {
    const m = aplicarPreset(ids, "batida", base);
    expect(ids.filter((id) => !m[id].mudo)).toEqual(["drums", "bass"]);
  });
});
