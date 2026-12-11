# 09 · PRs e ordem de merge

**Situação em:** 10/12/2026.

**Nenhuma PR foi mergeada.** O merge é decisão do Carlos ou do tech lead.

As PRs formam uma **pilha linear**, porque cada uma traz uma migration nova na sequência (0097, 0098, 0099, 0100). Todas apontam para `develop`, já que o CI só roda com base em `develop` ou `main`.

Enquanto a PR anterior não entra, o diff da seguinte mostra também os commits dela. Depois de cada merge, o diff da próxima encolhe sozinho.

## Ordem obrigatória

| Ordem        | PR                                                   | Branch                                      | Migration                           | Issues                   | Estado                                                        |
| ------------ | ---------------------------------------------------- | ------------------------------------------- | ----------------------------------- | ------------------------ | ------------------------------------------------------------- |
| 1            | [#183](https://github.com/Projetos-sst/pgr/pull/183) | `NOB-110-feat/aso-pendencias-e-documento`   | 0097                                | NOB-110, 152             | Aberta, pronta para revisão                                   |
| 2            | [#184](https://github.com/Projetos-sst/pgr/pull/184) | `NOB-163-feat/aso-externo-conferencia`      | 0098                                | NOB-163, 110             | Aberta, pronta para revisão                                   |
| 3            | [#185](https://github.com/Projetos-sst/pgr/pull/185) | `NOB-109-feat/pcmso-texto-base-e-documento` | 0099                                | NOB-109, 151, 154, 166   | Aberta, pronta para revisão                                   |
| 4            | [#186](https://github.com/Projetos-sst/pgr/pull/186) | `NOB-109-feat/pcmso-cronograma-e-clinicas`  | 0100                                | NOB-109, 112, 122 (base) | Aberta, pronta para revisão                                   |
| 5            | [#187](https://github.com/Projetos-sst/pgr/pull/187) | `NOB-110-fix/medicina-correcoes-clinicas`   | 0101                                | NOB-110, 163             | **Corretiva obrigatória da #183/#184**, aberta                |
| 6            | [#188](https://github.com/Projetos-sst/pgr/pull/188) | `NOB-108-feat/campanhas-de-saude`           | 0102                                | NOB-108, 109             | Aberta, pronta para revisão                                   |
| 7            | [#189](https://github.com/Projetos-sst/pgr/pull/189) | `NOB-143-feat/doencas-cronicas-e-retorno`   | 0103                                | NOB-143, 139             | Aberta, pronta para revisão                                   |
| 8            | [#190](https://github.com/Projetos-sst/pgr/pull/190) | `NOB-110-feat/aptidoes-especificas-aso`     | 0104                                | NOB-110, 154             | Aberta, pronta para revisão                                   |
| 9            | [#191](https://github.com/Projetos-sst/pgr/pull/191) | `NOB-140-feat/s2220-a-partir-do-aso`        | — (nova dependência `xmllint-wasm`) | NOB-140                  | Aberta, pronta para revisão                                   |
| 10           | [#192](https://github.com/Projetos-sst/pgr/pull/192) | `NOB-142-feat/programa-de-fadiga`           | 0105                                | NOB-142                  | Aberta, pronta para revisão                                   |
| 11           | [#193](https://github.com/Projetos-sst/pgr/pull/193) | `NOB-110-fix/correcoes-fluxo-integrado`     | 0106                                | NOB-110, 140, 154        | **Corretiva obrigatória do fluxo integrado** (doc 15), aberta |
| Independente | [#194](https://github.com/Projetos-sst/pgr/pull/194) | `docs/medicina-finalizacao-2026-12`         | —                                   | NOB-110 (docs)           | Aberta. Só documentação, pode ser mergeada a qualquer momento |

> **ATENÇÃO (auditoria clínica de 10/12):** #183 e #184 têm defeitos clínicos confirmados. A correção vem numa PR posterior da pilha. **Não publicar #183 e #184 sem a PR corretiva.** A pilha toda deve ser mergeada em sequência até a corretiva, antes de qualquer deploy.
>
> - Na #183, a dispensa de complementar pode eliminar um exame exigido e vence resultado pendente; o reaproveitamento é automático, sem aceite médico.
> - Na #184, a liberação do coordenador cobre complementar ausente ou pendente e conclusão divergente.

## Evidências de cada PR aberta

Todas as PRs abertas passaram por:

- testes unitários do projeto inteiro;
- testes de integração das suítes afetadas, num Postgres 16 local descartável (`scripts/itest.sh`);
- `npm run build`, typecheck e lint, todos com 0 erros;
- uma **revisão independente** do diff, com os achados corrigidos antes de abrir a PR.

| PR   | Testes unitários | Revisão independente                                                              |
| ---- | ---------------- | --------------------------------------------------------------------------------- |
| #183 | 3131/3131        | 3 achados importantes e 4 menores, corrigidos em `f0561aef`                       |
| #184 | 3164/3164        | 1 importante (autoliberação do coordenador) e 3 menores, corrigidos em `10ea9ab8` |
| #185 | 3182 aprovados   | 2 importantes e 5 menores, corrigidos em `ee4194c8`                               |

## Cuidados no merge

- Não reordenar a pilha. As migrations dependem da anterior, e o journal do Drizzle é sequencial.
- Não fazer squash de uma PR do meio antes de mergear a anterior: isso duplica os commits na seguinte. Preferir merge commit, ou rebase da próxima depois de cada merge.
- O CI e o CD do GitHub Actions estavam bloqueados por cobrança (pendência O3 do doc 10). Toda a validação foi local.
- **Mudança de contrato da #183:** `clinicalExamModality` passa a ser obrigatório em `POST` e `PUT /api/v1/health-exams`.
