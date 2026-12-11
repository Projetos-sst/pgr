# 06 · Plano de finalização (execução de 10 e 11/12/2026)

## Estratégia de branches

- As frentes com migration formam **uma pilha linear**, para não haver duas `0097` nem um journal do Drizzle conflitante entre branches.
- Toda PR aponta para `develop`, e o CI só roda com base em `develop`/`main`.
- A PR N contém os commits da N−1. **O merge é em ordem.** Depois de cada merge, o diff da seguinte encolhe sozinho.
- A documentação vai numa PR própria, sem migration.

| Ordem | Frente                                                                                      | Branch                                      | Base             | Migration | Issues                   |
| ----- | ------------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------- | --------- | ------------------------ |
| 1     | **A:** pendências de complementares, modalidade presencial e documento do ASO (PDF)         | `NOB-110-feat/aso-pendencias-e-documento`   | `origin/develop` | 0097      | NOB-110, 152             |
| 2     | **B:** ASO externo com conferência dos 6 campos e liberação clínica pelo coordenador        | `NOB-163-feat/aso-externo-conferencia`      | A                | 0098      | NOB-163, 110             |
| 3     | **C1:** PCMSO com texto-base editável, PDF e citação do relatório finalizado                | `NOB-109-feat/pcmso-texto-base-e-documento` | B                | 0099      | NOB-109, 151, 154, 166   |
| 4     | **C2:** clínicas, plano por tipo de exame e cronograma nominal de 7 colunas                 | `NOB-109-feat/pcmso-cronograma-e-clinicas`  | C1               | 0100      | NOB-109, 112, 122 (base) |
| 5     | **D:** campanhas de saúde (catálogo do MS + planejamento por empresa)                       | `NOB-108-feat/campanhas-de-saude`           | C2               | 0101      | NOB-108, 109             |
| 6     | **Docs:** pasta `finalizacao-medicina-2026-12/` (sem os PDFs do Dr. Alcides e sem amostras) | `docs/medicina-finalizacao-2026-12`         | `origin/develop` | —         | NOB-93 e outras          |
| 7+    | **Fase 2**, se houver tempo: fadiga (estrutura), doenças crônicas, ligação ASO → S-2220     | a definir                                   | D                | 0102+     | NOB-142, 143, 140        |

## Regras invariantes em todas as frentes

- Nenhuma conclusão automática de aptidão.
- Nenhum dado clínico em telas ou rotas administrativas.
- Psicólogo nunca faz ato médico. O owner não ganha competência clínica.
- Documentos arquivados e assinados nunca mudam; correção só por substituição.
- PDF gerado sai com o selo **PRÉVIA**. Não há assinatura simulada.
- Integração só no Postgres local (`itest.sh`). Nada grava no banco compartilhado.

## Execução

- Implementação por agentes, **uma frente pesada por vez**, por causa da RAM.
- Entre as frentes, conferência independente do diff, regressão dos testes afetados e build.
- As PRs são abertas pelo coordenador da execução, depois dessa conferência.
