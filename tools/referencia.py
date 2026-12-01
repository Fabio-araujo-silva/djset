"""
Gera a referência ponta a ponta: separa um trecho com o demucs oficial
(mesmos passos do `demucs.separate`, shifts=0, overlap=0.25) e grava a
entrada e as fontes em float32, pra comparar com o pipeline TypeScript.

Uso:
    python tools/referencia.py                    # trecho sintético de 20 s
    python tools/referencia.py --wav musica.wav   # ou um wav seu (44,1 kHz)
"""

import argparse
import json
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

from demucs.apply import apply_model
from demucs.pretrained import get_model

SAIDA = Path("tools/out/ref")


def sintetico(segundos: float, sr: int) -> np.ndarray:
    t = np.arange(int(segundos * sr)) / sr
    rng = np.random.default_rng(3)
    bumbo = np.zeros_like(t)
    for b in np.arange(0, segundos, 0.5):
        i = int(b * sr)
        n = min(4000, len(t) - i)
        bumbo[i : i + n] += np.sin(2 * np.pi * 55 * t[:n] * (1 + 2 * np.exp(-t[:n] * 40))) * np.exp(-t[:n] * 12)
    chimbal = rng.standard_normal(len(t)) * (np.sin(2 * np.pi * 4 * t) > 0.9) * 0.1
    baixo = 0.3 * np.sign(np.sin(2 * np.pi * 41.2 * t)) * 0.5
    voz = 0.25 * np.sin(2 * np.pi * (220 + 20 * np.sin(2 * np.pi * 5 * t)) * t) * (np.sin(2 * np.pi * 0.25 * t) > 0)
    mono = 0.6 * bumbo + chimbal + 0.4 * baixo + voz
    return np.stack([mono, 0.9 * mono + 0.05 * chimbal]).astype(np.float32)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav")
    ap.add_argument("--segundos", type=float, default=20)
    ap.add_argument("--modelo", default="htdemucs")
    args = ap.parse_args()

    torch.backends.mha.set_fastpath_enabled(False)
    modelo = get_model(args.modelo)
    sr = modelo.samplerate
    if args.wav:
        dados, taxa = sf.read(args.wav, dtype="float32", always_2d=True)
        assert taxa == sr, f"converta para {sr} Hz antes"
        wav = dados.T[:2, : int(args.segundos * sr)]
        if wav.shape[0] == 1:
            wav = np.concatenate([wav, wav])
    else:
        wav = sintetico(args.segundos, sr)

    x = torch.from_numpy(np.ascontiguousarray(wav))
    ref = x.mean(0)
    media, desvio = ref.mean(), ref.std()
    xn = (x - media) / desvio
    with torch.no_grad():
        fontes = apply_model(modelo, xn[None], shifts=0, split=True, overlap=0.25, progress=False)[0]
    fontes = fontes * desvio + media

    SAIDA.mkdir(parents=True, exist_ok=True)
    (SAIDA / "entrada.f32").write_bytes(np.ascontiguousarray(wav, dtype="<f4").tobytes())
    (SAIDA / "saida.f32").write_bytes(np.ascontiguousarray(fontes.numpy(), dtype="<f4").tobytes())
    meta = {"amostras": int(wav.shape[1]), "canais": 2, "fontes": list(modelo.sources), "taxa": sr}
    (SAIDA / "meta.json").write_text(json.dumps(meta), encoding="utf8")
    print(meta)


if __name__ == "__main__":
    main()
