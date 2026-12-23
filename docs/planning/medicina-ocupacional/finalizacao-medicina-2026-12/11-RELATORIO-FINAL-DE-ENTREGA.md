# 11 · Relatório final de entrega: finalização da Medicina Ocupacional (dezembro/2026)

> **Estado:** versão final, 11/12/2026.
>
> - Nada foi mergeado nem publicado. Todo merge é do Carlos, na ordem do doc 09.
> - **#187 e #193 são corretivas obrigatórias.**

## 1. O que foi entregue

| Frente                            | PR                                                   | Migration | Conteúdo                                                                                                                                                                                             | Issues                   |
| --------------------------------- | ---------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| A: ASO pendências e documento     | [#183](https://github.com/Projetos-sst/pgr/pull/183) | 0097      | Complementar pendente bloqueia; modalidade presencial; PDF do ASO (logo, RQE, rodapé P1 reversível)                                                                                                  | NOB-110, 152             |
| B: ASO externo                    | [#184](https://github.com/Projetos-sst/pgr/pull/184) | 0098      | Conferência dos 6 campos; liberação do coordenador sem trocar a autoria                                                                                                                              | NOB-163, 110             |
| C1: PCMSO texto-base e PDF        | [#185](https://github.com/Projetos-sst/pgr/pull/185) | 0099      | 12 blocos editáveis pelo coordenador; PDF da prévia; cita só o relatório analítico finalizado                                                                                                        | NOB-109, 151, 154, 166   |
| C2: cronograma e clínicas         | [#186](https://github.com/Projetos-sst/pgr/pull/186) | 0100      | Plano por tipo de exame; cronograma nominal; CRUD de clínicas                                                                                                                                        | NOB-109, 112, 122 (base) |
| Corretiva clínica A/B             | [#187](https://github.com/Projetos-sst/pgr/pull/187) | 0101      | Dispensa só normativa; reaproveitamento com aceite; ASO externo endurecido                                                                                                                           | NOB-110, 163             |
| D: campanhas de saúde             | [#188](https://github.com/Projetos-sst/pgr/pull/188) | 0102      | Catálogo do MS como sugestão e 5 campos por empresa; seção no PCMSO v6                                                                                                                               | NOB-108, 109             |
| E: doenças crônicas e retorno     | [#189](https://github.com/Projetos-sst/pgr/pull/189) | 0103      | Condições crônicas no prontuário, só para médico; afastamento ↔ exame de retorno (7.5.9)                                                                                                             | NOB-143, 139             |
| F: aptidões específicas no ASO    | [#190](https://github.com/Projetos-sst/pgr/pull/190) | 0104      | Altura, espaço confinado e radiação (7.5.19.2) registrados pelo examinador; atividades críticas pelo coordenador; item c do relatório analítico com supressão <3; EEG retirado da amostra            | NOB-110, 154             |
| G: S-2220                         | [#191](https://github.com/Projetos-sst/pgr/pull/191) | —         | XML do S-1.3 a partir do ASO assinado, validado no XSD oficial, gravado como rascunho e sem transmissão                                                                                              | NOB-140                  |
| H: programa de fadiga (estrutura) | [#192](https://github.com/Projetos-sst/pgr/pull/192) | 0105      | Questionário do coordenador sem escala embutida; check-ins só da equipe de saúde; agregados de meses fechados com supressão; portal desligado                                                        | NOB-142                  |
| Corretiva do fluxo integrado      | [#193](https://github.com/Projetos-sst/pgr/pull/193) | 0106      | Liberação vinculada ao estado clínico revisado; entrega bloqueada só por mudança no exame; S-2220 desatualizado sinalizado; supressão complementar no item c; guarda de exclusão; comparação v4 × v5 | NOB-110, 140, 154        |

## 2. Princípios mantidos

- **Nenhuma conclusão automática:** nem aptidão, nem nexo, nem diagnóstico, nem periodicidade clínica sem confirmação médica.
- **Autoria clínica:** atos clínicos só por médico com identidade verificada, sendo o examinador ou o coordenador em vigor. Isso é garantido no app e no banco (RLS e gatilhos).
- **Segregação:** o prontuário e as condições crônicas não chegam ao RH, ao portal, ao ASO, ao PCMSO, ao relatório nem à IA.
- **Recomendação ≠ obrigação:** o catálogo de campanhas é sugestão. EEG e ECG nunca são universais. Nada de pacote de exames para altura.
- **Documentos assinados históricos não mudam:** alterações posteriores tornam um ASO não vigente, mas nunca reescrevem o documento.

## 3. Testes

Detalhes no doc 08.

- **HEAD cumulativo `6a9fffa6`:**
  - 3406 unitários aprovados;
  - **integração completa com 247 suítes, migrations aplicadas do zero: 2157 aprovados e 14 pulados** pela própria condição de cada suíte;
  - build e lint ok.
- Todo teste rodou no Postgres 16 local descartável. Nada foi gravado no Supabase compartilhado.
- **Revisões:**
  - uma revisão independente por PR, com todos os achados corrigidos antes de abrir a PR;
  - uma conciliação dos requisitos (doc 14);
  - uma revisão do fluxo integrado (doc 15), que originou a #193.
- CI oficial verde nas PRs #183 a #192.
- Não houve E2E com gravação nem homologação (motivos no doc 08, §4).

## 4. O que ficou pendente

Ver os docs 10 (bloqueios), 13 (identidade) e 14 (conciliação).

- **Obrigações normativas ainda não implementadas (doc 14), restantes:**
  - recibo de resultado sem exame clínico (7.5.19.3);
  - sinalização de dispensa do PCMSO (NR-01 1.8.6).
- **Dependências externas:**
  - identidade médica operacional (NOB-162);
  - homologação clínica (NOB-93);
  - teleconsulta;
  - portais;
  - assinatura digital;
  - transmissão do eSocial;
  - artigos do PPP.

## 5. Níveis de entrega (§21)

- **Nível 1:** código implementado e testado localmente, com PR aberta. **Entregue** para as 11 PRs, de #183 a #193.
- **Nível 2:** CI oficial verde. **Entregue** para as PRs #183 a #192. As seguintes ainda estão em verificação.
- **Nível 3:** homologação. **Não simulado.** Depende de merge, CD e identidade operacional.
- **Nível 4:** validação clínica pelo Dr. Alcides. **Não simulado.** Depende da NOB-93.
