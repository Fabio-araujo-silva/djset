# djset

**Separador de stems para DJs, direto no navegador.**

Abra uma música e o djset separa em **voz, bateria, baixo e o resto**. Daí é
mixar: tirar a acapella, montar um instrumental, soltar só a batida, fazer
loop de 4 tempos encaixado no BPM e gravar tudo em WAV.

Tudo roda **no seu computador**: o arquivo nunca sai do navegador, não tem
servidor, não tem conta, e depois da primeira visita funciona offline.

![djset com a música de demonstração separada por IA](docs/img/separado.png)

<table>
<tr>
<td width="62%"><img src="docs/img/acapella.png" alt="Preset acapella: só a voz tocando, os outros stems apagados"></td>
<td><img src="docs/img/celular.png" alt="djset no celular"></td>
</tr>
<tr>
<td>Preset <b>acapella</b>: só a voz soa, as outras trilhas apagam.</td>
<td>No celular, a mesma tela em coluna, com o player embaixo.</td>
</tr>
</table>

## O que tem

- **Separação por IA** com o **HTDemucs (Demucs v4, Meta)**, o modelo
  aberto de referência em separação de fontes musicais, rodando no navegador
  com ONNX Runtime Web (WebAssembly, multi-thread).
- **Uma trilha por stem**, como nos apps de separação: volume em dB, mute,
  solo, nível e download em cada linha, com a forma de onda ao lado; presets
  de um toque (acapella, instrumental, batida, sem bateria).
- **Biblioteca** das músicas já separadas, com **BPM e tom** de cada uma: as
  últimas reabrem na hora, sem rodar a IA de novo.
- **Player fixo embaixo**, com posição, ±5 s e os loops.
- **Análise de pista**: BPM com precisão de centésimos (e ½/×2 pra corrigir
  oitava) e tom na **roda Camelot** (8A, 11B...) pra mixagem harmônica.
- **Auto-loop** de 1, 4, 8 e 16 tempos encaixado na grade de batidas, ou
  arraste na onda pra um loop livre.
- **Um método só**: a IA. Sem escolher motor nem qualidade, é soltar a
  música e apertar Separar.
- **Exportar** em **WAV** (24 bits, sem perda) ou **MP3** (320 kbps):
  stem por stem, acapella, instrumental ou tudo num .zip.
- Atalhos de teclado de DJ (aperte `?` no app).

## Como funciona

```mermaid
flowchart LR
    A[arquivo de áudio] --> B[decodeAudioData<br/>44,1 kHz estéreo]
    B --> C[Web Worker]
    subgraph C [Web Worker]
        D[fatias de 7,8 s<br/>com sobreposição] --> E[STFT em TypeScript]
        E --> F[HTDemucs ONNX<br/>onnxruntime-web]
        D --> F
        F --> G[iSTFT + ramo de tempo]
        G --> H[soma com peso triangular]
    end
    H --> I[4 stems]
    I --> J[player multipista<br/>Web Audio]
    I --> K[WAV / ZIP]
```

O HTDemucs tem dois ramos: um no tempo (a onda) e um na frequência (o
espectrograma), que conversam por um transformer. O exportador do PyTorch não
exporta STFT complexa, então ela foi **reescrita em TypeScript** e fica fora
do grafo ONNX. Pra o modelo receber exatamente o que recebia no treino, a STFT
em TS é testada contra o PyTorch (erro relativo < 1e-5), e o pipeline inteiro
é comparado com o `demucs` oficial em Python: **57 a 61 dB de SDR** entre os
dois, ou seja, a mesma separação.

Os pesos viajam em **float16** (84 MB em vez de 167) e são expandidos pra
float32 no navegador; a diferença pra os pesos originais fica acima de 60 dB
de SDR, inaudível. Cada parte tem sha256 conferido e fica no Cache Storage.

Detalhes em [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

### Quanto demora

A IA processa a música em segmentos de 7,8 s. Numa CPU de notebook comum
(i3 de 10ª geração, 4 threads) leva **cerca de 3,5x a duração da música**:
uns 14 minutos para uma faixa de 4 minutos (medido no Chrome: 17 a 20 s por segmento de 7,8 s). Em CPUs mais fortes cai bem. Pra
acelerar, marque um loop e separe **só o trecho**.

### Pra testar sem música sua

`tools/musica_demo.py` gera uma faixa de 124 BPM em Mi menor, livre de
direitos, com uma voz sintetizada por formantes que o Demucs reconhece como
voz. As capturas acima foram feitas com ela.

## Rodar

```bash
npm install
npm run dev      # http://localhost:5190
npm test         # testes de unidade
npm run build    # gera dist/
```

O servidor precisa mandar os cabeçalhos de isolamento (o `vite` já manda),
senão o navegador não libera `SharedArrayBuffer` e a IA roda em 1 thread:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

### Testes de paridade com o Demucs original

```bash
python -m venv tools/.venv
tools/.venv/Scripts/pip install -r tools/requirements.txt   # Linux/mac: bin/pip
tools/.venv/Scripts/python tools/referencia.py               # separa um trecho em python
DJSET_MODELO=1 npx vitest run tests/modelo.e2e.test.ts       # compara com o TS
```

### Reexportar o modelo

```bash
tools/.venv/Scripts/python tools/exportar_onnx.py --saida public/models/htdemucs
tools/.venv/Scripts/python tools/verificar_onnx.py --pasta public/models/htdemucs
```

## Estrutura

```
src/
  dsp/            FFT, STFT/iSTFT compatíveis com o torch, mediana deslizante
  separation/
    demucs/       spec do HTDemucs, fatias, normalização, laço, sessão ONNX
    worker.ts     roda a separação fora da thread da interface
  audio/          decodificação, player, mixagem, WAV, MP3, ZIP, exportação
    analise/      BPM, tom (Camelot), picos da onda
  estado/         store, estado do app, histórico (IndexedDB), preferências
  ui/             componentes (biblioteca, trilhas, ondas, player, exportar...)
  styles/         tema escuro, um arquivo por área da tela
tools/            export e verificação do modelo (python)
tests/            vitest, incluindo paridade com o PyTorch
public/models/    o HTDemucs em ONNX + pesos fp16
```

## Créditos

- **Demucs / HTDemucs**: Simon Rouard, Francisco Massa e Alexandre Défossez,
  *Hybrid Transformers for Music Source Separation* (ICASSP 2023). Meta, MIT.
- **ONNX Runtime Web**: Microsoft, MIT.
- **LAME** (MP3), via wasm-media-encoders. LGPL / MIT.
- **Perfis de tonalidade**: Krumhansl e Kessler (1982).
- Fontes **Silkscreen** (Jason Kottke) e **VT323** (Peter Hull), OFL 1.1.

Licença MIT. Use pra mixar, estudar e se divertir; respeite os direitos das
músicas que você separar.
