"""Mede a limpeza da acapella em trechos de 7 s do MUSDB18 (test).

Variantes, todas a partir do htdemucs (o mesmo modelo do navegador):
  base      voz do htdemucs
  wiener2   re-máscara de Wiener (|S|^2) com os 4 stems sobre a mixagem
  passe2    roda o htdemucs de novo na voz e fica com a voz
  passe2w   passe2 + wiener2
  ft        voz do htdemucs_ft (modelo só de voz, 04573f0d), com --ft
Métricas: SDR da voz e "vazamento" = energia do instrumental projetado na estimativa.
"""
import sys
import numpy as np
import torch
import musdb
from demucs.pretrained import get_model
from demucs.apply import apply_model

# uso: python tools/medir_acapella.py <pasta-musdb7> [N] [--ft]
# (pip install musdb; musdb.DB(root=pasta, download=True) baixa os trechos de 7 s)
root = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 20
torch.set_num_threads(4)
db = musdb.DB(root=root, subsets="test")
m = get_model("htdemucs").models[0] if hasattr(get_model("htdemucs"), "models") else get_model("htdemucs")
bag = get_model("htdemucs")
usar_ft = "--ft" in sys.argv
if usar_ft:
    ft = get_model("04573f0d")
fontes = bag.sources  # drums bass other vocals
iv = fontes.index("vocals")


def separar(modelo, x):
    t = torch.from_numpy(x.T.astype(np.float32))[None]
    ref = t.mean(1)
    mu, sd = ref.mean(), ref.std() + 1e-8
    y = apply_model(modelo, (t - mu) / sd, split=True, overlap=0.25, progress=False)[0]
    return (y * sd + mu).numpy()  # [fonte, canal, amostra]


def stft(x, n=4096, hop=1024):
    w = np.hanning(n + 1)[:-1]
    pad = np.pad(x, (n // 2, n // 2))
    fr = 1 + (len(pad) - n) // hop
    idx = np.arange(n)[None] + hop * np.arange(fr)[:, None]
    return np.fft.rfft(pad[idx] * w, axis=1), len(x)


def istft(X, L, n=4096, hop=1024):
    w = np.hanning(n + 1)[:-1]
    fr = X.shape[0]
    out = np.zeros(n + hop * (fr - 1))
    env = np.zeros_like(out)
    q = np.fft.irfft(X, n=n, axis=1) * w
    for i in range(fr):
        out[i * hop:i * hop + n] += q[i]
        env[i * hop:i * hop + n] += w ** 2
    out = out / np.maximum(env, 1e-8)
    return out[n // 2:n // 2 + L]


def wiener(est, mix, p=2.0):
    """est [4, 2, L], mix [2, L] -> voz re-mascarada [2, L]"""
    voz = []
    for c in range(2):
        X, L = stft(mix[c])
        S = [np.abs(stft(est[i, c])[0]) ** p for i in range(est.shape[0])]
        tot = sum(S) + 1e-10
        voz.append(istft(X * S[iv] / tot, L))
    return np.stack(voz)


def medir(est, voz, acc):
    e, s, a = est.ravel(), voz.ravel(), acc.ravel()
    sdr = 10 * np.log10(np.sum(s ** 2) / (np.sum((s - e) ** 2) + 1e-12) + 1e-12)
    # projeção da estimativa em [voz, acompanhamento]
    A = np.stack([s, a], 1)
    coef, *_ = np.linalg.lstsq(A, e, rcond=None)
    sir = 10 * np.log10(np.sum((coef[0] * s) ** 2) / (np.sum((coef[1] * a) ** 2) + 1e-12))
    return sdr, sir


res = {}
feitas = 0
for tr in db.tracks:
    voz = tr.targets["vocals"].audio.T
    if np.sqrt(np.mean(voz ** 2)) < 0.02:
        continue  # trecho sem voz quase nenhuma
    mix = tr.audio.T
    acc = mix - voz
    est = separar(bag, mix.T)
    vari = {"base": est[iv], "wiener2": wiener(est, mix)}
    est2 = separar(bag, est[iv].T)
    vari["passe2"] = est2[iv]
    # wiener no 2º passe: usa os stems do 2º passe sobre a voz do 1º
    vari["passe2w"] = wiener(est2, est[iv])
    if usar_ft:
        vari["ft"] = separar(ft, mix.T)[iv]
        vari["ftw"] = wiener(np.concatenate([est[:iv], vari["ft"][None]]), mix)
    for k, v in vari.items():
        res.setdefault(k, []).append(medir(v, voz, acc))
    feitas += 1
    print(tr.name[:30], " ".join(f"{k}={medir(v, voz, acc)[0]:.1f}/{medir(v, voz, acc)[1]:.1f}" for k, v in vari.items()), flush=True)
    if feitas >= N:
        break

print("\nmédia (SDR / SIR em dB), mediana entre parênteses")
for k, v in res.items():
    a = np.array(v)
    print(f"{k:8s} SDR {a[:,0].mean():5.2f} ({np.median(a[:,0]):5.2f})   SIR {a[:,1].mean():5.2f} ({np.median(a[:,1]):5.2f})")
