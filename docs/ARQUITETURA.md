# Arquitetura do djset

Este documento explica as decisões técnicas por trás do djset e onde cada
coisa mora no código.

> **Desde 10/12/2026 a separação roda no servidor** (Modal, GPU), com login
> e cota: ver [SERVIDOR.md](SERVIDOR.md). As seções sobre o HTDemucs no
> navegador (ONNX, STFT em TypeScript, fatias, threads) ficam como registro
> do motor antigo, que saiu do código.

## Por que tudo no navegador

A pedido do projeto, nada de servidor: o áudio nunca sai da máquina, não há
custo de GPU, e a página estática pode ser hospedada em qualquer lugar. O
preço é velocidade. A IA roda na CPU via WebAssembly, e numa máquina modesta
leva alguns minutos por música. Por isso existem o histórico e a separação
só do trecho do loop.

## O modelo: HTDemucs

O [HTDemucs](https://github.com/adefossez/demucs) (Demucs v4) é um U-Net
híbrido: um ramo trabalha na forma de onda, outro no espectrograma, e um
transformer cruzado no gargalo troca informação entre os dois. Ele separa em
`drums`, `bass`, `other` e `vocals`, nessa ordem.

Entre os modelos abertos, a família RoFormer (BS-/Mel-RoFormer) tem SDR de
voz um pouco maior, mas é várias vezes mais pesada; para rodar numa CPU de
navegador, o HTDemucs é o melhor equilíbrio entre qualidade e custo.

### Export para ONNX (`tools/exportar_onnx.py`)

Três obstáculos:

1. **STFT complexa não exporta.** O `torch.onnx` falha em `torch.stft` com
   `return_complex=True`. Solução: o grafo exportado começa depois do
   `_spec`/`_magnitude` e termina antes do `_mask`/`_ispec`. Ele recebe o
   áudio (`mix [1,2,L]`) e o espectro já com real/imaginário como canais
   (`mag [1,4,2048,336]`), e devolve o espectro de cada fonte
   (`spec [1,4,4,2048,336]`) e o ramo de tempo (`wave [1,4,2,L]`).
2. **Fast path da atenção.** Em modo eval, o `nn.MultiheadAttention` vira o
   operador nativo `_native_multi_head_attention`, que não tem export. O
   script desliga com `torch.backends.mha.set_fastpath_enabled(False)`.
3. **Tamanho.** Os pesos float32 têm 167 MB. Eles são gravados em float16
   num arquivo externo (84 MB), fatiado em partes de 16 MB (passa em qualquer
   hospedagem estática). O grafo continua declarando float32 e os offsets de
   float32; o navegador expande as metades antes de abrir a sessão.

`tools/verificar_onnx.py` roda o grafo (com os pesos que passaram por fp16)
no onnxruntime e compara com o PyTorch: SDR de 60 a 89 dB por fonte.

### A STFT em TypeScript (`src/dsp`, `src/separation/demucs/spec.ts`)

- `fft.ts`: FFT radix-2 iterativa com twiddles e bit-reversal em cache.
- `stft.ts`: janela de Hann periódica, `normalized=True` (escala 1/√n),
  `center=True` com reflexão; iSTFT por overlap-add dividido pelo envelope
  da janela², como o `torch.istft`.
- `spec.ts`: o enchimento próprio do HTDemucs. Reflete 1,5·hop de cada lado,
  descarta o bin de Nyquist e os 2 frames extras de cada ponta, pra o número
  de frames ser exatamente ceil(L/hop) e alinhar com o ramo de tempo.

`tests/paridade-torch.test.ts` compara com fixtures geradas pelo próprio
HTDemucs (`tools/gerar_fixtures.py`): erro relativo < 1e-5.

### Fatias e montagem (`segmentos.ts`, `separar.ts`)

Port do `apply_model` com `split=True, shifts=0, overlap=0.25`:

1. normaliza a música pela média e desvio da mixagem mono;
2. corta em segmentos de 343 980 amostras (7,8 s) com passo de 75%;
3. cada segmento é centralizado com o áudio vizinho de verdade (e zeros
   fora da música), igual ao `TensorChunk.padded`;
4. o resultado é somado com peso triangular e dividido pela soma dos pesos,
   o que esconde as bordas de cada segmento, onde o modelo erra mais;
5. desfaz a normalização.

`tests/modelo.e2e.test.ts` roda esse pipeline com o onnxruntime-web (o
mesmo do navegador) e compara com o `demucs` em Python: 57 a 61 dB de SDR.

## Threads e isolamento

O onnxruntime-web só usa várias threads com `SharedArrayBuffer`, que exige
página *cross-origin isolated* (cabeçalhos COOP/COEP). Sem isso cai pra 1
thread, e o LED "MULTI-CORE" do app fica âmbar pra avisar.

A separação roda num Web Worker (`src/separation/worker.ts`), então a tela
segue respondendo e a música continua tocando enquanto a IA trabalha. O
cancelamento vale ao fim do segmento em andamento.

## Um método só

Já houve três motores (IA, um Spleeter "leve" e um modo clássico por HPSS).
Ficou só a IA: menos escolha, menos código, e a melhor voz. Quem tem pressa
separa só o trecho do loop.

## Experimento: limpar mais a acapella (descartado)

Pedido de uma DJ: a acapella saía "com instrumento". Dois truques baratos
foram medidos com `tools/medir_acapella.py` em 16 trechos de 7 s do
MUSDB18 (test), que vêm com a voz isolada de gabarito:

| variante | SDR da voz | SIR (vazamento) |
|---|---|---|
| htdemucs puro | 8,90 dB | 20,6 dB |
| + máscara de Wiener (\|S\|², STFT 4096) | 8,22 dB | 20,2 dB |
| segundo passe da IA na voz | 8,88 dB | 20,6 dB |
| segundo passe + Wiener | 8,90 dB | 20,7 dB |

Nenhum ajuda: a voz do Demucs já sai no limite do modelo. A acapella
"suja" vinha dos motores LEVE (Spleeter) e RÁPIDO (HPSS), que vazavam bem
mais; por isso ficou só a IA. Ir além exige um modelo maior (RoFormer),
pesado demais pra CPU de navegador hoje.

## Exportação (`src/audio/exportar.ts`, `wav.ts`, `mp3.ts`)

Dois formatos: **WAV 24 bits** (sem perda) e **MP3 320 kbps CBR**, pelo
LAME compilado em WebAssembly (`wasm-media-encoders`, ~66 KB gzip, baixado
só na primeira exportação em MP3). O MP3 é codificado em blocos de
147 456 amostras, cedendo a vez pra tela entre eles. Nos dois, se o pico
passar de 0 dBFS o arquivo inteiro desce de ganho (nada de limitador).

## Histórico (`src/estado/historico.ts`)

IndexedDB com duas lojas de mesma chave (SHA-256 do arquivo + sobreposição
+ trecho): `faixas` guarda a ficha (nome, duração, BPM, tom, quando) das
últimas 60, e `separacoes` guarda os stems em float16 das últimas 4 (~170 MB
por música de 4 min). Reabrir uma faixa da lista soma os stems pra refazer
a mixagem e recalcula BPM e tom.

## Análise

- **BPM** (`audio/analise/bpm.ts`): fluxo espectral com compressão log,
  autocorrelação com prior log-normal em 128 BPM (pra acertar a oitava), e
  refino por pente de 16 períodos em passos de 0,01 BPM. A fase da grade usa
  o fluxo linear, porque o log adianta o pico do ataque.
- **Tom** (`audio/analise/tom.ts`): cromagrama de 55 Hz a 2 kHz, correlação
  com os perfis de Krumhansl-Kessler nos 24 tons, saída em notação Camelot.

## Interface

Sem framework: um `h()` pra montar DOM e um store observável
(`estado/store.ts`). Os componentes assinam só o pedaço do estado que usam.

A tela segue o modelo dos apps de separação de stems: uma **biblioteca**
(enviar música e reabrir as já separadas) e a **música aberta**, com o cartão
de separação, uma trilha por stem (controles à esquerda, onda à direita, na
mesma régua de tempo) e o **player fixo** no rodapé. Exportar abre uma janela
com o formato (WAV ou MP3) e o que baixar.

O tema escuro foi pensado pra ser barato de pintar, inclusive sem aceleração
de GPU: nada de `backdrop-filter` nem sombra difusa grande, formas de onda num
canvas redesenhado só quando muda dado, tamanho ou mute. A cada quadro só a
cabeça de leitura (transform) e o nível de cada trilha (transform) mudam; o
tempo do player muda 4 vezes por segundo.

## Experimento: quantização int8 (descartada)

`tools/quantizar.py` testa a quantização dinâmica int8 do grafo. Medido no
i3-1005G1 (4 threads), por segmento de 7,8 s:

| variante | onnxruntime nativo | onnxruntime-web (wasm) | SDR do espectro vs fp32 |
|---|---|---|---|
| fp32 | 7,1 s | 22,3 s | — |
| int8 só nas MatMul (transformer) | 5,4 s | 19,0 s | 31,7 dB |
| int8 em MatMul + Conv | 73,5 s | — | 1,6 dB |

No WebAssembly o ganho é de só 1,17x e a saída já diverge de forma
mensurável; quantizar as convoluções é mais lento e destrói o espectro.
Por isso o djset usa os pesos em fp32 (transportados em fp16, que não muda
a saída de forma audível). Vale notar também a distância entre o runtime
nativo e o wasm (~3x): é o preço de rodar no navegador sem GPU.
