"""
Referência do motor LEVE: roda o Spleeter oficial (Deezer, 4stems-16kHz)
no mesmo trecho da referência do Demucs e guarda:

  - os pesos do checkpoint em .npz (pra exportar_spleeter.py montar o ONNX
    sem precisar do TensorFlow);
  - as fontes separadas em float32, pra comparar com o pipeline TypeScript.

Roda no ambiente próprio do Spleeter (python 3.10, tensorflow 2.9):

    uv venv -p 3.10 tools/.venv-spleeter
    uv pip install -p tools/.venv-spleeter "spleeter==2.4.0" "numpy<1.24"
    tools/.venv-spleeter/Scripts/python tools/spleeter_referencia.py

O Spleeter 2.4 sempre faz a STFT no TensorFlow, que é o que o
navegador reproduz.
"""

import json
import os
from pathlib import Path

import numpy as np

RAIZ = Path(__file__).resolve().parent
REF_DEMUCS = RAIZ / "out" / "ref"
SAIDA = RAIZ / "out" / "ref-spleeter"
MODELOS = RAIZ / "out" / "spleeter-modelos"
NOME = "4stems-16kHz"


def main():
    SAIDA.mkdir(parents=True, exist_ok=True)
    MODELOS.mkdir(parents=True, exist_ok=True)
    os.environ["MODEL_PATH"] = str(MODELOS)

    import tensorflow as tf
    from spleeter.separator import Separator

    meta = json.loads((REF_DEMUCS / "meta.json").read_text())
    n = meta["amostras"]
    entrada = np.fromfile(REF_DEMUCS / "entrada.f32", dtype=np.float32).reshape(2, n)

    sep = Separator(f"spleeter:{NOME}", multiprocess=False)
    fontes = sep.separate(entrada.T.copy())  # (amostras, canais)
    ordem = ["vocals", "drums", "bass", "other"]
    saida = np.stack([fontes[f].T for f in ordem]).astype(np.float32)  # [4, 2, n]
    saida.tofile(SAIDA / "saida.f32")
    (SAIDA / "meta.json").write_text(json.dumps({"amostras": n, "canais": 2, "fontes": ordem, "taxa": 44100}))

    # pesos: nome da variável -> array (as do otimizador ficam de fora)
    # o 4stems-16kHz usa os mesmos pesos do 4stems, só processa até 16 kHz
    ckpt = tf.train.latest_checkpoint(str(MODELOS / "4stems"))
    leitor = tf.train.load_checkpoint(ckpt)
    pesos = {}
    for nome, forma in sorted(leitor.get_variable_to_shape_map().items()):
        if "Adam" in nome or "global_step" in nome or "beta1_power" in nome or "beta2_power" in nome:
            continue
        pesos[nome] = leitor.get_tensor(nome)
    np.savez(SAIDA / "pesos.npz", **pesos)
    total = sum(v.size for v in pesos.values())
    print(f"ok: {len(pesos)} tensores, {total / 1e6:.1f} M parâmetros; fontes em {SAIDA}")


if __name__ == "__main__":
    main()
