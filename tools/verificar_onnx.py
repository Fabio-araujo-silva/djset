"""
Confere o ONNX exportado contra o HTDemucs original em PyTorch.

Remonta os pesos fp16 → fp32 do mesmo jeito que o navegador faz, roda o
grafo no onnxruntime e compara a saída final (ispec(spec) + wave) com o
forward do PyTorch, no mesmo segmento de áudio. Reporta o erro máximo e a
SDR de cada fonte (quanto maior, mais parecidos; acima de ~40 dB é
inaudível).

Uso:
    python tools/verificar_onnx.py --pasta public/models/htdemucs
"""

from __future__ import annotations

import argparse
import json
import shutil
import tempfile
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch

from demucs.pretrained import get_model


def remontar_fp32(pasta: Path, destino: Path, manifesto: dict) -> None:
    bruto = b"".join((pasta / p["arquivo"]).read_bytes() for p in manifesto["pesos"]["partes"])
    fp32 = np.frombuffer(bruto, dtype=np.float16).astype(np.float32)
    (destino / manifesto["pesos"]["nome"]).write_bytes(fp32.tobytes())
    shutil.copy(pasta / manifesto["grafo"]["arquivo"], destino / manifesto["grafo"]["arquivo"])


def sdr(ref: np.ndarray, est: np.ndarray) -> float:
    ruido = np.sum((ref - est) ** 2) + 1e-12
    return float(10 * np.log10(np.sum(ref**2) / ruido + 1e-12))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pasta", default="public/models/htdemucs")
    ap.add_argument("--semente", type=int, default=1)
    args = ap.parse_args()

    torch.backends.mha.set_fastpath_enabled(False)
    pasta = Path(args.pasta)
    manifesto = json.loads((pasta / "manifesto.json").read_text(encoding="utf8"))
    m = get_model(manifesto["nome"]).models[0].eval()

    # um "áudio" com estrutura (senos + ruído filtrado), não só ruído branco
    g = torch.Generator().manual_seed(args.semente)
    L = manifesto["segmento"]
    t = torch.arange(L) / manifesto["taxa"]
    tom = 0.3 * torch.sin(2 * torch.pi * 110 * t) + 0.2 * torch.sin(2 * torch.pi * 440 * t)
    batida = (torch.sin(2 * torch.pi * 2 * t) > 0.95).float() * torch.randn(L, generator=g) * 0.5
    mix = torch.stack([tom + batida, tom * 0.8 + batida])[None]

    with torch.no_grad():
        ref = m(mix)[0].numpy()
        z = m._spec(mix)
        mag = m._magnitude(z)

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        remontar_fp32(pasta, tmp, manifesto)
        sessao = ort.InferenceSession(str(tmp / manifesto["grafo"]["arquivo"]), providers=["CPUExecutionProvider"])
        spec, wave = sessao.run(None, {"mix": mix.numpy(), "mag": mag.numpy()})
        del sessao

    spec_t = torch.from_numpy(spec)
    zout = m._mask(z, spec_t)
    x = m._ispec(zout, L)
    final = (x + torch.from_numpy(wave))[0].numpy()

    print(f"erro máximo absoluto: {np.abs(final - ref).max():.2e}")
    pior = 1e9
    for i, nome in enumerate(manifesto["fontes"]):
        s = sdr(ref[i], final[i])
        pior = min(pior, s)
        print(f"  {nome:>7}: SDR ONNX(fp16→fp32) vs PyTorch = {s:6.1f} dB")
    if pior < 30:
        raise SystemExit("divergência alta demais: confira o export")
    print("ok")


if __name__ == "__main__":
    main()
