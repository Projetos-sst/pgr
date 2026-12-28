# 15 — Revisão do fluxo integrado (PRs #183–#191)

## Método

- Ref revisada: `origin/NOB-140-feat/s2220-a-partir-do-aso`, SHA `beedf0359e84d069f56c36e42e653a9351ef7aa6` (topo da pilha #183–#191 sobre `develop`, migrations 0097–0104).
- Leitura só por `git show` / `git grep` na ref. Nenhum checkout, nenhum teste, nenhum build.
- Foco: defeitos que só aparecem com as features **juntas**. Cada PR já teve revisão isolada.
- Migrations extraídas e comparadas redefinição a redefinição (função, policy, grant).
- "Verificado" = conferido no código. "Não verificado" = depende de execução ou de decisão.

Mapa PR → migration: #183 0097 · #184 0098 · #185 0099 · #186 0100 · #187 0101 · #188 0102 · #189 0103 · #190 0104 · #191 (S-2220, sem migration).

## 1. Plano de exames aprovado

Verificado:

- `medical_exam_plan_items` ganha `exam_types`, `periodicity_months`, `clinic_id` (FK RESTRICT para `clinics`) e `ges_id` (sem FK, proveniência, comentado no schema). 0100.
- O UPDATE dessas colunas usa a policy `exam_plan_items_coordinator_update` (0080): só rascunho e só coordenador em vigor. 0100 só adiciona o GRANT de coluna.
- Atividades críticas (0104): INSERT/DELETE só em rascunho, só coordenador em vigor; sem UPDATE. Entram no PCMSO como chave aditiva (sem mudar a versão; sem declaração a chave não existe e o hash não muda).
- A ASO usa as atividades críticas do plano como aptidões exigidas (`requiredSpecificActivities`), conferidas no registro.

Sem achado novo da combinação.

## 2. Ciclo de vida do exame

Verificado:

- Pendência de complementar (0097) e resultado pendente (`result_status`) bloqueiam a conferência.
- Interpretação (0101): só examinador do exame ou coordenador em vigor, por gatilho (`42501`).
- Dispensa (0101): só exceção normativa da lista fechada, só coordenador. A policy de 0097 foi alterada na 0101 sem perder regra (diff abaixo).
- Aproveitamento (0101): aceite do coordenador, admissional, janela de 90 dias, um aceite vigente por procedimento.
- Aptidões específicas (0104): só o examinador atual; troca de examinador invalida as anteriores (evento `examiner_changed`).
- ASO fluxo A: a prévia assinada é comparada com a composição atual (SHA na mesma versão; fatos estáveis entre versões).
- ASO fluxo B: conferência de 6 campos no app e no gatilho (`aso_external_conference_problem`), liberação clínica do coordenador.
- Entrega: policy `aso_deliveries_insert` + checagem `effective` no app.
- S-2220: elegibilidade (`vigente`, `não desatualizado`, `comparável`, `efetivo`), XML, XSD, rascunho.

Achados: ver A1, A2, A4, A5 na tabela.

## 3. Mudanças depois da assinatura

| Mudança                                          | Fluxo A: `outdated`                               | Fluxo B: `outdated`                                                | Entrega                                | S-2220                                  |
| ------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------- | --------------------------------------- |
| Resultado vira pendente                          | não comparável (conferência bloqueia)             | não; `pending_result` (não efetivo)                                | A: liberada · B: bloqueada (app e RLS) | recusado                                |
| Interpretação muda                               | não (interpretação não entra na ASO, por desenho) | não; vira `pending_clinical_review` **só se não houver liberação** | A: liberada · B: ver A1                | A: gera · B: ver A1                     |
| Aptidão específica                               | sim (comparação própria, mesmo com bloqueio)      | sim (aptidão registrada × impressa)                                | liberada                               | recusado                                |
| Troca de médico                                  | sim (CRM/UF nos fatos estáveis) ou não comparável | sim (CRM/UF do examinador)                                         | liberada                               | recusado                                |
| Data ou tipo do exame                            | sim                                               | sim                                                                | liberada                               | recusado                                |
| Complementar novo (resultado disponível, normal) | sim                                               | **não** (por desenho)                                              | liberada                               | B: gera, com o procedimento novo no XML |

Conclusão: a ASO "não vigente para o exame" **não** é tratada de forma uniforme.

- O S-2220 recusa ASO `outdated`; a entrega aceita a mesma ASO (A3).
- Rascunho de S-2220 gerado antes da mudança continua gravado como rascunho válido (A2).
- No fluxo B, uma liberação antiga cobre resultado alterado que surgiu depois dela (A1).

## 4. Retorno ao trabalho

Verificado:

- Vínculo `employee_absences.return_exam_id` (0103): FK com `ON DELETE SET NULL (return_exam_id)`, índice único por exame, CHECK de retorno confirmado e não cancelado.
- Gatilho `employee_absences_closed_guard`: mesmo funcionário, tipo `return_to_work`, data entre `max(início, retorno − 15)` e o retorno.
- A policy `employee_absences_update` (0070 → 0103) perdeu `returned_on is null` no USING. A trava passou para o gatilho. Os GRANTs de coluna (0070 + `return_exam_id`) não incluem `cause`, `work_relation` nem `starts_on`. Nenhuma regra se perdeu.
- Exame excluído: `SET NULL` + evento `return_exam_unlinked` (SECURITY DEFINER).
- Exame vinculado que muda de tipo ou data: a leitura (`assessReturnExamLink`) não o conta mais e avisa. O repositório só lista exames `return_to_work`.
- S-2220: `tpExameOcup` = 2 para `return_to_work` (`s2220.ts:35`).

Sem achado novo da combinação.

## 5. PCMSO e versões de esquema

Versões por PR (lidas em cada branch):

| Documento           | develop | Depois                                                                                 |
| ------------------- | ------- | -------------------------------------------------------------------------------------- |
| PCMSO               | v3      | v4 (#185) → v5 (#186) → v6 (#188); atividades críticas aditivas sem nova versão (#190) |
| ASO                 | v3      | v4 (#183) → v5 (#190)                                                                  |
| Relatório analítico | v1      | v2 (#190)                                                                              |

Verificado:

- O PDF da prévia do PCMSO é renderizado do conteúdo arquivado e recusa conteúdo cujo SHA não confere.
- O template omite seções ausentes no conteúdo arquivado (v1–v5 sem campanhas, sem cronograma etc.).
- O PCMSO cita só relatório analítico finalizado (id, versão, período, SHA).
- A comparação da ASO assinada entre versões usa fatos estáveis (A5 aponta uma lacuna).

Não verificado:

- PDF byte a byte igual depois de mudança de template. A prévia é re-renderizada sob demanda; o template mudou nas PRs. O documento oficial é o PDF assinado enviado, que não muda.
- Logo removido do storage depois da prévia: o PDF sai sem logo (comportamento documentado).

## 6. Privacidade

Verificado:

- Consumidores de IA (`integrations/agents`, `server/pgr/ai-*`, `server/safety/*`, `server/work-permits/*`): nenhum import de medicina, exame, ASO, PCMSO, afastamento ou condição crônica. Nenhum arquivo de IA mudou na pilha.
- S-2220: sem interpretação, sem situação de resultado, sem `indResult`, sem condição crônica (grep em `domains/esocial`, `server/esocial`, `repositories/esocial-s2220.ts`).
- Condições crônicas: tabela própria, RLS só para examinador de exame do funcionário ou coordenador em vigor; trilha do owner esconde `chronic_*` (0103). Não aparecem no cronograma, no PCMSO nem no relatório.
- Cronograma nominal: nome, GES, função, datas e procedimentos; nada clínico.
- Logs: `auditedTenantWrite` registra só operação, resultado e org. Nenhum `console.*` novo na pilha.
- "Check-ins de fadiga": não existem no código (só texto de exemplo do PGR em DOCX). Nada a verificar.

Achado: A4 (supressão de célula pequena contornável por subtração).

## 7. Migrations 0097 → 0104 em ordem

Redefinições comparadas:

| Objeto                                 | Definido   | Redefinido | Resultado do diff                                                                                                                        |
| -------------------------------------- | ---------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `aso_deliveries_insert`                | 0074       | 0098, 0101 | Superconjunto. 0098 acrescenta liberação; 0101 acrescenta `aso_exam_needs_clinical_review` e `aso_exam_has_pending_result`. Nada caiu.   |
| `aso_external_releases_insert`         | 0098       | 0101       | Acrescenta `kind` (`coordinator_release` × `examiner_attestation`) e `doc_worker_name is not null`. Regras de 0098 mantidas.             |
| `aso_procedure_waivers_insert`         | 0097       | 0101       | Só acrescenta "nova dispensa só pelo coordenador".                                                                                       |
| `aso_signed_external_conference_guard` | 0098       | 0101       | Conclusão divergente passa de "pendência liberável" a "recusa" (intencional, documentado). UF agora normalizada. Nada caiu sem intenção. |
| `aso_external_conference_problem`      | 0101       | —          | Definida uma vez.                                                                                                                        |
| `actor_clinical_medico_ids`            | 0071, 0083 | —          | Não redefinida em 0097–0104.                                                                                                             |
| `clinical_record_access_events_read`   | 0067       | 0103       | Owner deixa de ver `chronic_*`; o próprio ator continua vendo. Intencional.                                                              |
| `employee_absences_update`             | 0070       | 0103       | Ver seção 4.                                                                                                                             |

Grants:

- 0097 `GRANT UPDATE (result_status)` e 0101 `GRANT UPDATE (result_interpretation)` em `health_exam_procedures`: nenhum REVOKE posterior.
- 0103 e 0104: `REVOKE UPDATE` de tabela seguido de `GRANT UPDATE (colunas)` na mesma migration. Ordem correta.
- Nenhum grant revogado e regranteado entre migrations diferentes.
- Separadores `statement-breakpoint` só em linha própria, nunca dentro de comentário. Journal em ordem (0097…0104).

Achado: A5 (o gatilho de exclusão de complementar confia em `current_user`).

## Achados

| #   | Severidade                       | Arquivo:linha                                                                                                                                                                | Cenário                                                                                                                                                                                                                                                                                                                                                                                                                                  | PR da correção                                                                                                         |
| --- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A1  | importante                       | `src/shared/domains/medicine/aso-external-conference.ts:468`; `src/shared/db/migrations/0101_medicina_correcoes_clinicas.sql:129`                                            | ASO externo liberado pelo coordenador. Depois, um complementar novo entra alterado, ou um resultado volta de pendente para disponível sem interpretação. `activeRelease` vem antes de `reviewNeededNow`: a ASO continua `clinically_released`, efetiva, entregável (app e RLS) e elegível ao S-2220, sem a revisão que o comentário da 0101 (linhas 195–197) promete. O teste unitário fixa esse comportamento.                          | #187 (decisão clínica: liberação vinculada ao conjunto revisado, ou revogada quando surge novo complementar a revisar) |
| A2  | importante                       | `src/shared/db/repositories/esocial-s2220.ts:165,187`; `src/shared/server/esocial/s2220-core.ts:151-154,218`; `src/app/(protected)/health-exams/[id]/aso/page.tsx:856`       | (a) Rascunho de S-2220 gerado; depois a data, o tipo, o médico ou a aptidão do exame mudam. A ASO fica `outdated`, mas o rascunho continua gravado e exibido como rascunho, com XML antigo. Só a substituição da ASO apaga rascunhos. (b) A gravação refaz a elegibilidade sem `outdated`; os fatos do exame são lidos fora da transação travada. Uma edição entre a conferência e a gravação produz rascunho que não corresponde à ASO. | #191                                                                                                                   |
| A3  | importante (decisão de produto)  | `src/shared/db/repositories/aso.ts:2291-2295`                                                                                                                                | A entrega checa só `effective` e substituição. ASO `outdated` (ou não comparável) é entregue ao trabalhador, enquanto o S-2220 da mesma ASO é recusado. Documentado como "só avisa" (api-design MED-11), mas inconsistente com a elegibilidade do S-2220.                                                                                                                                                                                | #184 (entrega) ou registrar a decisão em #191                                                                          |
| A4  | importante                       | `src/shared/domains/medicine/analytical-report.ts:249-252`; `src/app/(protected)/companies/[id]/analytical-report/page.tsx:137-141`                                          | Item c: `altered` e `normal` saem como "<3", mas `performed`, `withoutInterpretation` e `resultPending` saem sem supressão. Exemplo: 10 realizados, 8 normais, 0 sem interpretação, 0 pendentes, alterados "<3" → alterados = 2. Falta supressão secundária. Página de equipe do escritório.                                                                                                                                             | #190                                                                                                                   |
| A5  | importante (confirmar com teste) | `src/shared/db/migrations/0101_medicina_correcoes_clinicas.sql:366`; `src/shared/db/repositories/health-exams.ts:316-325`; `src/shared/server/esocial/s2220-core.ts:100-109` | Exame de origem de aproveitamento, sem prévia nem ASO, é excluído. Os complementares saem por `ON DELETE CASCADE`. A ação referencial roda como dono da tabela, então `current_user <> 'app_runtime'` e o gatilho de exclusão não barra. O aceite fica apontando para procedimento inexistente (sem FK). O S-2220 do exame que aproveitou descarta o procedimento em silêncio. `deleteHealthExam` não confere aceite vigente.            | #187                                                                                                                   |
| A6  | nit                              | `src/shared/domains/medicine/aso-signed.ts:300`                                                                                                                              | Prévia v4 assinada × composição v5: os fatos estáveis ignoram complementares `previous_exam`. Aproveitamento aceito ou revogado depois da assinatura não marca `outdated`, e o S-2220 sai com a lista atual. Só afeta prévias v4 (janela entre #183/#187 e #190 em produção).                                                                                                                                                            | #190                                                                                                                   |

## Não verificado

- Comportamento em execução (nenhum teste rodado, por instrução).
- A5 depende da semântica do PostgreSQL para ações referenciais (executadas como dono da tabela). Confirmar com teste de integração no Postgres efêmero.
- Com A5, se a conferência da ASO do exame que aproveitou passa a tratar o previsto como atendido ou pendente (`complementaryStateTx`).
- Renderização idêntica, byte a byte, de prévias arquivadas depois de mudança de template.
- Dependências transitivas dos consumidores de IA além do primeiro nível de import.
