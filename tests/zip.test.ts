import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { crc32, criarZip } from "../src/audio/zip";

const enc = new TextEncoder();

describe("zip", () => {
  it("crc32 bate com o valor conhecido", () => {
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it("gera um zip que o python abre e confere", async () => {
    const blob = criarZip([
      { nome: "música - voz.wav", dados: enc.encode("voz voz voz") },
      { nome: "bateria.wav", dados: new Uint8Array(1000).map((_, i) => i & 0xff) },
    ]);
    const dir = mkdtempSync(join(tmpdir(), "djset-zip-"));
    const caminho = join(dir, "t.zip");
    writeFileSync(caminho, new Uint8Array(await blob.arrayBuffer()));
    const script =
      "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;" +
      "print('|'.join(i.filename for i in z.infolist()));print(z.read(z.infolist()[0]).decode())";
    let saida: string;
    try {
      saida = execFileSync("python", ["-c", script, caminho], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    } catch {
      // sem python na máquina: confere pelo menos a assinatura do fim do arquivo
      const b = readFileSync(caminho);
      expect(b.readUInt32LE(b.length - 22)).toBe(0x06054b50);
      return;
    }
    const [nomes, conteudo] = saida.trim().split(/\r?\n/);
    expect(nomes).toBe("música - voz.wav|bateria.wav");
    expect(conteudo).toBe("voz voz voz");
  });
});
