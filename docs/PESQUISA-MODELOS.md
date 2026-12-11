# Pesquisa: modelo de separação com melhor qualidade e custo-benefício

Data: 06/12/2026. Motivo: a acapella do djset sai suja (retorno de uma DJ que
testou). Hoje usamos um método só, o **HTDemucs (Demucs v4, Meta, 2022)**, no
navegador, na CPU (onnxruntime-web, WASM).

## Problemas do modelo atual (HTDemucs)

1. **Acapella suja**: sobra chimbal, prato e sintetizador na voz. Na nossa
   medição (amostras de 7 s do MUSDB, `tools/medir_acapella.py`) a voz fica em
   **~8,9 dB de SDR**; os melhores modelos de hoje chegam a 11–12 dB.
2. **Lento**: no i3 de 4 núcleos, ~3 min por minuto de música (a demo de 40 s
   levou 117 s). Na bateria do notebook fica pior. O WASM do navegador é ~3x
   mais lento que o mesmo modelo rodando nativo.
3. **Só 4 partes**: guitarra, piano e backing vocal vão pra "outros" (o
   backing às vezes vaza pra voz).
4. **Download de ~90 MB** na 1ª vez.
5. **Defasado**: o estado da arte hoje é a família **RoFormer**.

O que já foi tentado e descartado: filtro de Wiener depois da separação
(piorou de 8,90 pra 8,22 dB).

## Placar de qualidade da voz

SDR = quanto maior, mais limpa a acapella. As fontes **não usam o mesmo
teste**, então compare com cuidado.

| Modelo | Voz (SDR) | Onde foi medido | Pesos liberados? | Tamanho |
|---|---|---|---|---|
| Ensemble do MVSep (2026.11.20) | 12,48 | placar Multisong do MVSep (100 músicas) | não, só no site deles | — |
| BS-RoFormer 124 bandas (MVSep, 2026.07) | 12,33 | placar Multisong | não | — |
| BS-RoFormer "Leap Xe" (unwa) | 11,79 | placar Multisong | não confirmado | — |
| BS-RoFormer ft1 (anvuew) | 11,54 | placar Multisong | não confirmado | — |
| Mel-Band RoFormer "Kim" | 12,08 | card do modelo (50 prévias do MUSDB18, mediana) | sim, MIT | 464 MB (fp16) |
| SCNet-large | 11,00 | card do Kim (mesmo teste) | sim | — |
| iZotope RX 12 Music Rebalance | 10,89 | card do Kim (mesmo teste) | comercial | — |
| **HTDemucs (o nosso)** | **~8,9** | nossa medição (amostras de 7 s do MUSDB) | sim | 90 MB |

Não achei o Kim, o HTDemucs nem o SCNet XL puro nas primeiras 60 linhas do
placar do MVSep (de 76 páginas).

## Rodar no navegador (grátis, a música não sai do PC)

| Modelo | Tamanho | Licença | Partes | Velocidade publicada |
|---|---|---|---|---|
| Mini BS-RoFormer V2.5 (HiDolen, 46,2 M parâmetros) | 96,5 MB (fp16) | MIT | 4 (voz, bateria, baixo, outros) | WASM, 8 núcleos: ~1–2 min por min de música |
| Mel-Band RoFormer Duality, versão aluno (musetric) | 213 MB | Apache-2.0 | 2 (voz, instrumental) | WASM, 8 núcleos: ~1–2 min por min; voz 0,8 dB pior que a versão completa |
| Mel-Band RoFormer Duality, completo (musetric) | 456 MB | Apache-2.0 | 2 | WebGPU, RTX 3060: ~1,9 s por janela de 11 s |
| Mel-Band RoFormer Kim (audiojs) | 464 MB | MIT | 1 (voz; instrumental = mix − voz) | WebGPU, M4 Max: 3,0 s por segmento de 8 s; CPU: 9 s por segmento |
| BS-RoFormer SW 6 partes | 353 MB | licença dos pesos **não verificada** | 6 (+ guitarra e piano) | WASM, 8 núcleos: ~6,5 min por min |

Observações:
- No i3 de 4 núcleos do usuário, tudo deve ficar **2–4x mais lento** que os
  números acima (estimativa, não medido).
- O Chrome do usuário renderiza sem aceleração de GPU, então o caminho WebGPU
  provavelmente não vale lá: conta o WASM.
- O Kim completo no navegador, só na CPU, deve ficar lento demais.
- Tudo usa 44,1 kHz; janelas de ~8 s (Kim) ou ~11 s (os da musetric).

## Rodar em servidor com GPU (melhor qualidade, mas a música sai do PC)

| Opção | Preço |
|---|---|
| Modal, GPU T4 | US$ 0,000150/s (≈ US$ 0,54/h) |
| Modal, GPU L4 | US$ 0,000206/s (≈ US$ 0,74/h) |
| Modal, GPU A10 | US$ 0,000275/s (≈ US$ 0,99/h) |
| music.ai (API do Moises), voz | US$ 0,10/min (plano Professional: US$ 0,095) |
| music.ai, instrumental | US$ 0,05/min |
| music.ai, stems musicais (voz, bateria, baixo...) | US$ 0,07/min cada |

- Com o Kim ou o Leap Xe numa L4 do Modal, a estimativa é **menos de 1
  centavo de dólar por música** (estimativa, não medido).
- Na API do Moises, uma música de 3 min com voz sai por ~US$ 0,25 a 0,30.
- Regra do usuário: GPU do Modal só ele liga; nada de rodar inferência paga
  pra testar.

## Recomendação

- **Melhor custo-benefício pra acapella limpa:** Mel-Band RoFormer Kim (ou o
  Leap Xe, se a licença dos pesos for confirmada) num servidor próprio com
  GPU.
- **Se tudo continuar no navegador:** o mais promissor é o **Mini BS-RoFormer
  V2.5**, que mantém as 4 partes e continua sendo um método só. Falta medir a
  qualidade dele.

## Próximo passo proposto

Medir no PC do usuário, sem gastar GPU, com `tools/medir_acapella.py`:
**Mini V2.5**, **Duality aluno** e **Kim**. Pra cada um: SDR da voz e tempo
por minuto de música no i3. Download necessário, todos do Hugging Face:

- Mini BS-RoFormer V2.5: 96,5 MB
- Duality aluno: 218 MB
- Kim: 464 MB

Total ~780 MB. **Aguardando o ok do usuário pra baixar.**

## Fontes

- [Placar Multisong do MVSEP (voz)](https://mvsep.com/quality_checker/multisong_leaderboard?sort=vocals)
- [Novidades do MVSEP](https://mvsep.com/pt/news)
- [audiojs/mel-roformer (Kim, SDR e velocidade)](https://huggingface.co/audiojs/mel-roformer)
- [musetric/mel-band-roformer-duality-student-onnx](https://huggingface.co/musetric/mel-band-roformer-duality-student-onnx)
- [musetric/aname-mel-band-roformer-duality-onnx](https://huggingface.co/musetric/aname-mel-band-roformer-duality-onnx)
- [silverdaw/mel-band-roformer-vocals-onnx](https://huggingface.co/silverdaw/mel-band-roformer-vocals-onnx)
- [liminal-stemsplit PR #8 (RoFormer no navegador, tempos em WASM)](https://github.com/myaiplug/liminal-stemsplit/pull/8)
- [Guia BS-RoFormer / Mel-Band RoFormer](https://tomodahinata.com/en/blog/bs-roformer-mel-band-roformer-vocal-separation-guide)
- [Preços do Modal](https://modal.com/pricing)
- [Preços do music.ai](https://music.ai/pricing/)
- [Comparação de APIs de stems 2026](https://dev.to/stevecase430/ai-stem-splitter-api-comparison-2026-stemsplit-vs-lalalai-vs-moises-with-benchmarks-372l)
