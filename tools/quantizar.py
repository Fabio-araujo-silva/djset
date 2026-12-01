"""
Experimento: quantização dinâmica int8 do HTDemucs ONNX.

Remonta o modelo float32 a partir das partes fp16, quantiza as operações
escolhidas para int8 (pesos em 8 bits, ativações quantizadas em tempo de
execução) e compara velocidade e qualidade com o float32 no onnxruntime.

Uso:
    python tools/quantizar.py --ops MatMul            # só o transformer
    python tools/quantizar.py --ops MatMul,Conv       # tudo
"""

import argparse
import json
import time
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from onnxruntime.quantization import QuantType, quantize_dynamic

PASTA = Path("public/models/htdemucs")
SAIDA = Path("tools/out/quant")


def remontar_fp32() -> Path:
    m = json.loads((PASTA / "manifesto.json").read_text(encoding="utf8"))
    SAIDA.mkdir(parents=True, exist_ok=True)
    bruto = b"".join((PASTA / p["arquivo"]).read_bytes() for p in m["pesos"]["partes"])
    (SAIDA / m["pesos"]["nome"]).write_bytes(np.frombuffer(bruto, np.float16).astype(np.float32).tobytes())
    modelo = onnx.load(str(PASTA / m["grafo"]["arquivo"]), load_external_data=False)
    onnx.load_external_data_for_model(modelo, str(SAIDA))
    destino = SAIDA / "fp32.onnx"
    onnx.save(modelo, str(destino))  # tudo embutido (< 2 GB)
    return destino


def sdr(ref, est):
    return 10 * np.log10(np.sum(ref**2) / (np.sum((ref - est) ** 2) + 1e-12))


def medir(caminho: Path, feeds, threads: int, vezes: int = 2):
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = threads
    s = ort.InferenceSession(str(caminho), opts, providers=["CPUExecutionProvider"])
    s.run(None, feeds)  # aquecimento
    t0 = time.perf_counter()
    for _ in range(vezes):
        out = s.run(None, feeds)
    return (time.perf_counter() - t0) / vezes, out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ops", default="MatMul")
    ap.add_argument("--threads", type=int, default=4)
    args = ap.parse_args()

    fp32 = remontar_fp32()
    ops = args.ops.split(",")
    q = SAIDA / f"int8-{'-'.join(ops).lower()}.onnx"
    quantize_dynamic(str(fp32), str(q), weight_type=QuantType.QInt8, op_types_to_quantize=ops, per_channel=True)
    print(f"tamanho: fp32 {fp32.stat().st_size/1e6:.0f} MB, int8 {q.stat().st_size/1e6:.0f} MB")

    rng = np.random.default_rng(0)
    m = json.loads((PASTA / "manifesto.json").read_text(encoding="utf8"))
    L, T = m["segmento"], m["frames"]
    t = np.arange(L) / 44100
    sinal = (0.3 * np.sin(2 * np.pi * 110 * t) + 0.1 * rng.standard_normal(L)).astype(np.float32)
    mix = np.stack([sinal, sinal])[None]
    mag = (rng.standard_normal((1, 4, 2048, T)) * 0.5).astype(np.float32)
    feeds = {"mix": mix, "mag": mag}

    t32, o32 = medir(fp32, feeds, args.threads)
    t8, o8 = medir(q, feeds, args.threads)
    print(f"tempo por segmento ({args.threads} threads): fp32 {t32:.1f} s, int8 {t8:.1f} s ({t32/t8:.2f}x)")
    for nome, a, b in (("spec", o32[0], o8[0]), ("wave", o32[1], o8[1])):
        print(f"  {nome}: SDR int8 vs fp32 = {sdr(a, b):.1f} dB")


if __name__ == "__main__":
    main()
