# Servidor do djset (Modal)

Desde 10/12/2026 a separação roda num servidor com GPU, no
[Modal](https://modal.com), e só pra quem entrou com o Google. Um método só,
como antes: o motor no navegador (HTDemucs em ONNX) saiu.

Código: [`servidor/djset_modal.py`](../servidor/djset_modal.py). Testes da API:
[`servidor/teste_api.py`](../servidor/teste_api.py).

## Modelos

| Parte | Modelo | Origem | Licença |
| --- | --- | --- | --- |
| voz | Mel-Band RoFormer "Kim" | Hugging Face `KimberleyJSN/melbandroformer` (`MelBandRoformer.ckpt`, 870 MB) | MIT |
| bateria e baixo | HTDemucs ft (Meta) | releases do `audio-separator` | MIT |
| outros | o que sobra: mix − voz − bateria − baixo | refeito no navegador | — |

O RoFormer tira a voz da mixagem. O HTDemucs ft roda em cima do instrumental
(mix − voz) e devolve bateria e baixo. O "outros" é a sobra: o servidor manda
uma versão (que o navegador usa pra medir o atraso do MP3, ver abaixo) e o
navegador o refaz a partir da música original, então os 4 stems somam
exatamente a música original. O
`audio-separator` (0.49.1) carrega os dois modelos; a normalização de volume
dele fica desligada pra não quebrar essa soma.

O checkpoint baixado do Hugging Face tem o mesmo sha256 que o
`audio-separator` publica pra `vocals_mel_band_roformer.ckpt`
(`87201f4d…59e`), por isso ele é gravado com esse nome no volume.

## Quem pode usar

- **Login:** o token da vitrine (Ed25519, ver `fabio-araujo/docs/login.md`).
  O servidor confere assinatura, emissor, validade e o público (`aud`), que
  tem que ser `https://djset-fabio-araujo.vercel.app`. Tokens que a vitrine
  assina pra `localhost` **não** valem aqui.
- **Grátis:** 2 músicas por mês (mês em UTC). A música fica reservada ao
  começar a separação e volta se ela falhar ou for cancelada; depois de
  pronta, conta, mesmo que ninguém a baixe. Reabrir da biblioteca não gasta.
  "Só o loop" conta como uma música.
- **Premium:** sem limite. Só o admin (`araujo.fabio@usp.br`) libera ou tira,
  pelo e-mail, na janela **Pessoas** do app. Dá pra liberar antes de a
  pessoa entrar pela primeira vez.
- **Admin:** sem limite, vê todo mundo.
- **Freios de gasto:** uma separação por vez por conta (começar outra
  cancela a anterior, sem cobrar); músicas de até 12 minutos (o áudio é
  conferido antes de ligar a GPU); conta grátis começa no máximo 6 por mês,
  contando as canceladas (`TENTATIVAS_GRATIS_POR_MES`), pra ninguém deixar a
  GPU ligada de graça começando e cancelando; no máximo 300 separações
  grátis por mês somando todas as contas (`TETO_GRATIS_GERAL`); no máximo 2
  GPUs ligadas ao mesmo tempo. Uma separação que some (passou de 30 min) é
  cancelada e devolvida.

Contas, premium e cota ficam num JSON (`/dados/banco.json`) no `modal.Volume`
`djset-dados`, que não expira. A API roda num container só
(`max_containers=1`), com o banco na memória e uma trava: conferir a cota,
reservar e ligar a GPU acontecem juntos, então pedidos em paralelo não furam
a cota. Cada mudança é gravada no volume.

| Campo | Valor |
| --- | --- |
| `contas[<sub>]` | e-mail, nome, foto, usos e tentativas por mês, separação em andamento |
| `premium[<email>]` | premium liberado (por quem e quando) |
| `trabalhos[<id>]` | de quem, mês, se é grátis, situação (rodando, pronto, erro, cancelado); some 30 dias depois |
| `gratis[<AAAA-MM>]` | separações grátis prontas no mês, somando todo mundo |

O `modal.Dict` `djset-etapas` guarda só a etapa de cada trabalho (fila, voz,
banda, empacotando, pronto). O Dict apaga entradas paradas há 7 dias, por isso
as contas não ficam nele.

## API

`https://fabio-araujo-silva--djset-api.us-east.modal.run` (CPU; a GPU só liga
quando alguém manda uma música).

| Rota | O que faz |
| --- | --- |
| `GET /saude` | `{ ok: true }`, sem login |
| `GET /eu` | plano, quanto usou, o limite do mês e o `bloqueio` (`cota`, `teto`, `tentativas` ou `null`) |
| `POST /separar` | corpo = MP3 (ou WAV) estéreo 44,1 kHz, até 12 min e 40 MB; devolve `{ id }`. 400 áudio inválido, 402 sem cota, 413 longa demais, 429 teto do mês |
| `GET /trabalhos/{id}` | `rodando` (com a etapa), `pronto` ou `erro` |
| `GET /trabalhos/{id}/resultado` | o pacote: `[4 bytes: tamanho][JSON][FLAC voz][FLAC bateria][FLAC baixo][FLAC outros]` |
| `POST /trabalhos/{id}/cancelar` | desliga o trabalho e não conta a música |
| `GET /admin/contas` | só admin: todo mundo, uso do mês e total |
| `POST /admin/premium` | só admin: `{ email, ativo }` |

## Envio em MP3 e o realinhamento

Um pedido web no Modal tem 150 s pra terminar. Em WAV, uma música de 12 min
são 127 MB, e numa conexão comum o envio não cabe. O navegador manda MP3 320
kbps (uns 2,3 MB por minuto, 28 MB em 12 min), feito pelo mesmo codificador da
exportação. A perda do MP3 a 320 não muda a separação de forma audível.

O MP3 chega com silêncio a mais no começo (1105 amostras: 576 do codificador
LAME e 529 do decodificador do servidor). O navegador mede esse atraso, em vez
de confiar no número: a soma das 4 partes é a mixagem que o servidor
decodificou, e ele procura, no trecho mais forte da música, o deslocamento em
que ela bate com a original (`acharAtraso` em `src/separation/pacote.ts`).
Música alta demais vai com volume reduzido (o MP3 cortaria acima de 0 dBFS), e
as partes voltam ao volume certo. Testado com MP3 de verdade lido pelo
decodificador do servidor: a voz realinhada fica a 37 dB (música normal) e
44 dB (música estourando) da esperada.

Se a rede piscar no meio, o navegador tenta de novo (6 vezes, esperando cada
vez mais). Se desistir, cancela no servidor, e a música não conta. Depois de
pronta, "Cancelar" some: ela já contou e só falta baixar. Se abrirem outra
música nesse meio-tempo, o resultado vai pra biblioteca com o nome certo.

## Custo (estimativa, não medido na GPU)

GPU L4 a US$ 0,74/h (`modal billing rates`, 10/12/2026). Chute: 20 a 60 s
por música de 3 a 4 min, mais uns 30 s quando a GPU está desligada e precisa
subir. Dá **menos de US$ 0,02 por música**. A GPU desliga 60 s depois do
último pedido. A API roda em CPU e custa centavos.

O ensaio completo na CPU do Modal (6 s de áudio sintético em MP3, os dois
modelos de verdade) levou 34 s e conferiu o pacote. **A GPU ainda não foi usada**: a
primeira separação de verdade vai mostrar o tempo e o custo reais.

## Comandos

```bash
modal run servidor/djset_modal.py::baixar_pesos   # uma vez: pesos pro volume djset-pesos (CPU)
modal run servidor/djset_modal.py::ensaio_cpu     # pipeline inteiro na CPU, áudio sintético
modal deploy servidor/djset_modal.py              # publica ou atualiza a API
modal app stop djset                              # tira tudo do ar

# testes da API, sem Modal (banco e GPU falsos, token Ed25519 de verdade)
pip install fastapi httpx cryptography soundfile numpy modal
python -m unittest servidor/teste_api.py
```

O site aponta pro endereço da API em `src/conta/api.ts` (`API_PADRAO`). Pra
outro servidor, build com `VITE_DJSET_API=<url>`.
