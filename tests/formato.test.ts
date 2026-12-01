import { describe, expect, it } from "vitest";
import { bytes, restante, semExtensao, tempo } from "../src/ui/formato";

describe("formatos do visor", () => {
  it("tempo", () => {
    expect(tempo(83.44)).toBe("01:23.4");
    expect(tempo(5)).toBe("00:05.0");
    expect(tempo(605, false)).toBe("10:05");
    expect(tempo(-1)).toBe("00:00.0");
    expect(tempo(NaN)).toBe("00:00.0");
  });

  it("tempo restante", () => {
    expect(restante(null)).toBe("CALCULANDO...");
    expect(restante(42)).toBe("~40 S");
    expect(restante(2)).toBe("~5 S");
    expect(restante(200)).toBe("~3 MIN");
    expect(restante(89 * 60)).toBe("~89 MIN");
    expect(restante(130 * 60)).toBe("~2H10");
  });

  it("bytes", () => {
    expect(bytes(87_654_321)).toBe("83,6 MB");
    expect(bytes(2048)).toBe("2 KB");
  });

  it("nome sem extensão", () => {
    expect(semExtensao("minha.musica.mp3")).toBe("minha.musica");
    expect(semExtensao(".oculto")).toBe(".oculto");
  });
});
