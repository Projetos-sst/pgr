# 12 · Handoff: estado final da finalização da Medicina (11/12/2026)

> **Leitura rápida para o tech lead**
>
> - **11 PRs abertas**, de #183 a #193. Cada uma foi testada localmente e passou por revisão independente.
> - A CI oficial está verde da #183 à #192. A #193 tinha acabado de ser aberta quando este doc foi fechado.
> - **Nada foi mergeado nem publicado.** O merge é do Carlos, na ordem do doc 09.
> - **#187 e #193 são corretivas obrigatórias.** Nenhuma publicação deve ocorrer sem as duas.
> - **Testes finais no HEAD cumulativo `6a9fffa6`:**
>   - 3406 unitários aprovados;
>   - integração completa com as 247 suítes, migrations do zero: 2157 aprovados e 14 pulados pela própria condição;
>   - build ok.

## 1. Pilha de PRs

| #   | PR                                                   | Migration | O que entrega                                                                    | Issues                   |
| --- | ---------------------------------------------------- | --------- | -------------------------------------------------------------------------------- | ------------------------ |
| 1   | [#183](https://github.com/Projetos-sst/pgr/pull/183) | 0097      | ASO: complementar pendente bloqueia, exame presencial obrigatório, PDF da prévia | NOB-110, 152             |
| 2   | [#184](https://github.com/Projetos-sst/pgr/pull/184) | 0098      | ASO externo: conferência dos 6 campos e liberação do coordenador                 | NOB-163, 110             |
| 3   | [#185](https://github.com/Projetos-sst/pgr/pull/185) | 0099      | PCMSO: texto-base editável, PDF e citação do relatório finalizado                | NOB-109, 151, 154, 166   |
| 4   | [#186](https://github.com/Projetos-sst/pgr/pull/186) | 0100      | Clínicas, plano por tipo de exame, cronograma nominal                            | NOB-109, 112, 122 (base) |
| 5   | [#187](https://github.com/Projetos-sst/pgr/pull/187) | 0101      | **Corretiva clínica da #183/#184**                                               | NOB-110, 163             |
| 6   | [#188](https://github.com/Projetos-sst/pgr/pull/188) | 0102      | Campanhas de saúde (catálogo do MS como sugestão, 5 campos)                      | NOB-108, 109             |
| 7   | [#189](https://github.com/Projetos-sst/pgr/pull/189) | 0103      | Doenças crônicas no prontuário; afastamento ligado ao exame de retorno           | NOB-143, 139             |
| 8   | [#190](https://github.com/Projetos-sst/pgr/pull/190) | 0104      | Aptidões específicas no ASO (7.5.19.2); item c do relatório analítico            | NOB-110, 154             |
| 9   | [#191](https://github.com/Projetos-sst/pgr/pull/191) | —         | S-2220 a partir do ASO assinado, validado no XSD, sem transmissão                | NOB-140                  |
| 10  | [#192](https://github.com/Projetos-sst/pgr/pull/192) | 0105      | Estrutura do programa de fadiga                                                  | NOB-142                  |
| 11  | [#193](https://github.com/Projetos-sst/pgr/pull/193) | 0106      | **Corretiva do fluxo integrado** (doc 15)                                        | NOB-110, 140, 154        |

## 2. Como fazer o merge

- Todas as PRs têm base `develop`. Faça o merge **em ordem**, de 1 a 11.
- Não faça squash no meio da pilha.
- Depois do merge de uma PR, o GitHub mostra a seguinte só com o diff próprio dela.
- Confira o CD só depois da #193.
- **Mudança de API da #183:** `clinicalExamModality` passa a ser obrigatório em `POST`/`PUT /api/v1/health-exams`.
- **Dependência nova na #191:** `xmllint-wasm@5.3.0`, sem build nativo.

## 3. O que ficou de fora e por quê

| Item                                                                  | Motivo                                                            | Onde está registrado |
| --------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------- |
| Recibo de resultado de complementar sem exame clínico (NR-7 7.5.19.3) | Obrigação normativa ainda não implementada; foi a próxima da fila | doc 14               |
| Sinalização de dispensa do PCMSO (NR-01 1.8.6)                        | Baixa prioridade; o comportamento atual é o lado seguro           | doc 14               |
| Preparação do PPP (NOB-141)                                           | Os artigos da IN 128/2022 não foram verificados (J5)              | doc 10               |
| Portal do trabalhador e da clínica (NOB-122/123)                      | Falta um modelo de acesso externo legítimo (J2)                   | doc 10               |
| Teleconsulta, assinatura digital, IA clínica (NOB-120, 101, 125)      | Dependem de fornecedor ou jurídico. As guardas foram mantidas.    | doc 10               |
| Transmissão do eSocial                                                | Exige certificado e procuração (J4)                               | doc 10               |
| Exceção do Quadro 1 (7.5.15)                                          | Falta a curadoria médica do mapeamento (M7)                       | doc 10               |
| Identidade médica operacional                                         | Provisionamento e inventário (NOB-162)                            | doc 13               |
| Validação clínica                                                     | NOB-93 (Dr. Alcides). Nada foi declarado homologado.              | docs 10 e 11         |

## 4. Decisões de produto tomadas nesta execução (reversíveis, a validar)

- **Rodapé do ASO:** segue a P1, provisoriamente, numa constante reversível (M1).
- **Retorno ao trabalho:** janela de 15 dias para vincular o exame de retorno.
- **Supressão de células pequenas:**
  - relatório analítico: "<3", com supressão complementar;
  - fadiga: grupo mínimo de 5, nunca menos de 3, só em meses fechados, um valor por trabalhador.
- **Entrega do ASO:** bloqueada só por mudança no próprio exame depois da assinatura. A cópia física é sempre aceita.
- **Condições crônicas:** acessíveis a qualquer examinador do trabalhador na empresa. A decisão está aberta para o médico (NOB-93).
- **Campanhas:** sugestão, nunca obrigação. A campanha de data variável só é sugerida no ano de referência.

## 5. Documentos desta pasta

| Doc      | Conteúdo                                                               |
| -------- | ---------------------------------------------------------------------- |
| 00       | Pré-flight do ambiente                                                 |
| 01       | Inventário de fontes                                                   |
| 02       | Respostas do Dr. Alcides. **Pessoal: não vai para o Git sem revisão.** |
| 03       | Análise das diretrizes da ANAMT (48 requisitos)                        |
| 04 e 04b | Matriz normativa e calendário de campanhas do MS                       |
| 05       | Matriz requisito → issue → código                                      |
| 06       | Plano de finalização                                                   |
| 07       | Progresso, com diário da execução                                      |
| 08       | Relatório de testes                                                    |
| 09       | PRs e ordem de merge                                                   |
| 10       | Pendências e bloqueios reais                                           |
| 11       | Relatório final de entrega                                             |
| 13       | Checklist operacional de identidade médica                             |
| 14       | Conciliação dos requisitos (ANAMT, MED e normas)                       |
| 15       | Revisão do fluxo integrado                                             |

## 6. Como retomar

1. Leia o doc 09 (ordem) e o doc 10 (bloqueios).
2. Próximo código sugerido:
   - o recibo de resultado sem exame clínico (7.5.19.3);
   - depois, a preparação do PPP, quando a J5 estiver conferida.
3. **Testes:**
   - Integração: `bash docs/planning/medicina-ocupacional/finalizacao-medicina-2026-12/scripts/itest.sh --fresh "<padrões>"`. Usa o Postgres local `qa-pg16`, na porta 5433. Nunca rode no Supabase compartilhado.
   - Com pouca RAM: unitários com `--maxWorkers=2` e uma carga pesada por vez.
