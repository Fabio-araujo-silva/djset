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

  it("nomeia em português com o formato", async () => {
    expect((await exportar(s, "vocals", "faixa", "wav")).nome).toBe("faixa - voz.wav");
    expect((await exportar(s, "acapella", "faixa", "mp3")).nome).toBe("faixa - acapella.mp3");
    expect((await exportar(s, "todos", "faixa", "wav")).nome).toBe("faixa - stems WAV.zip");
  });

  it("WAV sai em 24 bits com o áudio da voz", async () => {
    const { blob } = await exportar(s, "acapella", "x", "wav");
    const { canais, bits } = lerWav(await blob.arrayBuffer());
    expect(bits).toBe(24);
    expect(canais[0][0]).toBeCloseTo(0.25, 5);
  });

  it("MP3 sai com quadros MPEG-1 Layer III a 320 kbps", async () => {
    const n = 44100;
    const tom = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100));
    const longo: StemsParaExportar = { fontes: ["vocals"], saidas: [[tom, tom]], taxa: 44100 };
    const { blob } = await exportar(longo, "acapella", "x", "mp3");
    const b = new Uint8Array(await blob.arrayBuffer());
    expect(blob.type).toBe("audio/mpeg");
    // cabeçalho de quadro: sync 0xFFF, MPEG-1, Layer III; índice de bitrate 14 = 320 kbps
    const i = b.findIndex((v, k) => v === 0xff && (b[k + 1] & 0xfe) === 0xfa);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(b[i + 2] >> 4).toBe(14);
    // 1 s a 320 kbps ≈ 40 kB
    expect(b.length).toBeGreaterThan(35_000);
    expect(b.length).toBeLessThan(50_000);
  });

  it("stem desconhecido dá erro claro", async () => {
    await expect(exportar(s, "piano", "x", "wav")).rejects.toThrow(/desconhecido/);
  });
});
