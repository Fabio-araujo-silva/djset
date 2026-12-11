"""Servidor do djset no Modal: login, cota e separação de stems na GPU.

Modelos (um método só):
  voz              Mel-Band RoFormer "Kim"  (Hugging Face: KimberleyJSN/melbandroformer, MIT)
  bateria e baixo  HTDemucs ft (Meta, MIT), rodando em cima do instrumental (mix - voz)
  outros           o que sobra: mix - voz - bateria - baixo

Quem pode usar:
  - só entra quem fez login com Google pela vitrine (token Ed25519, ver docs/SERVIDOR.md);
  - conta grátis: GRATIS_POR_MES músicas por mês;
  - premium: sem limite. Só o ADMIN autoriza (e tira) o premium de um e-mail.

Comandos (nenhum liga GPU, fora o uso de verdade pelo site):
    modal run servidor/djset_modal.py::baixar_pesos   # uma vez: pesos do Hugging Face pro volume (CPU)
    modal run servidor/djset_modal.py::ensaio_cpu     # separa 6 s de áudio sintético na CPU e confere
    modal deploy servidor/djset_modal.py              # publica ou atualiza a API
    modal app stop djset                              # tira do ar
"""

import base64
import io
import json
import os
import struct
import threading
import time

import modal

APP = "djset"
ADMIN = "araujo.fabio@usp.br"
GRATIS_POR_MES = 2
# Conta grátis pode começar no máximo isto por mês, contando as que falharam ou
# foram canceladas (que não gastam a cota): sem isso, começar e cancelar em
# laço deixaria a GPU ligada de graça.
TENTATIVAS_GRATIS_POR_MES = 6
# Freio de gasto: teto de separações grátis por mês somando todas as contas.
TETO_GRATIS_GERAL = 300
MAX_MINUTOS = 12
# O site manda MP3 320 (2,4 MB por minuto): 12 min ~ 29 MB.
MAX_BYTES = 40 * 2**20

HUB = "https://fabio-araujo.vercel.app"
# Origem aceita no "aud" do token e no CORS: só o site no ar. A vitrine também
# assina tokens pra localhost (pra desenvolver), e eles não podem valer aqui.
ORIGENS = ["https://djset-fabio-araujo.vercel.app"]

GPU = "L4"  # US$ 0,74/h; 24 GB de VRAM
OCIOSO_S = 60  # a GPU desliga depois disso sem pedido
TEMPO_GPU_S = 20 * 60  # passou disso, o Modal mata a separação
# Separação "rodando" há mais que isto é dada como perdida e a conta é liberada.
PERDIDA_S = TEMPO_GPU_S + 10 * 60
TAXA = 44100

REPO_VOZ = "KimberleyJSN/melbandroformer"
ARQUIVO_VOZ = "MelBandRoformer.ckpt"
# nome que o audio-separator procura na pasta de modelos pra esse mesmo checkpoint
MODELO_VOZ = "vocals_mel_band_roformer.ckpt"
MODELO_BANDA = "htdemucs_ft.yaml"
PESOS = "/pesos"
DADOS = "/dados"

app = modal.App(APP)
pesos = modal.Volume.from_name("djset-pesos", create_if_missing=True, version=2)
# Contas, premium e cota: um JSON num Volume (não expira). O modal.Dict apaga
# entradas paradas há 7 dias, então ele guarda só a etapa de cada separação.
dados = modal.Volume.from_name("djset-dados", create_if_missing=True, version=2)
etapas = modal.Dict.from_name("djset-etapas", create_if_missing=True)

imagem_api = modal.Image.debian_slim(python_version="3.12").pip_install(
    "fastapi[standard]==0.115.6", "cryptography==44.0.0", "soundfile==0.13.1", "numpy==2.2.6"
)
imagem_ia = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "libsndfile1")
    .pip_install("audio-separator[gpu]==0.49.1", "huggingface_hub>=0.27", "soundfile==0.13.1")
)


# ---------------------------------------------------------------- separação
def _separadores():
    """Abre os dois modelos (do volume, sem baixar nada se já estiver lá)."""
    from audio_separator.separator import Separator

    def abrir(modelo):
        s = Separator(model_file_dir=PESOS, output_dir="/tmp", sample_rate=TAXA, log_level=30)
        s.load_model(model_filename=modelo)
        # A biblioteca abaixa o volume de uma parte que passe de 1.0. Aqui não pode:
        # voz + bateria + baixo + outros tem que somar a mixagem, amostra por amostra.
        s.model_instance.normalization_threshold = float("inf")
        return s

    return abrir(MODELO_VOZ), abrir(MODELO_BANDA)


def _parte(saidas: dict, nome: str, n: int):
    """Pega uma parte pelo nome (sem ligar pra maiúscula) como float32 [n, 2]."""
    import numpy as np

    for k, x in saidas.items():
        if k.lower() == nome:
            x = np.asarray(x, dtype="float32")
            if x.ndim == 1:
                x = np.stack([x, x], axis=1)
            if x.shape[0] < n:
                x = np.concatenate([x, np.zeros((n - x.shape[0], 2), dtype="float32")])
            return x[:n, :2]
    raise RuntimeError(f"o modelo não devolveu a parte {nome}: {list(saidas)}")


def _flac(x):
    import soundfile as sf

    b = io.BytesIO()
    sf.write(b, x, TAXA, format="FLAC", subtype="PCM_16")
    return b.getvalue()


def empacotar(partes: dict, extra: dict) -> bytes:
    """[4 bytes: tamanho do cabeçalho][cabeçalho JSON][flac][flac]..."""
    cab = dict(extra, partes=[{"id": k, "bytes": len(v)} for k, v in partes.items()])
    cab_b = json.dumps(cab).encode()
    return struct.pack("<I", len(cab_b)) + cab_b + b"".join(partes.values())


def ler_audio(dados_audio: bytes):
    """Abre o áudio enviado (MP3 ou WAV) como float32 [n, 2] em 44,1 kHz."""
    import soundfile as sf

    mix, taxa = sf.read(io.BytesIO(dados_audio), dtype="float32", always_2d=True)
    if taxa != TAXA or mix.shape[1] != 2:
        raise ValueError("mande áudio estéreo em 44,1 kHz")
    return mix


def separar_audio(voz, banda, dados_audio: bytes, marcar=lambda etapa: None) -> bytes:
    """Áudio estéreo 44,1 kHz -> pacote com as 4 partes em FLAC."""
    import numpy as np

    inicio = time.time()
    mix = ler_audio(dados_audio)
    n = mix.shape[0]

    marcar("voz")
    v = _parte(voz.separate_numpy(mix, TAXA), "vocals", n)

    marcar("banda")
    saidas = banda.separate_numpy(mix - v, TAXA)
    bateria = _parte(saidas, "drums", n)
    baixo = _parte(saidas, "bass", n)

    marcar("empacotando")
    outros = mix - v - bateria - baixo
    partes = {"vocals": _flac(v), "drums": _flac(bateria), "bass": _flac(baixo), "other": _flac(outros)}
    extra = {
        "taxa": TAXA,
        "amostras": n,
        "segundos": round(time.time() - inicio, 2),
        "picos": {k: float(np.abs(x).max()) if n else 0.0 for k, x in (("vocals", v), ("drums", bateria), ("bass", baixo), ("other", outros))},
    }
    return empacotar(partes, extra)


@app.cls(
    image=imagem_ia,
    gpu=GPU,
    volumes={PESOS: pesos},
    scaledown_window=OCIOSO_S,
    timeout=TEMPO_GPU_S,
    max_containers=2,
)
class Separador:
    @modal.enter()
    def abrir(self):
        self.voz, self.banda = _separadores()

    @modal.method()
    def separar(self, dados_audio: bytes) -> bytes:
        trabalho = modal.current_function_call_id()

        def marcar(etapa):
            etapas[trabalho] = etapa

        pacote = separar_audio(self.voz, self.banda, dados_audio, marcar)
        # avisa a API sem ela precisar baixar o pacote pra saber que acabou
        marcar("pronto")
        return pacote


@app.function(image=imagem_ia, volumes={PESOS: pesos}, timeout=40 * 60, cpu=4, memory=8192)
def baixar_pesos():
    """Copia os pesos pro volume, na CPU: a voz vem do Hugging Face."""
    import shutil

    from huggingface_hub import hf_hub_download

    destino = f"{PESOS}/{MODELO_VOZ}"
    if not os.path.isfile(destino):
        origem = hf_hub_download(REPO_VOZ, ARQUIVO_VOZ)
        shutil.copyfile(origem, destino)
    print("voz:", os.path.getsize(destino) // 2**20, "MB, de", REPO_VOZ)
    _separadores()  # baixa o que faltar (config da voz e o HTDemucs ft)
    pesos.commit()
    for nome in sorted(os.listdir(PESOS)):
        print(f"  {nome}  {os.path.getsize(f'{PESOS}/{nome}') // 2**20} MB")


@app.function(image=imagem_ia, volumes={PESOS: pesos}, timeout=40 * 60, cpu=8, memory=16384)
def ensaio_cpu(segundos: float = 6.0):
    """Roda a separação inteira na CPU, com áudio sintético em MP3, e confere o pacote."""
    import numpy as np
    import soundfile as sf

    t = np.arange(int(segundos * TAXA)) / TAXA
    voz_falsa = 0.3 * np.sin(2 * np.pi * 440 * t) * (1 + 0.5 * np.sin(2 * np.pi * 5 * t))
    baixo_falso = 0.3 * np.sin(2 * np.pi * 55 * t)
    bumbo = 0.5 * np.sin(2 * np.pi * 60 * t) * np.exp(-((t % 0.5) * 30))
    # 0.7: o pico fica abaixo de 1 (o MP3 cortaria acima disso)
    mix = 0.7 * np.stack([voz_falsa + baixo_falso + bumbo, voz_falsa * 0.8 + baixo_falso + bumbo], axis=1).astype("float32")
    b = io.BytesIO()
    sf.write(b, mix, TAXA, format="MP3")

    voz, banda = _separadores()
    pacote = separar_audio(voz, banda, b.getvalue(), lambda e: print("etapa:", e))
    (tam,) = struct.unpack("<I", pacote[:4])
    cab = json.loads(pacote[4 : 4 + tam])
    print("cabeçalho:", cab)
    pos = 4 + tam
    soma = 0
    for p in cab["partes"]:
        x, taxa = sf.read(io.BytesIO(pacote[pos : pos + p["bytes"]]), dtype="float32", always_2d=True)
        pos += p["bytes"]
        print(f"  {p['id']}: {x.shape} @ {taxa} Hz, pico {np.abs(x).max():.3f}, {p['bytes'] // 1024} kB")
        assert taxa == TAXA and x.shape == (cab["amostras"], 2)
        soma = soma + x
    assert pos == len(pacote)
    assert [p["id"] for p in cab["partes"]] == ["vocals", "drums", "bass", "other"]
    decodificado = ler_audio(b.getvalue())
    erro = float(np.abs(soma - decodificado).max())
    print(f"soma das partes vs mix: erro máximo {erro:.5f} (só a quantização de 16 bits)")
    assert erro < 4 / 32768
    print("ok: pacote confere com a entrada")


# ---------------------------------------------------------------- login
_jwks = {"chaves": None, "em": 0.0, "forcado": 0.0}


class LoginIndisponivel(Exception):
    """Não deu pra buscar as chaves da vitrine (rede)."""


def _b64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _chaves(forcar=False):
    import urllib.request

    agora = time.time()
    if forcar:
        # kid desconhecido: busca de novo no máximo 1 vez por minuto (senão vira
        # um jeito barato de fazer o servidor bater na vitrine sem parar)
        if agora - _jwks["forcado"] < 60:
            return _jwks["chaves"] or {}
        _jwks["forcado"] = agora
    if forcar or not _jwks["chaves"] or agora - _jwks["em"] > 3600:
        try:
            with urllib.request.urlopen(f"{HUB}/.well-known/jwks.json", timeout=10) as r:
                lidas = json.load(r)
        except Exception as e:
            if _jwks["chaves"]:
                return _jwks["chaves"]  # fica com as que tinha
            raise LoginIndisponivel(str(e))
        _jwks["chaves"] = {k["kid"]: k for k in lidas["keys"]}
        _jwks["em"] = agora
    return _jwks["chaves"]


def conferir_token(token: str, chaves=None, agora=None) -> dict:
    """Confere assinatura (Ed25519), emissor, público e validade. Lança ValueError."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    try:
        cabeca, corpo, assinatura = token.split(".")
        h = json.loads(_b64(cabeca))
        d = json.loads(_b64(corpo))
    except Exception:
        raise ValueError("token malformado")
    if h.get("alg") != "EdDSA":
        raise ValueError("algoritmo")
    todas = chaves if chaves is not None else _chaves()
    jwk = todas.get(h.get("kid"))
    if jwk is None and chaves is None:
        jwk = _chaves(forcar=True).get(h.get("kid"))  # chave nova na vitrine?
    if jwk is None:
        raise ValueError("chave desconhecida")
    try:
        Ed25519PublicKey.from_public_bytes(_b64(jwk["x"])).verify(_b64(assinatura), f"{cabeca}.{corpo}".encode())
    except (InvalidSignature, ValueError):
        raise ValueError("assinatura")
    if d.get("iss") != HUB:
        raise ValueError("emissor")
    if d.get("aud") not in ORIGENS:
        raise ValueError("público")
    if not d.get("exp", 0) > (agora if agora is not None else time.time()):
        raise ValueError("vencido")
    if not d.get("sub") or not d.get("email"):
        raise ValueError("sem identidade")
    return {"sub": d["sub"], "email": d["email"].strip().lower(), "nome": d.get("nome") or "", "foto": d.get("foto") or ""}


# ---------------------------------------------------------------- banco
def mes_atual(agora=None) -> str:
    return time.strftime("%Y-%m", time.gmtime(agora if agora is not None else time.time()))


def banco_vazio() -> dict:
    return {"contas": {}, "premium": {}, "trabalhos": {}, "gratis": {}}


class Banco:
    """O estado todo num dicionário, protegido por uma trava.

    `salvar` é chamado com o dicionário depois de cada mudança (no Modal grava
    o JSON no Volume). A API roda num container só, então a trava basta.
    """

    def __init__(self, inicial: dict | None = None, salvar=lambda d: None):
        self.d = inicial or banco_vazio()
        for k, v in banco_vazio().items():
            self.d.setdefault(k, v)
        self.salvar = salvar
        self.trava = threading.RLock()


def volume_banco() -> Banco:
    """Banco guardado em /dados/banco.json, no Volume djset-dados."""
    caminho = f"{DADOS}/banco.json"
    try:
        dados.reload()
    except Exception:
        pass
    inicial = None
    if os.path.isfile(caminho):
        with open(caminho, encoding="utf-8") as f:
            inicial = json.load(f)

    ultimo = {"texto": json.dumps(inicial, ensure_ascii=False) if inicial else None}

    def salvar(d):
        texto = json.dumps(d, ensure_ascii=False)
        if texto == ultimo["texto"]:
            return  # nada mudou: a consulta a cada 2 s não grava à toa
        tmp = caminho + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(texto)
        os.replace(tmp, caminho)
        dados.commit()
        ultimo["texto"] = texto

    return Banco(inicial, salvar)


class Gpu:
    """A separação na GPU do Modal, vista pela API."""

    def iniciar(self, dados_audio: bytes) -> str:
        return Separador().separar.spawn(dados_audio).object_id

    def situacao(self, id: str) -> str:
        """'rodando' ou 'pronto'; RuntimeError com o motivo se falhou."""
        from modal.exception import FunctionTimeoutError, OutputExpiredError

        if etapas.get(id) == "pronto":
            return "pronto"
        try:
            modal.FunctionCall.from_id(id).get(timeout=0)
            return "pronto"
        except FunctionTimeoutError:
            raise RuntimeError("a separação passou do tempo no servidor")
        except OutputExpiredError:
            raise RuntimeError("o resultado expirou no servidor")
        except TimeoutError:
            # o "ainda rodando" do Modal é o TimeoutError do Python
            return "rodando"
        except Exception as e:
            raise RuntimeError(str(e)[:300] or "a separação falhou no servidor")

    def etapa(self, id: str) -> str:
        return etapas.get(id) or "fila"

    def resultado(self, id: str) -> bytes:
        return modal.FunctionCall.from_id(id).get(timeout=0)

    def cancelar(self, id: str) -> None:
        modal.FunctionCall.from_id(id).cancel()


class Regras:
    """As regras da cota, sobre o banco. Todo método assume a trava pega."""

    def __init__(self, banco: Banco, gpu, agora=time.time):
        self.d = banco.d
        self.gpu = gpu
        self.agora = agora

    def mes(self) -> str:
        return mes_atual(self.agora())

    def eh_premium(self, email: str) -> bool:
        return email in self.d["premium"]

    def conta_de(self, eu: dict) -> dict:
        c = self.d["contas"].get(eu["sub"])
        if c is None:
            c = self.d["contas"][eu["sub"]] = {"criada": self.agora(), "usos": {}, "tentativas": {}, "andamento": None}
        c.update(email=eu["email"], nome=eu["nome"], foto=eu["foto"])
        return c

    def ilimitada(self, c: dict) -> bool:
        return c["email"] == ADMIN or self.eh_premium(c["email"])

    def fechar(self, t: dict, situacao: str, msg: str = ""):
        """Termina um trabalho: pronto conta; erro e cancelado devolvem a reserva."""
        t["situacao"] = situacao
        t["msg"] = msg
        c = self.d["contas"].get(t["sub"])
        if c and c.get("andamento") == t["id"]:
            c["andamento"] = None
        if not t.get("gratis"):
            return
        if situacao == "pronto":
            self.d["gratis"][t["mes"]] = self.d["gratis"].get(t["mes"], 0) + 1
        elif c:
            c["usos"][t["mes"]] = max(0, c["usos"].get(t["mes"], 0) - 1)

    def atualizar(self, t: dict):
        """Pergunta à GPU como vai um trabalho que ainda está rodando."""
        if t["situacao"] != "rodando":
            return
        try:
            s = self.gpu.situacao(t["id"])
        except RuntimeError as e:
            self.fechar(t, "erro", str(e))
            return
        if s == "pronto":
            self.fechar(t, "pronto")
        elif self.agora() - t["criado"] > PERDIDA_S:
            self.cancelar(t, "erro", "a separação se perdeu no servidor")

    def cancelar(self, t: dict, situacao: str = "cancelado", msg: str = ""):
        if t["situacao"] != "rodando":
            return
        try:
            self.gpu.cancelar(t["id"])
        except Exception:
            pass
        self.fechar(t, situacao, msg)

    def em_andamento(self, c: dict) -> str | None:
        id = c.get("andamento")
        t = self.d["trabalhos"].get(id) if id else None
        if t is None:
            c["andamento"] = None
            return None
        self.atualizar(t)
        return c.get("andamento")

    def situacao(self, c: dict, m: str) -> dict:
        livre = self.ilimitada(c)
        usadas = c["usos"].get(m, 0)
        bloqueio = None
        if not livre:
            if usadas >= GRATIS_POR_MES:
                bloqueio = "cota"
            elif self.d["gratis"].get(m, 0) >= TETO_GRATIS_GERAL:
                bloqueio = "teto"
            elif c["tentativas"].get(m, 0) >= TENTATIVAS_GRATIS_POR_MES:
                bloqueio = "tentativas"
        return {
            "email": c["email"],
            "nome": c.get("nome", ""),
            "foto": c.get("foto", ""),
            "admin": c["email"] == ADMIN,
            "plano": "premium" if livre else "gratis",
            "usadas": usadas,
            "limite": None if livre else GRATIS_POR_MES,
            "mes": m,
            "bloqueio": bloqueio,
            "andamento": c.get("andamento"),
        }

    def podar(self):
        """Esquece trabalhos terminados há mais de 30 dias."""
        limite = self.agora() - 30 * 86400
        velhos = [i for i, t in self.d["trabalhos"].items() if t["situacao"] != "rodando" and t["criado"] < limite]
        for id in velhos:
            del self.d["trabalhos"][id]


# ---------------------------------------------------------------- API
MOTIVOS = {
    "cota": (402, f"Você já usou as {GRATIS_POR_MES} músicas grátis deste mês."),
    "teto": (429, "As separações grátis deste mês acabaram pra todo mundo. Volte no mês que vem."),
    "tentativas": (429, "Muitas separações começadas e não terminadas este mês. Volte no mês que vem."),
}


def conferir_audio(corpo: bytes):
    """Confere o áudio antes de ligar a GPU. Lança ValueError com a mensagem pro usuário."""
    import soundfile as sf

    try:
        info = sf.info(io.BytesIO(corpo))
    except Exception:
        raise ValueError("Não consegui ler o áudio enviado.")
    if info.samplerate != TAXA or info.channels != 2:
        raise ValueError("Mande áudio estéreo em 44,1 kHz.")
    if info.duration > MAX_MINUTOS * 60 + 1:
        raise ValueError(f"Música longa demais: o limite é {MAX_MINUTOS} minutos.")
    if info.duration < 1:
        raise ValueError("Áudio curto demais.")


def montar_api(banco: Banco, gpu, conferir=conferir_token, agora=time.time):
    """A API em FastAPI. `banco` guarda contas e cota; `gpu` roda a separação."""
    from fastapi import Depends, FastAPI, HTTPException, Request, Response
    from fastapi.concurrency import run_in_threadpool
    from fastapi.middleware.cors import CORSMiddleware

    r = Regras(banco, gpu, agora)
    d = banco.d
    longa = f"Música longa demais: o limite é {MAX_MINUTOS} minutos."

    web = FastAPI(title="djset", docs_url=None, redoc_url=None)
    web.add_middleware(
        CORSMiddleware,
        allow_origins=ORIGENS,
        allow_methods=["GET", "POST"],
        allow_headers=["authorization", "content-type"],
        max_age=86400,
    )

    def quem(request: Request) -> dict:
        cab = request.headers.get("authorization", "")
        if not cab.lower().startswith("bearer "):
            raise HTTPException(401, "entre com o Google")
        try:
            return conferir(cab[7:].strip())
        except ValueError as e:
            raise HTTPException(401, f"login inválido ({e}): entre de novo")
        except LoginIndisponivel:
            raise HTTPException(503, "O login está fora do ar agora. Tente em instantes.")

    def so_admin(eu: dict = Depends(quem)) -> dict:
        if eu["email"] != ADMIN:
            raise HTTPException(403, "só o admin")
        return eu

    def trabalho_de(id: str, eu: dict) -> dict:
        t = d["trabalhos"].get(id)
        if t is None or t["sub"] != eu["sub"]:
            raise HTTPException(404, "trabalho não encontrado")
        return t

    @web.get("/saude")
    def saude():
        return {"ok": True}

    @web.get("/eu")
    def eu_(eu: dict = Depends(quem)):
        with banco.trava:
            c = r.conta_de(eu)
            r.em_andamento(c)
            banco.salvar(d)
            return r.situacao(c, r.mes())

    def iniciar(eu: dict, corpo: bytes) -> dict:
        # Tudo sob a trava: conferir a cota, reservar e ligar a GPU é uma coisa só.
        with banco.trava:
            c = r.conta_de(eu)
            anterior = r.em_andamento(c)
            m = r.mes()
            sit = r.situacao(c, m)
            if sit["bloqueio"]:
                banco.salvar(d)
                status, msg = MOTIVOS[sit["bloqueio"]]
                raise HTTPException(status, msg)
            # Uma por vez: a nova substitui a que ainda roda (que não é cobrada).
            if anterior:
                r.cancelar(d["trabalhos"][anterior])
            gratis = not r.ilimitada(c)
            id = gpu.iniciar(corpo)
            # a música fica reservada já agora; volta se falhar ou for cancelada
            if gratis:
                c["usos"][m] = c["usos"].get(m, 0) + 1
                c["tentativas"][m] = c["tentativas"].get(m, 0) + 1
            d["trabalhos"][id] = {"id": id, "sub": eu["sub"], "mes": m, "gratis": gratis, "criado": agora(), "situacao": "rodando", "msg": ""}
            c["andamento"] = id
            r.podar()
            banco.salvar(d)
            return {"id": id}

    @web.post("/separar")
    async def separar(request: Request, eu: dict = Depends(quem)):
        tam = request.headers.get("content-length")
        if tam and tam.isdigit() and int(tam) > MAX_BYTES:
            raise HTTPException(413, longa)
        corpo = bytearray()
        async for pedaco in request.stream():
            corpo += pedaco
            if len(corpo) > MAX_BYTES:
                raise HTTPException(413, longa)
        corpo = bytes(corpo)
        try:
            await run_in_threadpool(conferir_audio, corpo)
        except ValueError as e:
            raise HTTPException(400, str(e))
        return await run_in_threadpool(iniciar, eu, corpo)

    @web.get("/trabalhos/{id}")
    def estado(id: str, eu: dict = Depends(quem)):
        with banco.trava:
            t = trabalho_de(id, eu)
            r.atualizar(t)
            banco.salvar(d)
            if t["situacao"] == "rodando":
                return {"estado": "rodando", "etapa": gpu.etapa(id)}
            if t["situacao"] == "pronto":
                return {"estado": "pronto"}
            if t["situacao"] == "cancelado":
                return {"estado": "erro", "mensagem": "A separação foi cancelada."}
            return {"estado": "erro", "mensagem": t["msg"] or "a separação falhou no servidor"}

    @web.get("/trabalhos/{id}/resultado")
    def resultado(id: str, eu: dict = Depends(quem)):
        with banco.trava:
            t = trabalho_de(id, eu)
            r.atualizar(t)
            pronto = t["situacao"] == "pronto"
            banco.salvar(d)
        if not pronto:
            raise HTTPException(409, "ainda não ficou pronto")
        try:
            pacote = gpu.resultado(id)
        except Exception:
            raise HTTPException(410, "o resultado não está mais disponível")
        return Response(pacote, media_type="application/octet-stream")

    @web.post("/trabalhos/{id}/cancelar")
    def cancelar(id: str, eu: dict = Depends(quem)):
        with banco.trava:
            t = trabalho_de(id, eu)
            r.atualizar(t)
            r.cancelar(t)
            banco.salvar(d)
        return {"ok": True}

    @web.get("/admin/contas")
    def listar(_: dict = Depends(so_admin)):
        with banco.trava:
            m = r.mes()
            pessoas = [{**r.situacao(c, m), "total": sum(c["usos"].values())} for c in d["contas"].values()]
            entraram = {p["email"] for p in pessoas}
            for email in d["premium"]:
                if email not in entraram:  # autorizado que ainda não entrou
                    pessoas.append({"email": email, "nome": "", "foto": "", "admin": email == ADMIN, "plano": "premium", "usadas": 0, "limite": None, "mes": m, "bloqueio": None, "andamento": None, "total": 0, "nunca_entrou": True})
            pessoas.sort(key=lambda p: (not p["admin"], p["plano"] != "premium", p["email"]))
            return {"mes": m, "gratis_no_mes": d["gratis"].get(m, 0), "teto_gratis": TETO_GRATIS_GERAL, "pessoas": pessoas}

    @web.post("/admin/premium")
    async def premium_(request: Request, admin: dict = Depends(so_admin)):
        try:
            corpo = await request.json()
        except Exception:
            raise HTTPException(400, "corpo inválido")
        email = str(corpo.get("email", "")).strip().lower()
        if email.count("@") != 1 or " " in email or len(email) > 200:
            raise HTTPException(400, "e-mail inválido")
        ativo = bool(corpo.get("ativo", True))

        def gravar():
            with banco.trava:
                if ativo:
                    d["premium"][email] = {"por": admin["email"], "quando": agora()}
                else:
                    d["premium"].pop(email, None)
                banco.salvar(d)
                return {"email": email, "premium": email in d["premium"]}

        return await run_in_threadpool(gravar)

    return web


@app.function(image=imagem_api, volumes={DADOS: dados}, timeout=10 * 60, max_containers=1)
@modal.concurrent(max_inputs=20)
@modal.asgi_app(label="djset-api")
def api():
    # Um container só: o banco fica na memória dele, protegido pela trava, e
    # cada mudança é gravada no Volume.
    return montar_api(volume_banco(), Gpu())
