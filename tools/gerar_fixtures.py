"""
Gera fixtures pequenas para os testes de paridade do TypeScript com o
HTDemucs em PyTorch: entrada de áudio, saída do _spec/_magnitude e a ida
de volta pelo _ispec. Grava float32 little-endian em tests/fixtures/.

Uso:
    python tools/gerar_fixtures.py
"""

import json
from pathlib import Path

import numpy as np
import torch

from demucs.htdemucs import HTDemucs

SAIDA = Path("tests/fixtures")


def main():
    SAIDA.mkdir(parents=True, exist_ok=True)
    # Só _spec/_ispec importam aqui, então um HTDemucs sem pesos basta.
    m = HTDemucs(sources=["a", "b", "c", "d"], samplerate=44100, segment=1)
    L = 12345
    g = torch.Generator().manual_seed(7)
    t = torch.arange(L) / 44100
    x = torch.stack(
        [
            0.4 * torch.sin(2 * torch.pi * 220 * t) + 0.1 * torch.randn(L, generator=g),
            0.3 * torch.sin(2 * torch.pi * 330 * t) + 0.1 * torch.randn(L, generator=g),
        ]
    )[None]
    z = m._spec(x)
    mag = m._magnitude(z)  # [1, 4, 2048, T]

    zr = torch.randn(1, 1, 2048, z.shape[-1], generator=g)
    zi = torch.randn(1, 1, 2048, z.shape[-1], generator=g)
    y = m._ispec(torch.complex(zr, zi), L)  # [1, 1, L]

    arquivos = {
        "spec_entrada.f32": x[0].numpy(),
        "spec_saida.f32": mag[0].numpy(),
        "ispec_re.f32": zr[0, 0].numpy(),
        "ispec_im.f32": zi[0, 0].numpy(),
        "ispec_saida.f32": y[0, 0].numpy(),
    }
    for nome, arr in arquivos.items():
        (SAIDA / nome).write_bytes(np.ascontiguousarray(arr, dtype="<f4").tobytes())
    meta = {"L": L, "bins": 2048, "frames": int(z.shape[-1]), "canais": 2}
    (SAIDA / "spec.json").write_text(json.dumps(meta, indent=2), encoding="utf8")
    print(meta)


if __name__ == "__main__":
    main()
