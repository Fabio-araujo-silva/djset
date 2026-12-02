"""
Exporta o Spleeter 4stems-16kHz (Deezer, MIT) para ONNX, pro motor LEVE.

O Spleeter é bem mais simples que o Demucs: uma U-Net convolucional por
instrumento, olhando só a magnitude do espectrograma (STFT de 4096 pontos,
passo 1024, 512 frames por bloco, bins até 16 kHz). Cada U-Net devolve uma
estimativa de magnitude; a razão entre os quadrados vira a máscara de cada
fonte. É umas 10x mais leve que o Demucs na CPU, e separa pior.

O grafo leva só as redes e a máscara (entrada mag [1, 2, 512, 1536], saída
mascaras [4, 2, 512, 1536]). STFT, blocos e iSTFT ficam no TypeScript,
como no Demucs.

Pré-requisito: tools/spleeter_referencia.py (no ambiente do Spleeter) já
gravou os pesos em tools/out/ref-spleeter/pesos.npz. Este script roda no
ambiente principal (torch) e:

  1. monta as 4 U-Nets em PyTorch com os pesos do checkpoint;
  2. refaz o pipeline inteiro em numpy e compara com a saída do Spleeter
     oficial (tem que bater, senão alguma convenção ficou errada);
  3. exporta o ONNX com pesos em float16 fatiados, igual ao do Demucs.

    python tools/exportar_spleeter.py
"""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import onnx
import torch
import torch.nn.functional as F
from torch import nn

from exportar_onnx import fatiar, gravar_pesos_fp16

RAIZ = Path(__file__).resolve().parent
REF = RAIZ / "out" / "ref-spleeter"
REF_DEMUCS = RAIZ / "out" / "ref"

FONTES = ["vocals", "drums", "bass", "other"]
NFFT, HOP, T, FB = 4096, 1024, 512, 1536
EPS = 1e-10
BN_EPS = 1e-3  # padrão do BatchNormalization do Keras


class UNet(nn.Module):
    """apply_unet do Spleeter, com o padding "same" do TensorFlow à mão.

    Conv 5x5 passo 2 em entrada par: o TF põe 1 de padding antes e 2 depois.
    Na transposta, a saída "cheia" tem 2n+3 e o TF corta 1 no começo.
    """

    filtros = [16, 32, 64, 128, 256, 512]

    def __init__(self):
        super().__init__()
        ent = [2] + self.filtros[:-1]
        self.conv = nn.ModuleList(nn.Conv2d(i, o, 5, stride=2) for i, o in zip(ent, self.filtros))
        self.bn_enc = nn.ModuleList(nn.BatchNorm2d(o, eps=BN_EPS) for o in self.filtros)
        # transpostas: 512->256, 512->128, 256->64, 128->32, 64->16, 32->1
        dec = [(512, 256), (512, 128), (256, 64), (128, 32), (64, 16), (32, 1)]
        self.deconv = nn.ModuleList(nn.ConvTranspose2d(i, o, 5, stride=2) for i, o in dec)
        self.bn_dec = nn.ModuleList(nn.BatchNorm2d(o, eps=BN_EPS) for _, o in dec)
        self.final = nn.Conv2d(1, 2, 4, dilation=2)

    def forward(self, x):  # x [B, 2, T, F]
        entrada = x
        convs = []
        h = x
        for conv, bn in zip(self.conv, self.bn_enc):
            c = conv(F.pad(h, (1, 2, 1, 2)))
            convs.append(c)
            h = F.elu(bn(c))
        # o decoder parte do conv6 SEM bn/ativação (igual ao original)
        h = convs[5]
        for k, (deconv, bn) in enumerate(zip(self.deconv, self.bn_dec)):
            n_t, n_f = h.shape[-2], h.shape[-1]
            u = deconv(h)[..., 1 : 1 + 2 * n_t, 1 : 1 + 2 * n_f]
            u = bn(F.elu(u))
            if k < 5:
                h = torch.cat([convs[4 - k], u], dim=1)
            else:
                h = u
        m = torch.sigmoid(self.final(F.pad(h, (3, 3, 3, 3))))
        return m * entrada


class NucleoSpleeter(nn.Module):
    def __init__(self, redes):
        super().__init__()
        self.redes = nn.ModuleList(redes)

    def forward(self, mag):  # [1, 2, T, F]
        saidas = torch.stack([r(mag) for r in self.redes])  # [4, 1, 2, T, F]
        quad = saidas**2
        soma = quad.sum(0, keepdim=True) + EPS
        mascaras = (quad + EPS / len(self.redes)) / soma
        return mascaras[:, 0]  # [4, 2, T, F]


def carregar_redes(caminho: Path):
    p = np.load(caminho)
    redes = []
    for i in range(len(FONTES)):
        r = UNet()
        sd = {}

        def conv(nome_tf, alvo, transposta=False):
            k = p[f"{nome_tf}/kernel"]
            # conv: [kh, kw, in, out] -> [out, in, kh, kw]
            # transposta: [kh, kw, out, in] -> [in, out, kh, kw]
            sd[f"{alvo}.weight"] = torch.from_numpy(k.transpose(3, 2, 0, 1).copy())
            sd[f"{alvo}.bias"] = torch.from_numpy(p[f"{nome_tf}/bias"])

        def bn(nome_tf, alvo):
            sd[f"{alvo}.weight"] = torch.from_numpy(p[f"{nome_tf}/gamma"])
            sd[f"{alvo}.bias"] = torch.from_numpy(p[f"{nome_tf}/beta"])
            sd[f"{alvo}.running_mean"] = torch.from_numpy(p[f"{nome_tf}/moving_mean"])
            sd[f"{alvo}.running_var"] = torch.from_numpy(p[f"{nome_tf}/moving_variance"])
            sd[f"{alvo}.num_batches_tracked"] = torch.tensor(0)

        def nome(base, k):
            return base if k == 0 else f"{base}_{k}"

        # cada U-Net cria 7 conv2d, 6 conv2d_transpose e 12 batch_normalization,
        # na ordem do código, uma rede depois da outra
        for j in range(6):
            conv(nome("conv2d", 7 * i + j), f"conv.{j}")
            bn(nome("batch_normalization", 12 * i + j), f"bn_enc.{j}")
            conv(nome("conv2d_transpose", 6 * i + j), f"deconv.{j}", transposta=True)
            bn(nome("batch_normalization", 12 * i + 6 + j), f"bn_dec.{j}")
        conv(nome("conv2d", 7 * i + 6), "final")
        r.load_state_dict(sd)
        redes.append(r.eval())
    return redes


# ---------- pipeline em numpy, com as convenções do tf.signal ----------
JANELA = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(NFFT) / NFFT)).astype(np.float64)


def stft_tf(x):
    """tf.signal.stft(pad_end=True): frames em k*HOP, ceil(n/HOP) frames."""
    n = len(x)
    nf = -(-n // HOP)
    xp = np.concatenate([x, np.zeros((nf - 1) * HOP + NFFT - n)])
    frames = np.stack([xp[k * HOP : k * HOP + NFFT] * JANELA for k in range(nf)])
    return np.fft.rfft(frames, axis=1)  # [nf, 2049]


def istft_tf(z):
    nf = z.shape[0]
    y = np.zeros((nf - 1) * HOP + NFFT)
    q = np.fft.irfft(z, n=NFFT, axis=1) * JANELA
    for k in range(nf):
        y[k * HOP : k * HOP + NFFT] += q[k]
    return y


def separar_numpy(nucleo, canais):
    n = canais.shape[1]
    # o Spleeter põe um frame de zeros na frente
    pad = np.concatenate([np.zeros((2, NFFT)), canais], axis=1)
    Z = np.stack([stft_tf(c) for c in pad])  # [2, nf, 2049]
    nf = Z.shape[1]
    blocos = -(-nf // T)
    mag = np.zeros((2, blocos * T, FB), dtype=np.float32)
    mag[:, :nf] = np.abs(Z[:, :, :FB])
    masc = np.zeros((4, 2, blocos * T, FB), dtype=np.float32)
    with torch.no_grad():
        for b in range(blocos):
            x = torch.from_numpy(mag[None, :, b * T : (b + 1) * T].copy())
            masc[:, :, b * T : (b + 1) * T] = nucleo(x).numpy()
    saida = np.zeros((4, 2, n), dtype=np.float32)
    for s in range(4):
        for c in range(2):
            m = np.zeros((nf, NFFT // 2 + 1))
            m[:, :FB] = masc[s, c, :nf]  # extensão "zeros" acima de 16 kHz
            y = istft_tf(Z[c] * m) * (2.0 / 3.0)
            saida[s, c] = y[NFFT : NFFT + n]
    return saida


def sdr(ref, est):
    return 10 * np.log10(np.sum(ref**2) / (np.sum((ref - est) ** 2) + 1e-12))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--saida", default="public/models/spleeter")
    ap.add_argument("--parte-mb", type=float, default=16)
    ap.add_argument("--sem-conferir", action="store_true")
    args = ap.parse_args()

    redes = carregar_redes(REF / "pesos.npz")
    nucleo = NucleoSpleeter(redes).eval()
    print(f"spleeter 4stems: {sum(p.numel() for p in nucleo.parameters()) / 1e6:.1f} M parâmetros")

    if not args.sem_conferir:
        meta = json.loads((REF / "meta.json").read_text())
        n = meta["amostras"]
        entrada = np.fromfile(REF_DEMUCS / "entrada.f32", dtype=np.float32).reshape(2, n).astype(np.float64)
        esperado = np.fromfile(REF / "saida.f32", dtype=np.float32).reshape(4, 2, n)
        obtido = separar_numpy(nucleo, entrada)
        for s, nome in enumerate(FONTES):
            print(f"  {nome:>7}: SDR vs spleeter oficial = {min(sdr(esperado[s, c], obtido[s, c]) for c in range(2)):.1f} dB")

    pasta = Path(args.saida)
    pasta.mkdir(parents=True, exist_ok=True)
    bruto = pasta / "bruto.onnx"
    exemplo = torch.rand(1, 2, T, FB)
    with torch.no_grad():
        torch.onnx.export(
            nucleo,
            (exemplo,),
            str(bruto),
            input_names=["mag"],
            output_names=["mascaras"],
            opset_version=17,
            do_constant_folding=True,
        )
    modelo = onnx.load(str(bruto))
    nome_grafo, nome_dados = "modelo.onnx", "pesos.f16"
    dados, bytes16 = gravar_pesos_fp16(modelo, pasta, nome_dados)
    onnx.save(modelo, str(pasta / nome_grafo))
    bruto.unlink()
    partes = fatiar(dados, int(args.parte_mb * 1024 * 1024))
    grafo_bytes = (pasta / nome_grafo).read_bytes()
    manifesto = {
        "nome": "spleeter-4stems-16khz",
        "fontes": FONTES,
        "taxa": 44100,
        "canais": 2,
        "nfft": NFFT,
        "hop": HOP,
        "frames": T,
        "bins": FB,
        "grafo": {"arquivo": nome_grafo, "bytes": len(grafo_bytes), "sha256": hashlib.sha256(grafo_bytes).hexdigest()},
        "pesos": {"nome": nome_dados, "formato": "float16", "bytes": bytes16, "partes": partes},
        "licenca": "MIT (Spleeter, Deezer)",
    }
    (pasta / "manifesto.json").write_text(json.dumps(manifesto, indent=2, ensure_ascii=False), encoding="utf8")
    print(f"ok: grafo {len(grafo_bytes) / 1e3:.0f} KB, pesos fp16 {bytes16 / 1e6:.1f} MB em {len(partes)} partes")


if __name__ == "__main__":
    main()
