# djset

**Separador de stems para DJs.**

Abra uma música e o djset separa em **voz, bateria, baixo e o resto**. Daí é
mixar: tirar a acapella, montar um instrumental, soltar só a batida, fazer
loop de 4 tempos encaixado no BPM e gravar tudo em WAV.

A separação roda num **servidor com GPU** (Modal), com os melhores modelos
abertos: **Mel-Band RoFormer** pra voz e **HTDemucs** pra bateria e baixo.
Precisa entrar com o Google: são **2 músicas grátis por mês**, e o premium
(sem limite) é liberado pelo admin. Abrir, ouvir, BPM, tom, mixar e exportar
continuam no seu navegador.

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

- **Separação por IA no servidor**: Mel-Band RoFormer "Kim" (voz) e
  HTDemucs ft (bateria e baixo) numa GPU do Modal. Detalhes em
  [docs/SERVIDOR.md](docs/SERVIDOR.md).
- **Login com Google** (pela vitrine): grátis = 2 músicas por mês, premium
  sem limite. O admin libera o premium na janela **Pessoas**.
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
    B --> C[MP3 320 kbps]
    C -->|login Google| D
    subgraph D [Modal]
        E[API em CPU<br/>login e cota] --> F[GPU L4]
        F --> G[Mel-Band RoFormer<br/>voz]
        G --> H[HTDemucs ft<br/>bateria e baixo]
    end
    H --> I[partes em FLAC]
    I --> J[realinha o atraso do MP3<br/>outros = mix − o resto]
    J --> K[player multipista<br/>Web Audio]
    J --> L[WAV / MP3 / ZIP]
```

Até 10/12/2026 o djset rodava o HTDemucs **no navegador** (ONNX, WebAssembly):
grátis e sem servidor, mas uns 3,5x a duração da música num notebook comum, e
a acapella saía suja. A história e as medições desse motor estão em
[docs/ARQUITETURA.md](docs/ARQUITETURA.md) e em
[docs/PESQUISA-MODELOS.md](docs/PESQUISA-MODELOS.md).

### Pra testar sem música sua

`tools/musica_demo.py` gera uma faixa de 124 BPM em Mi menor, livre de
direitos, com uma voz sintetizada por formantes. As capturas acima foram
feitas com ela (ainda com o motor antigo, no navegador).

## Rodar

```bash
npm install
npm run dev      # http://localhost:5190
npm test         # testes de unidade
npm run build    # gera dist/
```

O servidor da separação tem os próprios comandos e testes: ver
[docs/SERVIDOR.md](docs/SERVIDOR.md).

## Estrutura

```
servidor/         API e separação no Modal (python) + testes da API
src/
  conta/          login com Google (pela vitrine) e cliente da API
  separation/     manda pro servidor, acompanha e monta os 4 stems
  dsp/            FFT e STFT (usadas na análise de BPM e tom)
  audio/          decodificação, player, mixagem, WAV, MP3, ZIP, exportação
    analise/      BPM, tom (Camelot), picos da onda
  estado/         store, estado do app, histórico (IndexedDB), preferências
  ui/             componentes (biblioteca, trilhas, ondas, player, exportar...)
  styles/         tema escuro, um arquivo por área da tela
tools/            ferramentas do motor antigo (export ONNX) e medições
tests/            vitest
```

## Créditos

- **Mel-Band RoFormer**: Ju-Chiang Wang, Wei-Tsung Lu e Minz Won (ByteDance),
  *Mel-Band RoFormer for Music Source Separation* (2023); pesos "Kim" de
  Kimberley Jensen, MIT.
- **Demucs / HTDemucs**: Simon Rouard, Francisco Massa e Alexandre Défossez,
  *Hybrid Transformers for Music Source Separation* (ICASSP 2023). Meta, MIT.
- **audio-separator** (nomadkaraoke), MIT.
- **LAME** (MP3), via wasm-media-encoders. LGPL / MIT.
- **Perfis de tonalidade**: Krumhansl e Kessler (1982).
- Fontes **Silkscreen** (Jason Kottke) e **VT323** (Peter Hull), OFL 1.1.

Licença MIT. Use pra mixar, estudar e se divertir; respeite os direitos das
músicas que você separar.
