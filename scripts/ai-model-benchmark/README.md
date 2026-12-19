# Benchmark de modelos gratuitos de IA (OpenRouter)

Ferramenta para comparar modelos gratuitos da OpenRouter usando os agentes reais do
produto: `riskSuggestionAgent`, `riskAssessmentAgent` e `controlMeasureAgent`. Cada
modelo roda sozinho, sem reserva e sem retry, com 12 casos sintéticos (4 cenários ×
3 agentes). Não há nome de pessoa nem de empresa nos casos.

Comando: `npm run ai:benchmark -- <run|report|blind> [opções]`

## Pré-requisitos

- `OPENROUTER_API_KEY` definida em `.env.local` (ou `.env`). O script carrega os dois
  arquivos com `dotenv`.
- Conta OpenRouter com a cota de modelos gratuitos ativa (`GET /api/v1/key`).
- Só entra id terminado em `:free`. Qualquer outro é recusado na linha de comando e de
  novo antes de cada envio.
- Os modelos precisam ser gratuitos de verdade: o catálogo tem que mostrar preço zero
  em todos os campos e o endpoint precisa ter um provedor. Modelo que não passa é
  recusado antes de qualquer chamada de chat.

A chave nunca é gravada: nem no JSONL, nem no `ledger.json`, nem nas amostras cegas,
nem em mensagens de erro ou logs. Mensagens e `console.error` passam por redação antes
de sair.

## Cota e teto diário

- O teto do dia UTC é **30% do `limit`** de `free_model_daily_requests`, arredondado
  para baixo. Se o `limit` não vier, o teto é **15** (30% do menor plano, 50 por dia).
- O saldo do dia = teto − chamadas já feitas hoje pelo benchmark (registro local).
  Quando `remaining` vier na resposta, o saldo também nunca passa dele.
- Toda requisição HTTP de chat conta, inclusive a que falha. A contagem é gravada
  **antes** do envio, então uma queda ou Ctrl+C não perde chamadas. Requisições para
  `/models`, `/endpoints` e `/key` não contam.
- Uma requisição que estouraria o teto é bloqueada e a rodada encerra com aviso. Esse
  bloqueio não vira falha do modelo no JSONL.
- O intervalo mínimo entre requisições HTTP é de 4 s. A espera antes da primeira requisição do caso fica fora do tempo medido.
- Parada total em 401, 402, 403 e em 429 com corpo `free-models-per-day` ou
  `free-models-per-min`. Um 429 do provedor (sem esse corpo) é só falha do modelo e a
  execução segue.

## Comandos

### `run`

```bash
npm run ai:benchmark -- run \
  --models "qwen/qwen3-coder:free,meta-llama/llama-3.3-70b-instruct:free" \
  --scenarios vibracao,ruido,ergonomico,psicossocial \
  --agents risk-suggestion,risk-assessment,control-measure \
  --max-calls 12
```

- `--models` (obrigatório): ids separados por vírgula.
- `--scenarios` e `--agents`: filtros opcionais. Sem eles, vão todos.
- `--max-calls`: limite de chamadas nesta rodada (além do saldo do dia).
- A agenda intercala os modelos caso a caso. Cada rodada começa em um caso diferente
  (rotação pelo número da rodada), então quando a cota é curta, os casos ficam
  cobertos ao longo das rodadas.
- Antes de cada chamada, o script define `AI_SUGGESTION_MODEL` e `AI_FALLBACK_MODELS`
  com o id do modelo e `AI_MAX_RETRIES_PER_MODEL=0`, e restaura o ambiente depois.
- Cada rodada grava uma linha por chamada em `.ai-benchmark/rodada-NNN.jsonl`. Campos:
  rodada, hora, modelo, provedor, agente, cenário, duração em ms, sucesso, tipo de
  falha (`limite`, `timeout`, `tokens`, `formato`, `vazio`, `provedor`), status HTTP,
  itens brutos, itens válidos no domínio, motivo do fim da resposta (`finish_reason`),
  tokens de saída e de raciocínio, e saída. `tokens` é a resposta cortada pelo limite de
  saída do agente (`finish_reason = length`).

### `report`

```bash
npm run ai:benchmark -- report
```

Imprime no terminal uma tabela Markdown por modelo, lendo todas as rodadas de
`.ai-benchmark/`: chamadas, sucesso %, falhas por tipo, mediana e pior tempo, itens
válidos e brutos, rodadas distintas. Na última coluna, o corte marca o modelo como
**reprovado** quando a falha passa de **10%** ou a mediana passa de **20 s**.

### `blind`

```bash
npm run ai:benchmark -- blind --seed 42
```

Gera, em `.ai-benchmark/`:

- `cego-amostras.md`: saídas bem-sucedidas embaralhadas, com códigos neutros (`A001`,
  `A002`…) e sem modelo nem provedor. É o arquivo para avaliar às cegas.
- `cego-gabarito.json`: a correspondência código → modelo/provedor/rodada. Não abra
  antes de terminar a avaliação.

A semente (`--seed`) torna o embaralhamento reproduzível. Sem ela, usa a hora atual.

## Passo a passo para repetir a comparação (prompts mudaram)

1. Atualize os prompts e confirme que `npm test` passa.
2. Confirme `OPENROUTER_API_KEY` em `.env.local`.
3. Rode `run` com os modelos da lista (um comando por modelo ou com vários separados
   por vírgula). Se a cota do dia for curta, use `--max-calls` e volte no dia seguinte
   (UTC): cada dia tem seu teto e a rotação de casos cobre o restante.
4. Repita o `run` em **rodadas distintas** (dias ou horários diferentes). O corte
   considera "rodadas distintas", e uma única rodada não basta para comparar.
5. Rode `report` e confira a tabela: modelos com falha > 10% ou mediana > 20 s saem
   do conjunto.
6. Rode `blind --seed <n>` e avalie `cego-amostras.md` às cegas, anotando a qualidade
   de cada `A00x`.
7. Só depois abra `cego-gabarito.json` e cruze as notas com os modelos.
8. Compare com o corte (10% de falha e 20 s de mediana) e com a qualidade medida no
   passo 6 antes de trocar `AI_SUGGESTION_MODEL` ou `AI_FALLBACK_MODELS`.

## Arquivos

Tudo fica em `.ai-benchmark/`, que está no `.gitignore`:

- `rodada-NNN.jsonl`: resultados por rodada.
- `ledger.json`: contagem de chamadas por dia UTC (usada pelo teto).
- `cego-amostras.md` e `cego-gabarito.json`: avaliação cega.

Não versione essa pasta: ela tem saídas reais de modelos.
