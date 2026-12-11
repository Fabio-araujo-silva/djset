"""Testes da API do djset sem Modal: banco e GPU falsos, token Ed25519 de verdade.

    pip install fastapi httpx cryptography soundfile numpy modal
    python -m unittest servidor/teste_api.py
"""

import base64
import io
import json
import os
import sys
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np
import soundfile as sf
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

import djset_modal as srv

ORIGEM = srv.ORIGENS[0]


def audio(segundos=2.0, canais=2, taxa=srv.TAXA, formato="MP3"):
    t = np.arange(int(segundos * taxa)) / taxa
    x = 0.3 * np.sin(2 * np.pi * 440 * t)
    b = io.BytesIO()
    sf.write(b, np.stack([x] * canais, axis=1) if canais > 1 else x, taxa, format=formato)
    return b.getvalue()


MP3 = audio()


def b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


class Chave:
    def __init__(self, kid="k1"):
        self.kid = kid
        self.priv = Ed25519PrivateKey.generate()
        pub = self.priv.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        self.jwks = {kid: {"kty": "OKP", "crv": "Ed25519", "x": b64(pub), "kid": kid}}

    def token(self, email, sub=None, **mudar):
        corpo = {"iss": srv.HUB, "aud": ORIGEM, "exp": time.time() + 3600, "sub": sub or f"google:{email}", "email": email, "nome": email.split("@")[0], "foto": ""}
        corpo.update(mudar)
        msg = f"{b64(json.dumps({'alg': 'EdDSA', 'kid': self.kid}).encode())}.{b64(json.dumps(corpo).encode())}"
        return f"{msg}.{b64(self.priv.sign(msg.encode()))}"


class GpuFalsa:
    def __init__(self):
        self.t = {}  # id -> "rodando" | "pronto" | "erro" | "tempo"
        self.cancelados = []
        self.trava = threading.Lock()

    def iniciar(self, corpo):
        with self.trava:
            id = f"fc-{len(self.t) + 1}"
            self.t[id] = "rodando"
            return id

    def situacao(self, id):
        e = self.t[id]
        if e == "erro":
            raise RuntimeError("estourou a memória da GPU")
        if e == "tempo":
            raise RuntimeError("a separação passou do tempo no servidor")
        return e

    def etapa(self, id):
        return "voz"

    def resultado(self, id):
        assert self.t[id] == "pronto"
        return b"PACOTE-" + id.encode()

    def cancelar(self, id):
        self.cancelados.append(id)
        self.t[id] = "cancelado"


class TesteToken(unittest.TestCase):
    def setUp(self):
        self.c = Chave()

    def conferir(self, t):
        return srv.conferir_token(t, chaves=self.c.jwks)

    def test_token_bom(self):
        eu = self.conferir(self.c.token("Ana@Exemplo.com"))
        self.assertEqual(eu["email"], "ana@exemplo.com")

    def test_recusa(self):
        casos = {
            "assinatura": Chave().token("a@b.c"),  # outra chave, mesmo kid
            "emissor": self.c.token("a@b.c", iss="https://outro.example"),
            "público": self.c.token("a@b.c", aud="https://outro-app.vercel.app"),
            "vencido": self.c.token("a@b.c", exp=time.time() - 1),
            "token malformado": "abc",
        }
        for motivo, t in casos.items():
            with self.assertRaises(ValueError, msg=motivo) as e:
                self.conferir(t)
            self.assertEqual(str(e.exception), motivo)

    def test_corpo_trocado_depois_de_assinar(self):
        cab, _corpo, ass = self.c.token("a@b.c").split(".")
        falso = b64(json.dumps({"iss": srv.HUB, "aud": ORIGEM, "exp": time.time() + 3600, "sub": "x", "email": srv.ADMIN}).encode())
        with self.assertRaises(ValueError):
            self.conferir(f"{cab}.{falso}.{ass}")

    def test_recusa_token_de_localhost(self):
        # a vitrine assina tokens pra localhost (desenvolvimento): não valem em produção
        with self.assertRaises(ValueError):
            self.conferir(self.c.token("a@b.c", aud="http://localhost:5190"))


class TesteJwks(unittest.TestCase):
    def setUp(self):
        srv._jwks.update(chaves=None, em=0.0, forcado=0.0)

    def tearDown(self):
        srv._jwks.update(chaves=None, em=0.0, forcado=0.0)

    def test_kid_desconhecido_busca_no_maximo_1_vez_por_minuto(self):
        c = Chave()
        resposta = json.dumps({"keys": list(c.jwks.values())}).encode()
        chamadas = []

        def abrir(url, timeout):
            chamadas.append(url)
            return io.BytesIO(resposta)

        with mock.patch("urllib.request.urlopen", abrir):
            outra = Chave(kid="desconhecido")
            for _ in range(5):
                with self.assertRaises(ValueError):
                    srv.conferir_token(outra.token("a@b.c"))
        self.assertEqual(len(chamadas), 2)  # a 1ª carga + 1 forçada

    def test_rede_fora_sem_chaves_vira_login_indisponivel(self):
        def falhar(url, timeout):
            raise OSError("sem rede")

        with mock.patch("urllib.request.urlopen", falhar):
            with self.assertRaises(srv.LoginIndisponivel):
                srv.conferir_token(Chave().token("a@b.c"))


class Base(unittest.TestCase):
    def setUp(self):
        self.c = Chave()
        self.salvos = []
        self.banco = srv.Banco(salvar=lambda d: self.salvos.append(json.loads(json.dumps(d))))
        self.gpu = GpuFalsa()
        self.relogio = [1_800_000_000.0]
        web = srv.montar_api(self.banco, self.gpu, conferir=lambda t: srv.conferir_token(t, chaves=self.c.jwks), agora=lambda: self.relogio[0])
        self.web = TestClient(web)

    def como(self, email):
        return {"authorization": f"Bearer {self.c.token(email)}"}

    def eu(self, email):
        return self.web.get("/eu", headers=self.como(email)).json()

    def comecar(self, email, corpo=MP3):
        return self.web.post("/separar", content=corpo, headers=self.como(email))

    def separar_ate_o_fim(self, email):
        r = self.comecar(email)
        self.assertEqual(r.status_code, 200, r.text)
        id = r.json()["id"]
        self.assertEqual(self.web.get(f"/trabalhos/{id}", headers=self.como(email)).json()["estado"], "rodando")
        self.gpu.t[id] = "pronto"
        self.assertEqual(self.web.get(f"/trabalhos/{id}", headers=self.como(email)).json(), {"estado": "pronto"})
        return id


class TesteCota(Base):
    def test_sem_login_nao_entra(self):
        self.assertEqual(self.web.get("/eu").status_code, 401)
        self.assertEqual(self.web.post("/separar", content=MP3).status_code, 401)
        self.assertEqual(self.web.get("/eu", headers={"authorization": "Bearer lixo"}).status_code, 401)
        self.assertEqual(self.gpu.t, {})

    def test_gratis_duas_por_mes(self):
        ana = "ana@exemplo.com"
        self.assertEqual((self.eu(ana)["limite"], self.eu(ana)["bloqueio"]), (2, None))
        self.separar_ate_o_fim(ana)
        id2 = self.separar_ate_o_fim(ana)
        conta = self.eu(ana)
        self.assertEqual((conta["plano"], conta["usadas"], conta["bloqueio"]), ("gratis", 2, "cota"))
        self.assertEqual(self.comecar(ana).status_code, 402)
        self.assertEqual(len(self.gpu.t), 2)  # a 3ª nem chegou na GPU
        self.assertEqual(self.web.get(f"/trabalhos/{id2}/resultado", headers=self.como(ana)).content, b"PACOTE-" + id2.encode())
        self.web.get(f"/trabalhos/{id2}", headers=self.como(ana))
        self.assertEqual(self.eu(ana)["usadas"], 2)

    def test_reserva_ao_comecar_mesmo_sem_consultar(self):
        # o furo da revisão: começar, esperar terminar sem consultar, começar de novo...
        ana = "ana@exemplo.com"
        ids = []
        for _ in range(2):
            r = self.comecar(ana)
            self.assertEqual(r.status_code, 200)
            ids.append(r.json()["id"])
            self.gpu.t[ids[-1]] = "pronto"  # terminou, ninguém consultou
        self.assertEqual(self.comecar(ana).status_code, 402)
        for id in ids:  # e depois baixar tudo
            self.assertEqual(self.web.get(f"/trabalhos/{id}/resultado", headers=self.como(ana)).status_code, 200)
        self.assertEqual(self.eu(ana)["usadas"], 2)
        self.assertEqual(self.banco.d["gratis"][srv.mes_atual(self.relogio[0])], 2)

    def test_pedidos_em_paralelo_nao_furam_a_cota(self):
        ana = "ana@exemplo.com"
        respostas = []

        def pedir():
            respostas.append(self.comecar(ana).status_code)

        fios = [threading.Thread(target=pedir) for _ in range(8)]
        for f in fios:
            f.start()
        for f in fios:
            f.join()
        rodando = [i for i, t in self.banco.d["trabalhos"].items() if t["situacao"] == "rodando"]
        self.assertEqual(len(rodando), 1)  # cada um substituiu o anterior: só 1 na GPU
        for id in self.gpu.t:
            if id not in rodando:
                self.assertIn(id, self.gpu.cancelados)
        conta = self.eu(ana)
        self.assertEqual(conta["usadas"], 1)  # as canceladas devolveram a reserva
        self.assertEqual(sorted(set(respostas)), [200, 429] if 429 in respostas else [200])
        self.assertLessEqual(respostas.count(200), srv.TENTATIVAS_GRATIS_POR_MES)

    def test_nova_substitui_a_que_roda(self):
        ana = "ana@exemplo.com"
        a = self.comecar(ana).json()["id"]
        b = self.comecar(ana).json()["id"]
        self.assertEqual(self.gpu.cancelados, [a])
        self.assertEqual(self.web.get(f"/trabalhos/{a}", headers=self.como(ana)).json()["estado"], "erro")
        conta = self.eu(ana)
        self.assertEqual((conta["usadas"], conta["andamento"]), (1, b))

    def test_falha_tempo_e_cancelamento_devolvem(self):
        ana = "ana@exemplo.com"
        id = self.comecar(ana).json()["id"]
        self.gpu.t[id] = "erro"
        r = self.web.get(f"/trabalhos/{id}", headers=self.como(ana)).json()
        self.assertEqual(r["estado"], "erro")
        self.assertIn("memória", r["mensagem"])

        id = self.comecar(ana).json()["id"]
        self.gpu.t[id] = "tempo"
        self.assertIn("tempo", self.web.get(f"/trabalhos/{id}", headers=self.como(ana)).json()["mensagem"])

        id = self.comecar(ana).json()["id"]
        self.assertEqual(self.web.post(f"/trabalhos/{id}/cancelar", headers=self.como(ana)).status_code, 200)
        self.assertIn(id, self.gpu.cancelados)
        conta = self.eu(ana)
        self.assertEqual((conta["usadas"], conta["andamento"]), (0, None))
        self.separar_ate_o_fim(ana)

    def test_cancelar_depois_de_pronto_nao_devolve(self):
        ana = "ana@exemplo.com"
        id = self.separar_ate_o_fim(ana)
        self.web.post(f"/trabalhos/{id}/cancelar", headers=self.como(ana))
        self.assertEqual(self.eu(ana)["usadas"], 1)
        self.assertEqual(self.web.get(f"/trabalhos/{id}/resultado", headers=self.como(ana)).status_code, 200)

    def test_separacao_perdida_libera_a_conta(self):
        ana = "ana@exemplo.com"
        id = self.comecar(ana).json()["id"]
        self.relogio[0] += srv.PERDIDA_S + 1
        conta = self.eu(ana)
        self.assertEqual((conta["andamento"], conta["usadas"]), (None, 0))
        self.assertIn(id, self.gpu.cancelados)

    def test_teto_de_tentativas(self):
        ana = "ana@exemplo.com"
        for _ in range(srv.TENTATIVAS_GRATIS_POR_MES):
            id = self.comecar(ana).json()["id"]
            self.web.post(f"/trabalhos/{id}/cancelar", headers=self.como(ana))
        self.assertEqual(self.eu(ana)["bloqueio"], "tentativas")
        self.assertEqual(self.comecar(ana).status_code, 429)
        # premium não tem esse teto
        self.web.post("/admin/premium", json={"email": ana}, headers=self.como(srv.ADMIN))
        self.assertEqual(self.comecar(ana).status_code, 200)

    def test_mes_novo_zera(self):
        ana = "ana@exemplo.com"
        self.separar_ate_o_fim(ana)
        self.separar_ate_o_fim(ana)
        self.relogio[0] += 32 * 86400
        self.assertEqual((self.eu(ana)["usadas"], self.eu(ana)["bloqueio"]), (0, None))
        self.separar_ate_o_fim(ana)

    def test_teto_geral_das_gratis(self):
        self.banco.d["gratis"][srv.mes_atual(self.relogio[0])] = srv.TETO_GRATIS_GERAL
        self.assertEqual(self.eu("ana@exemplo.com")["bloqueio"], "teto")
        self.assertEqual(self.comecar("ana@exemplo.com").status_code, 429)
        self.assertEqual(self.comecar(srv.ADMIN).status_code, 200)


class TesteAdmin(Base):
    def test_so_o_admin_libera_premium(self):
        ana = "ana@exemplo.com"
        self.assertEqual(self.web.post("/admin/premium", json={"email": ana}, headers=self.como(ana)).status_code, 403)
        self.assertEqual(self.web.get("/admin/contas", headers=self.como(ana)).status_code, 403)
        r = self.web.post("/admin/premium", json={"email": " Ana@Exemplo.com "}, headers=self.como(srv.ADMIN))
        self.assertEqual(r.json(), {"email": ana, "premium": True})
        conta = self.eu(ana)
        self.assertEqual((conta["plano"], conta["limite"], conta["admin"]), ("premium", None, False))
        for _ in range(4):
            self.separar_ate_o_fim(ana)
        self.web.post("/admin/premium", json={"email": ana, "ativo": False}, headers=self.como(srv.ADMIN))
        # as feitas como premium não gastaram a cota: sobram as 2 grátis do mês
        self.assertEqual(self.eu(ana)["usadas"], 0)
        self.separar_ate_o_fim(ana)
        self.separar_ate_o_fim(ana)
        self.assertEqual(self.comecar(ana).status_code, 402)

    def test_email_invalido(self):
        for ruim in ["", "sem-arroba", "a@b@c", "a b@c.d"]:
            self.assertEqual(self.web.post("/admin/premium", json={"email": ruim}, headers=self.como(srv.ADMIN)).status_code, 400)

    def test_admin_ve_as_pessoas(self):
        for _ in range(3):
            self.separar_ate_o_fim(srv.ADMIN)
        self.separar_ate_o_fim("ana@exemplo.com")
        self.web.post("/admin/premium", json={"email": "novo@exemplo.com"}, headers=self.como(srv.ADMIN))
        d = self.web.get("/admin/contas", headers=self.como(srv.ADMIN)).json()
        self.assertEqual(d["gratis_no_mes"], 1)  # as do admin não entram no teto grátis
        por_email = {p["email"]: p for p in d["pessoas"]}
        self.assertEqual(por_email["ana@exemplo.com"]["usadas"], 1)
        self.assertTrue(por_email["novo@exemplo.com"]["nunca_entrou"])
        self.assertEqual(d["pessoas"][0]["email"], srv.ADMIN)


class TesteEntrada(Base):
    def test_audio_ruim_nem_liga_a_gpu(self):
        ana = "ana@exemplo.com"
        self.assertEqual(self.comecar(ana, b"oi, nao sou audio").status_code, 400)
        self.assertEqual(self.comecar(ana, audio(canais=1)).status_code, 400)
        self.assertEqual(self.comecar(ana, audio(taxa=48000)).status_code, 400)
        self.assertEqual(self.comecar(ana, audio(segundos=0.3)).status_code, 400)
        self.assertEqual(self.gpu.t, {})
        self.assertEqual(self.eu(ana)["usadas"], 0)

    def test_wav_tambem_vale(self):
        self.assertEqual(self.comecar("ana@exemplo.com", audio(formato="WAV")).status_code, 200)

    def test_longa_demais(self):
        ana = "ana@exemplo.com"
        with mock.patch.object(srv, "MAX_MINUTOS", 0.02):
            r = self.comecar(ana, audio(segundos=3))
            self.assertEqual(r.status_code, 400)
            self.assertIn("longa", r.json()["detail"])
        with mock.patch.object(srv, "MAX_BYTES", 1000):
            self.assertEqual(self.comecar(ana).status_code, 413)
        self.assertEqual(self.gpu.t, {})

    def test_ninguem_ve_o_trabalho_do_outro(self):
        id = self.separar_ate_o_fim("ana@exemplo.com")
        bia = self.como("bia@exemplo.com")
        self.assertEqual(self.web.get(f"/trabalhos/{id}", headers=bia).status_code, 404)
        self.assertEqual(self.web.get(f"/trabalhos/{id}/resultado", headers=bia).status_code, 404)
        self.assertEqual(self.web.post(f"/trabalhos/{id}/cancelar", headers=bia).status_code, 404)

    def test_resultado_so_depois_de_pronto(self):
        id = self.comecar("ana@exemplo.com").json()["id"]
        self.assertEqual(self.web.get(f"/trabalhos/{id}/resultado", headers=self.como("ana@exemplo.com")).status_code, 409)

    def test_cors_so_pro_site(self):
        pre = {"access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type"}
        r = self.web.options("/separar", headers={"origin": ORIGEM, **pre})
        self.assertEqual(r.headers.get("access-control-allow-origin"), ORIGEM)
        r = self.web.options("/separar", headers={"origin": "https://outro.example", **pre})
        self.assertIsNone(r.headers.get("access-control-allow-origin"))


class TestePersistencia(Base):
    def test_volta_igual_depois_de_reiniciar(self):
        ana = "ana@exemplo.com"
        self.separar_ate_o_fim(ana)
        self.web.post("/admin/premium", json={"email": "bia@exemplo.com"}, headers=self.como(srv.ADMIN))
        salvo = self.salvos[-1]
        # container novo, lendo o que foi gravado
        banco2 = srv.Banco(json.loads(json.dumps(salvo)))
        web2 = TestClient(srv.montar_api(banco2, self.gpu, conferir=lambda t: srv.conferir_token(t, chaves=self.c.jwks), agora=lambda: self.relogio[0]))
        self.assertEqual(web2.get("/eu", headers=self.como(ana)).json()["usadas"], 1)
        self.assertEqual(web2.get("/eu", headers=self.como("bia@exemplo.com")).json()["plano"], "premium")


class TestePacote(unittest.TestCase):
    def test_empacotar(self):
        import struct

        p = srv.empacotar({"vocals": b"AAA", "drums": b"BB"}, {"taxa": 44100})
        (tam,) = struct.unpack("<I", p[:4])
        cab = json.loads(p[4 : 4 + tam])
        self.assertEqual(cab["partes"], [{"id": "vocals", "bytes": 3}, {"id": "drums", "bytes": 2}])
        self.assertEqual(p[4 + tam :], b"AAABB")


if __name__ == "__main__":
    unittest.main()
