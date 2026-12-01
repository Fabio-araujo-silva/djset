import { describe, expect, it } from "vitest";
import { exportar, protegerPico, somarStems, type StemsParaExportar } from "../src/audio/exportar";
import { lerWav } from "../src/audio/wav";

const um = (v: number) => [Float32Array.from([v, v]), Float32Array.from([v, -v])];
const s: StemsParaExportar = {
  fontes: ["drums", "bass", "other", "vocals"],
  saidas: [um(0.1), um(0.2), um(0.3), um(0.25)],
  taxa: 44100,
};

describe("exportação", () => {
  it("instrumental é a soma de tudo menos a voz", () => {
    const [l, r] = somarStems(s, ["drums", "bass", "other"]);
    expect(l[0]).toBeCloseTo(0.6);
    expect(r[1]).toBeCloseTo(-0.6);
  });

  it("protegerPico reduz só quando passa de 0 dBFS e não mexe em float", () => {
    const alto = [Float32Array.from([2, -1])];
    expect(protegerPico(alto, 24)[0][0]).toBeCloseTo(0.999);
    expect(protegerPico(alto, 24)[0][1]).toBeCloseTo(-0.4995);
    expect(protegerPico(alto, 32)).toBe(alto);
    const baixo = [Float32Array.from([0.5])];
    expect(protegerPico(baixo, 16)).toBe(baixo);
  });

  it("nomeia em português com a profundidade", async () => {
    expect(exportar(s, "vocals", "faixa", 24).nome).toBe("faixa - voz (24bit).wav");
    expect(exportar(s, "acapella", "faixa", 32).nome).toBe("faixa - acapella (32f).wav");
    expect(exportar(s, "todos", "faixa", 16).nome).toBe("faixa - stems (16bit).zip");
  });

  it("acapella sai com o áudio da voz", async () => {
    const { blob } = exportar(s, "acapella", "x", 32);
    const { canais } = lerWav(await blob.arrayBuffer());
    expect(canais[0][0]).toBeCloseTo(0.25);
  });

  it("stem desconhecido dá erro claro", () => {
    expect(() => exportar(s, "piano", "x", 24)).toThrow(/desconhecido/);
  });
});
