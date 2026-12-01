"""
Gera uma música de demonstração livre de direitos (bateria, baixo, acordes e
uma "voz" sintetizada por formantes), pra testar o djset e fazer capturas de
tela sem usar música de ninguém.

A voz é um trem de pulsos glotais (com vibrato e jitter) passado por três
filtros ressonantes nas frequências de formantes de vogais, que é como o
trato vocal funciona. É o suficiente pra o Demucs reconhecer como voz.

Uso:
    python tools/musica_demo.py --saida demo.wav --segundos 40
"""

import argparse

import numpy as np
import soundfile as sf
from scipy.signal import lfilter

SR = 44100
BPM = 124

# formantes (F1, F2, F3) em Hz de algumas vogais
VOGAIS = {"a": (800, 1150, 2900), "e": (400, 1700, 2600), "o": (450, 800, 2830), "u": (325, 700, 2530)}


def ressonador(x, f, banda):
    r = np.exp(-np.pi * banda / SR)
    th = 2 * np.pi * f / SR
    return lfilter([1 - r], [1, -2 * r * np.cos(th), r * r], x)


def nota(midi):
    return 440 * 2 ** ((midi - 69) / 12)


def voz(n, rng):
    """Melodia cantada em vogais, frase de 2 compassos sim, 2 não."""
    t = np.arange(n) / SR
    batida = 60 / BPM
    melodia = [64, 67, 69, 67, 64, 62, 64, 60]
    vogais = "aeoaeuoa"
    saida = np.zeros(n)
    dur = batida
    for i in range(int(n / SR / dur)):
        if (i // 8) % 2 == 1:
            continue  # respira
        ini = int(i * dur * SR)
        fim = min(n, int((i + 0.95) * dur * SR))
        tt = t[ini:fim] - t[ini]
        f0 = nota(melodia[i % 8]) * (1 + 0.012 * np.sin(2 * np.pi * 5.5 * tt))
        fase = np.cumsum(f0 / SR)
        # pulso glotal: dente de serra suavizado + um pouco de ar (ruído)
        glote = (fase % 1.0) ** 3 - 0.25 + 0.03 * rng.standard_normal(len(tt))
        f1, f2, f3 = VOGAIS[vogais[i % 8]]
        som = ressonador(glote, f1, 80) + 0.6 * ressonador(glote, f2, 100) + 0.3 * ressonador(glote, f3, 120)
        env = np.minimum(1, tt / 0.04) * np.minimum(1, (tt[-1] - tt) / 0.06)
        saida[ini:fim] += som * env
    return saida / (np.abs(saida).max() + 1e-9)


def bateria(n, rng):
    x = np.zeros(n)
    passo = 60 / BPM / 4  # semicolcheia
    for k in range(int(n / SR / passo)):
        i = int(k * passo * SR)
        m = min(n - i, 8000)
        tt = np.arange(m) / SR
        if k % 4 == 0:  # bumbo em todo tempo
            x[i : i + m] += np.sin(2 * np.pi * (45 + 120 * np.exp(-tt * 35)) * tt) * np.exp(-tt * 8)
        if k % 8 == 4:  # caixa no 2 e no 4
            x[i : i + m] += 0.5 * rng.standard_normal(m) * np.exp(-tt * 18) + 0.3 * np.sin(2 * np.pi * 190 * tt) * np.exp(-tt * 25)
        if k % 2 == 1:  # chimbal
            h = rng.standard_normal(m) * np.exp(-tt * 60)
            x[i : i + m] += 0.15 * np.diff(h, prepend=0)
    return x / np.abs(x).max()


def baixo(n):
    t = np.arange(n) / SR
    linha = [40, 40, 43, 45]
    x = np.zeros(n)
    comp = 4 * 60 / BPM
    for k in range(int(n / SR / comp) + 1):
        for j in range(8):
            ini = int((k * comp + j * comp / 8) * SR)
            fim = min(n, ini + int(comp / 8 * SR * 0.9))
            if ini >= n:
                break
            tt = t[ini:fim] - t[ini]
            f = nota(linha[k % 4])
            x[ini:fim] += np.tanh(3 * np.sin(2 * np.pi * f * tt)) * np.exp(-tt * 4)
    return x / np.abs(x).max()


def acordes(n):
    t = np.arange(n) / SR
    progressao = [[52, 55, 59], [55, 59, 62], [57, 60, 64], [55, 59, 62]]
    x = np.zeros(n)
    comp = 4 * 60 / BPM
    for k in range(int(n / SR / comp) + 1):
        ini = int(k * comp * SR)
        fim = min(n, int((k + 1) * comp * SR))
        if ini >= n:
            break
        tt = t[ini:fim] - t[ini]
        for m in progressao[k % 4]:
            for det in (-0.004, 0.004):  # dois osciladores desafinados, tipo pad
                x[ini:fim] += 2 * ((tt * nota(m) * (1 + det)) % 1) - 1
    x = lfilter([0.08], [1, -0.92], x)  # passa-baixa simples
    return x / np.abs(x).max()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--saida", default="demo.wav")
    ap.add_argument("--segundos", type=float, default=40)
    args = ap.parse_args()
    rng = np.random.default_rng(42)
    n = int(args.segundos * SR)
    v, b, bx, a = voz(n, rng), bateria(n, rng), baixo(n), acordes(n)
    # voz no centro; acordes abertos no estéreo; bateria e baixo no centro
    esq = 0.5 * v + 0.45 * b + 0.35 * bx + 0.22 * a
    dir_ = 0.5 * v + 0.45 * b + 0.35 * bx + 0.22 * np.roll(a, 300)
    st = np.stack([esq, dir_], axis=1)
    st = 0.89 * st / np.abs(st).max()
    sf.write(args.saida, st.astype(np.float32), SR, subtype="PCM_16")
    print(f"ok: {args.saida} ({args.segundos:.0f} s, {BPM} BPM, Mi menor)")


if __name__ == "__main__":
    main()
