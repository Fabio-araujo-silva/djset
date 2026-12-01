# htdemucs (Demucs v4) em ONNX

Pesos do HTDemucs (Hybrid Transformer Demucs, Rouard, Massa e Défossez,
2023), da Meta, licença MIT (ver `LICENSE-DEMUCS.txt`). Exportados por
`tools/exportar_onnx.py` e conferidos por `tools/verificar_onnx.py`.

- `modelo.onnx`: o grafo, sem STFT (ela roda em TypeScript).
- `pesos.f16.NN`: pesos float32 gravados em float16, em partes de 16 MB.
  O navegador junta as partes, confere o sha256 e converte para float32.
- `manifesto.json`: formatos, fontes, tamanhos e hashes.

Fontes, na ordem de saída: drums, bass, other, vocals.
