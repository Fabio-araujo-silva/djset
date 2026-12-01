"""
Exporta o HTDemucs (Demucs v4, Meta, MIT) para ONNX rodar no navegador.

O torch.onnx não exporta STFT complexa, então a STFT/iSTFT ficam de fora
(implementadas em TypeScript em src/dsp e src/separation/demucs/spec.ts).
O grafo exportado recebe:

    mix  [1, 2, L]           áudio do segmento (já normalizado globalmente)
    mag  [1, 4, 2048, T]     espectro do _spec com real/imag como canais (cac)

e devolve:

    spec [1, S, 4, 2048, T]  espectro de cada fonte (real/imag como canais)
    wave [1, S, 2, L]        ramo de tempo de cada fonte

A saída final de cada fonte é ispec(spec) + wave, como no forward original.

Os pesos float32 vão para um arquivo externo gravado em float16 (metade do
download). O navegador converte de volta para float32 antes de abrir a
sessão; por isso os offsets no grafo são os de float32 (o dobro).

Uso:
    python tools/exportar_onnx.py --modelo htdemucs --saida public/models/htdemucs
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import onnx
import torch
from einops import rearrange
from onnx import numpy_helper
from torch import nn

from demucs.htdemucs import HTDemucs
from demucs.pretrained import get_model


class NucleoHTDemucs(nn.Module):
    """O forward do HTDemucs sem _spec, _magnitude, _mask e _ispec."""

    def __init__(self, m: HTDemucs):
        super().__init__()
        self.m = m

    def forward(self, mix: torch.Tensor, mag: torch.Tensor):
        m = self.m
        x = mag
        B, C, Fq, T = x.shape

        mean = x.mean(dim=(1, 2, 3), keepdim=True)
        std = x.std(dim=(1, 2, 3), keepdim=True)
        x = (x - mean) / (1e-5 + std)

        xt = mix
        meant = xt.mean(dim=(1, 2), keepdim=True)
        stdt = xt.std(dim=(1, 2), keepdim=True)
        xt = (xt - meant) / (1e-5 + stdt)

        saved, saved_t, lengths, lengths_t = [], [], [], []
        for idx, encode in enumerate(m.encoder):
            lengths.append(x.shape[-1])
            inject = None
            if idx < len(m.tencoder):
                lengths_t.append(xt.shape[-1])
                tenc = m.tencoder[idx]
                xt = tenc(xt)
                if not tenc.empty:
                    saved_t.append(xt)
                else:
                    inject = xt
            x = encode(x, inject)
            if idx == 0 and m.freq_emb is not None:
                frs = torch.arange(x.shape[-2], device=x.device)
                emb = m.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                x = x + m.freq_emb_scale * emb
            saved.append(x)

        if m.crosstransformer:
            if m.bottom_channels:
                b, c, f, t = x.shape
                x = rearrange(x, "b c f t-> b c (f t)")
                x = m.channel_upsampler(x)
                x = rearrange(x, "b c (f t)-> b c f t", f=f)
                xt = m.channel_upsampler_t(xt)
            x, xt = m.crosstransformer(x, xt)
            if m.bottom_channels:
                x = rearrange(x, "b c f t-> b c (f t)")
                x = m.channel_downsampler(x)
                x = rearrange(x, "b c (f t)-> b c f t", f=f)
                xt = m.channel_downsampler_t(xt)

        for idx, decode in enumerate(m.decoder):
            skip = saved.pop(-1)
            x, pre = decode(x, skip, lengths.pop(-1))
            offset = m.depth - len(m.tdecoder)
            if idx >= offset:
                tdec = m.tdecoder[idx - offset]
                length_t = lengths_t.pop(-1)
                if tdec.empty:
                    pre = pre[:, :, 0]
                    xt, _ = tdec(pre, None, length_t)
                else:
                    skip = saved_t.pop(-1)
                    xt, _ = tdec(xt, skip, length_t)

        S = len(m.sources)
        x = x.view(B, S, -1, Fq, T)
        x = x * std[:, None] + mean[:, None]
        xt = xt.view(B, S, -1, mix.shape[-1])
        xt = xt * stdt[:, None] + meant[:, None]
        return x, xt


def carregar(nome: str) -> HTDemucs:
    bag = get_model(nome)
    modelos = getattr(bag, "models", [bag])
    if len(modelos) != 1:
        raise SystemExit(f"{nome} é um bag com {len(modelos)} modelos; exporte um por vez")
    m = modelos[0]
    if not isinstance(m, HTDemucs):
        raise SystemExit(f"{nome} não é HTDemucs ({type(m).__name__})")
    return m.eval()


def entradas_exemplo(m: HTDemucs, semente: int = 0):
    L = int(m.segment * m.samplerate)
    g = torch.Generator().manual_seed(semente)
    mix = torch.randn(1, m.audio_channels, L, generator=g) * 0.3
    z = m._spec(mix)
    mag = m._magnitude(z)
    return mix, mag


def gravar_pesos_fp16(modelo: onnx.ModelProto, pasta: Path, nome_dados: str, limite: int = 1024):
    """Move initializers float32 grandes pra um arquivo externo em float16.

    Os offsets/tamanhos gravados no grafo são os de float32 (o dobro dos de
    float16), porque o navegador converte o arquivo inteiro de volta antes
    de abrir a sessão.
    """
    caminho = pasta / nome_dados
    offset16 = 0
    with open(caminho, "wb") as f:
        for init in modelo.graph.initializer:
            if init.data_type != onnx.TensorProto.FLOAT:
                continue
            arr = numpy_helper.to_array(init)
            if arr.size < limite:
                continue
            dados16 = arr.astype(np.float16).tobytes()
            f.write(dados16)
            init.ClearField("raw_data")
            init.ClearField("float_data")
            init.data_location = onnx.TensorProto.EXTERNAL
            del init.external_data[:]
            for k, v in (
                ("location", nome_dados),
                ("offset", str(offset16 * 2)),
                ("length", str(len(dados16) * 2)),
            ):
                e = init.external_data.add()
                e.key, e.value = k, v
            offset16 += len(dados16)
    return caminho, offset16


def fatiar(caminho: Path, tamanho_parte: int):
    partes = []
    with open(caminho, "rb") as f:
        i = 0
        while True:
            bloco = f.read(tamanho_parte)
            if not bloco:
                break
            nome = f"{caminho.name}.{i:02d}"
            (caminho.parent / nome).write_bytes(bloco)
            partes.append({"arquivo": nome, "bytes": len(bloco), "sha256": hashlib.sha256(bloco).hexdigest()})
            i += 1
    caminho.unlink()
    return partes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--modelo", default="htdemucs")
    ap.add_argument("--saida", default="public/models/htdemucs")
    ap.add_argument("--opset", type=int, default=17)
    ap.add_argument("--parte-mb", type=float, default=16)
    args = ap.parse_args()

    # O fast path do nn.MultiheadAttention em eval vira um operador nativo
    # (_native_multi_head_attention) que o exportador não conhece.
    torch.backends.mha.set_fastpath_enabled(False)

    pasta = Path(args.saida)
    pasta.mkdir(parents=True, exist_ok=True)
    m = carregar(args.modelo)
    nucleo = NucleoHTDemucs(m).eval()
    mix, mag = entradas_exemplo(m)
    L = mix.shape[-1]
    T = mag.shape[-1]
    print(f"{args.modelo}: fontes={m.sources} sr={m.samplerate} L={L} T={T}")

    bruto = pasta / "bruto.onnx"
    with torch.no_grad():
        torch.onnx.export(
            nucleo,
            (mix, mag),
            str(bruto),
            input_names=["mix", "mag"],
            output_names=["spec", "wave"],
            opset_version=args.opset,
            do_constant_folding=True,
        )

    modelo = onnx.load(str(bruto))
    nome_grafo = "modelo.onnx"
    nome_dados = "pesos.f16"
    dados, bytes16 = gravar_pesos_fp16(modelo, pasta, nome_dados)
    onnx.save(modelo, str(pasta / nome_grafo))
    bruto.unlink()
    partes = fatiar(dados, int(args.parte_mb * 1024 * 1024))

    grafo_bytes = (pasta / nome_grafo).read_bytes()
    manifesto = {
        "nome": args.modelo,
        "fontes": list(m.sources),
        "taxa": m.samplerate,
        "canais": m.audio_channels,
        "segmento": L,
        "frames": T,
        "bins": int(mag.shape[-2]),
        "nfft": m.nfft,
        "hop": m.hop_length,
        "grafo": {"arquivo": nome_grafo, "bytes": len(grafo_bytes), "sha256": hashlib.sha256(grafo_bytes).hexdigest()},
        "pesos": {"nome": nome_dados, "formato": "float16", "bytes": bytes16, "partes": partes},
        "licenca": "MIT (Demucs, Meta Platforms)",
    }
    (pasta / "manifesto.json").write_text(json.dumps(manifesto, indent=2, ensure_ascii=False), encoding="utf8")
    print(f"ok: grafo {len(grafo_bytes)/1e6:.1f} MB, pesos fp16 {bytes16/1e6:.1f} MB em {len(partes)} partes")


if __name__ == "__main__":
    main()
