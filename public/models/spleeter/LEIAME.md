# Spleeter 4stems-16kHz em ONNX (motor LEVE)

Pesos do Spleeter (Hennequin, Khlif, Voituret e Moussallam, 2020), da
Deezer, licença MIT (ver `LICENSE-SPLEETER.txt`). O `4stems-16kHz` usa os
pesos do modelo `4stems` processando até 16 kHz. Exportados por
`tools/exportar_spleeter.py`, a partir do checkpoint que
`tools/spleeter_referencia.py` baixa e lê com o Spleeter oficial.

- `modelo.onnx`: as 4 U-Nets e a máscara de razão, sem STFT (ela roda em
  TypeScript, com as convenções do `tf.signal`).
- `pesos.f16.NN`: pesos float32 gravados em float16, em partes de 16 MB.
- `manifesto.json`: formatos, fontes, tamanhos e hashes.

Entrada `mag` [1, 2, 512, 1536] (canais, frames, bins); saída `mascaras`
[4, 2, 512, 1536]. Fontes, na ordem de saída: vocals, drums, bass, other.

Conferência: o pipeline TypeScript + este ONNX bate com o Spleeter
oficial (TensorFlow) a 58–66 dB de SDR (`tests/spleeter.e2e.test.ts`).
