# 08 · Relatório de testes

## Onde e como os testes rodaram

- **Testes locais:**
  - Postgres 16 descartável (container `qa-pg16`, porta 5433, banco `sst_test`), recriado com `--fresh` a partir do mesmo bootstrap do CI (`scripts/ci-integration-bootstrap.sql`).
  - As conexões apontam só para esse banco local, através de `scripts/itest.sh`, que sobrescreve `DATABASE_URL*`.
  - **Nada foi gravado no Supabase compartilhado.**
- **CI oficial do GitHub:** voltou a funcionar em 10/12. Ver §3.
- **Memória:** a máquina tem 23,8 GB, mas houve momentos com só 3 a 4,5 GB livres por causa de processos de terceiros. Por isso, cada execução pesada rodou sozinha. Uma execução ampla em segundo plano foi encerrada pelo sistema por falta de memória, depois de o Jest já ter impresso o resultado final.

## 1. Resultados locais por PR (HEAD de cada branch)

| PR                                              | Head       | Unitários (projeto inteiro) | Integração (suítes afetadas)                                                                                                                        | Build                                                             | Typecheck / lint |
| ----------------------------------------------- | ---------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------- |
| #183 (A)                                        | `f0561aef` | 3131/3131                   | medicina/ASO, exames, REST, plataforma e outros: todos aprovados                                                                                    | ok                                                                | 0 erros          |
| #184 (B)                                        | `10ea9ab8` | 3164/3164                   | `medicine/aso*`, REST, plataforma, migration-shape e safety: todos aprovados                                                                        | ok                                                                | 0 erros          |
| #185 (C1)                                       | `ee4194c8` | 3182                        | 138 aprovados, 5 pulados (`pcmso*`, relatório analítico, critérios, PDF)                                                                            | ok                                                                | 0 erros          |
| #186 (C2)                                       | `370f44e4` | 3229                        | 431 aprovados e 4 pulados (clínicas, plano, PCMSO, plataforma: 42 suítes) + 121 (ASO e exames)                                                      | ok                                                                | 0 erros          |
| #187 (corretiva)                                | `bc8a0016` | 3256/3256                   | 140 (ASO, exames, REST: 12 suítes) + 457 aprovados e 4 pulados (plano, PCMSO, clínicas, prontuário, afastamentos, relatório, plataforma: 46 suítes) | ok                                                                | 0 erros          |
| #188 (D, campanhas)                             | `9b418b46` | 3284/3284                   | 83 (campanhas + PCMSO: 9 suítes)                                                                                                                    | ok                                                                | 0 erros          |
| **#193 (corretiva integrada, HEAD cumulativo)** | `6a9fffa6` | **3406/3406**               | **Integração completa: 247 suítes, 2157 aprovados e 14 pulados**, com migrations do zero                                                            | ok                                                                | 0 erros          |
| #192 (H, fadiga)                                | `ff0bfc29` | 3398/3398                   | 463 (Medicina, eSocial, exames, empresas: 48 suítes)                                                                                                | não executado localmente (memória); **build oficial da CI: pass** | 0 erros          |
| #191 (G, S-2220)                                | `beedf035` | 3373/3373                   | 437 (Medicina, eSocial, REST e exames: 45 suítes) + 343 aprovados e 4 pulados (plataforma)                                                          | ok, com `.wasm` e XSD no trace                                    | 0 erros          |
| #190 (F, aptidões específicas)                  | `1543b9e1` | 3333/3333                   | 407 (toda a Medicina + REST e exames: 41 suítes) + 343 aprovados e 4 pulados (plataforma)                                                           | ok                                                                | 0 erros          |
| #189 (E, crônicas e retorno)                    | `17514500` | 3299/3299                   | 394 (toda a Medicina + REST e exames: 40 suítes) + 343 aprovados e 4 pulados (plataforma)                                                           | ok                                                                | 0 erros          |

**Sobre os testes pulados:** os 4 pulados vêm de uma suíte de plataforma que se desliga pela própria condição de ambiente. A mesma coisa acontece no CI.

**Execução ampla anterior à correção do bloqueador:** sobre `0d5bbc42`, foi rodado todo o `integration/medicine/` + REST e exames de pgr + plataforma: 69 suítes, 711 aprovados e 4 pulados.

## 2. Casos clínicos e de segurança cobertos (testes reais, não simulados)

**Exames complementares**

- Exame obrigatório não realizado bloqueia a prévia, a conclusão e o fluxo A.
- Resultado pendente também bloqueia.
- O item é exigido só no tipo de exame previsto no plano. No periódico, um resultado ainda dentro da periodicidade deixa o item "em dia".

**Dispensa e reaproveitamento**

- Dispensa feita pelo examinador é recusada. Feita pelo owner, pela equipe ou pelo psicólogo, também é recusada.
- Dispensa com resultado pendente é recusada.
- A categoria aberta antiga ficou sem efeito.
- A janela de 120 dias do Anexo II 4.1.1 foi testada nos dois lados do limite: 120 dias passa, 121 é recusado.
- Reaproveitamento em 90 dias não é automático. Só vale com aceite do coordenador, nunca de outra empresa e nunca acima de 90 dias.

**Modalidade do exame clínico**

- Exame remoto bloqueia.
- Exame legado sem modalidade bloqueia e pede o preenchimento.

**ASO externo**

- Cada um dos 6 campos divergentes recusa o registro.
- Conclusão divergente recusa.
- Complementar ausente ou pendente recusa.
- Resultado alterado ou sem interpretação fica pendente de revisão. A liberação do coordenador torna o ASO vigente.
- Autoliberação é recusada.
- Atestação só pelo coordenador que é o próprio signatário.
- A liberação reconfere a situação também no banco.
- Os contornos por "pendente" e por exclusão de procedimento estão fechados.

**Interpretação do resultado**

- Só médico (examinador ou coordenador) grava a interpretação. Owner e equipe são recusados, inclusive por SQL direto.

**Autoria e documentos**

- A linha do ASO assinado permanece idêntica depois da liberação.
- ASO assinado em v3 não aparece como desatualizado depois da mudança de esquema.

**Isolamento e permissões**

- Acesso entre organizações devolve 404.
- O papel `client` recebe 403.
- Clínica de outra organização é recusada pela FK composta, testado com `app_runtime`.

**PCMSO**

- Texto-base editável só pelo coordenador. Histórico e concorrência testados.
- Citação do relatório analítico finalizado nos cenários finalizar, anular e finalizar de novo.
- PDF da prévia com o hash conferido.
- Versões arquivadas de v1 a v5 continuam renderizando.

**Plano e cronograma**

- Aprovação do plano bloqueada sem tipos de exame. Plano legado não é preenchido automaticamente.
- Cronograma: vencimento por procedimento, recorrência dentro do ciclo, "sob demanda" e "a definir", e CSV neutralizado contra injeção de fórmulas.

**Campanhas**

- Os 5 campos obrigatórios.
- `done` exige o registro da realização.
- Sugestões idempotentes.
- Módulo desativado deixa a funcionalidade invisível.
- Integração com o PCMSO v6.

## 3. CI oficial do GitHub

| PR   | Lint, formatação e typecheck | Build de produção                                            | DOCX sintético e PDF real | Unitários e integração |
| ---- | ---------------------------- | ------------------------------------------------------------ | ------------------------- | ---------------------- |
| #183 | pass                         | pass                                                         | pass                      | pass (21 min)          |
| #184 | pass                         | pass                                                         | pass                      | pass (11 min)          |
| #185 | pass                         | pass                                                         | pass                      | pass (22 min)          |
| #186 | pass                         | pass                                                         | pass                      | pass                   |
| #187 | pass                         | pass                                                         | pass                      | pass                   |
| #188 | pass                         | pass                                                         | pass                      | pass                   |
| #189 | pass                         | pass                                                         | pass                      | pass                   |
| #190 | pass                         | pass                                                         | pass                      | pass                   |
| #191 | pass                         | pass                                                         | pass                      | pass                   |
| #192 | pass                         | pass (build oficial, que cobriu o build local não executado) | pass                      | pass                   |

## 4. O que não foi testado, e por quê

- **E2E no navegador com gravação:** não houve ambiente isolado com login de teste. O `.env.local` aponta para o Supabase compartilhado, e gravar nele é proibido. O smoke de 10/12 foi só leitura.
- **Homologação:** não houve deploy, e a homologação depende de merge e de CD.
- **Atos clínicos com identidade real:** o operador de identidade não está provisionado (NOB-162). Nos testes de integração, a identidade é semeada no banco local descartável.
- **Upgrade a partir do banco real de homologação:** não há credencial de leitura. As migrations foram aplicadas do zero no banco local em cada `--fresh`.
