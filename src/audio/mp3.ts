/**
 * Codificador MP3 (LAME compilado pra WebAssembly, pacote wasm-media-encoders).
 *
 * Sai em 320 kbps CBR, o MP3 de maior qualidade e o que qualquer CDJ,
 * controladora ou software de DJ lê. O pacote só é baixado quando alguém
 * exporta em MP3 (import dinâmico), e a codificação vai em blocos, cedendo
 * a vez pra tela entre eles: a música continua tocando sem engasgar.
 */
export const KBPS = 320;

/** amostras por bloco: múltiplo do quadro do MP3 (1152) */
const BLOCO = 1152 * 128;

type Codificador = Awaited<ReturnType<typeof import("wasm-media-encoders").createMp3Encoder>>;
let codificador: Promise<Codificador> | null = null;

function obterCodificador(): Promise<Codificador> {
  codificador ??= import("wasm-media-encoders").then((m) => m.createMp3Encoder());
  return codificador;
}

const ceder = () => new Promise<void>((r) => setTimeout(r, 0));

/** Evita estourar: o MP3 também é inteiro na prática (clipa acima de 0 dBFS). */
export function ganhoSeguro(canais: Float32Array[]): number {
  let pico = 0;
  for (const c of canais) for (let i = 0; i < c.length; i++) pico = Math.max(pico, Math.abs(c[i]));
  return pico > 0.989 ? 0.989 / pico : 1;
}

export async function codificarMp3(
  canais: Float32Array[],
  taxa: number,
  aoProgresso?: (fracao: number) => void,
  /** ganho aplicado antes de codificar; por padrão, o que evita estourar */
  ganho: number = ganhoSeguro(canais),
): Promise<Uint8Array<ArrayBuffer>> {
  if (canais.length < 1 || canais.length > 2) throw new Error("MP3 só aceita mono ou estéreo");
  const enc = await obterCodificador();
  enc.configure({ sampleRate: taxa, channels: canais.length as 1 | 2, bitrate: KBPS });

  const n = canais[0].length;
  const k = ganho;
  const pedacos: Uint8Array[] = [];
  let total = 0;
  const guardar = (b: Uint8Array) => {
    // o buffer devolvido é do codificador: precisa copiar
    if (b.length) {
      pedacos.push(b.slice());
      total += b.length;
    }
  };
  for (let ini = 0; ini < n; ini += BLOCO) {
    const fim = Math.min(n, ini + BLOCO);
    const bloco = canais.map((c) => {
      const parte = c.subarray(ini, fim);
      return k === 1 ? parte : parte.map((v) => v * k);
    });
    guardar(enc.encode(bloco));
    aoProgresso?.(fim / n);
    await ceder();
  }
  guardar(enc.finalize());

  const saida = new Uint8Array(total);
  let p = 0;
  for (const b of pedacos) {
    saida.set(b, p);
    p += b.length;
  }
  return saida;
}
