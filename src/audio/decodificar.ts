/**
 * Abre qualquer arquivo de áudio que o navegador entenda (mp3, wav, flac,
 * ogg, m4a/aac, opus...) e devolve estéreo na taxa pedida.
 *
 * A reamostragem e o downmix ficam com o OfflineAudioContext do próprio
 * navegador, que usa um resampler de boa qualidade e é rápido.
 */
export interface AudioDecodificado {
  canais: [Float32Array, Float32Array];
  taxa: number;
  duracao: number;
  /** Taxa e canais do arquivo original, só pra mostrar no visor. */
  original: { taxa: number; canais: number };
}

export async function decodificarArquivo(
  dados: ArrayBuffer,
  taxa = 44100,
): Promise<AudioDecodificado> {
  // decodeAudioData precisa de um contexto; um offline de 1 amostra serve.
  const ctxDecod = new OfflineAudioContext(2, 1, taxa);
  let buffer: AudioBuffer;
  try {
    buffer = await ctxDecod.decodeAudioData(dados.slice(0));
  } catch {
    throw new Error("Não consegui ler esse arquivo de áudio. Tente MP3, WAV, FLAC, OGG ou M4A.");
  }

  const original = { taxa: buffer.sampleRate, canais: buffer.numberOfChannels };
  let estereo: AudioBuffer = buffer;
  // O Chrome já decodifica na taxa do contexto, mas outros navegadores não;
  // e áudio mono ou multicanal precisa virar estéreo.
  if (buffer.sampleRate !== taxa || buffer.numberOfChannels !== 2) {
    const n = Math.ceil(buffer.duration * taxa);
    const ctx = new OfflineAudioContext(2, n, taxa);
    const fonte = ctx.createBufferSource();
    fonte.buffer = buffer;
    fonte.connect(ctx.destination);
    fonte.start();
    estereo = await ctx.startRendering();
  }

  const canais: [Float32Array, Float32Array] = [
    estereo.getChannelData(0).slice(),
    estereo.getChannelData(1).slice(),
  ];
  return { canais, taxa, duracao: canais[0].length / taxa, original };
}

/** Lê um File como ArrayBuffer (com mensagem clara se for grande demais). */
export async function lerArquivo(arquivo: File, limiteMB = 400): Promise<ArrayBuffer> {
  if (arquivo.size > limiteMB * 1024 * 1024) {
    throw new Error(`Arquivo grande demais (${(arquivo.size / 1e6).toFixed(0)} MB). O limite é ${limiteMB} MB.`);
  }
  return arquivo.arrayBuffer();
}
