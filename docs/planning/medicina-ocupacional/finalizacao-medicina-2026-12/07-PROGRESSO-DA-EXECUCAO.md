# 07 · Progresso da execução (finalização da Medicina, dezembro/2026)

> Arquivo de retomada. Atualizar ao fim de cada frente, **só com fatos verificados**. Nunca registrar segredos nem dados de pacientes.

## Estado inicial (10/12/2026)

- **`origin/develop`:** `150da95f`, o merge da PR #182 (D1 e D2) em 22/11.
  - Nenhum merge depois disso.
  - A última migration é a `0096_commercial_admin_reconciliations`.
- **PRs abertas:** #122 a #137, do Rikelvin (comercial simulado, outubro e novembro). Nenhuma é de Medicina.
- **Baseline do pré-flight** (`00-PREFLIGHT-AMBIENTE.md`):
  - unit: 3084 testes passaram;
  - integração (medicine e platform): 642 passaram e 4 foram pulados;
  - typecheck e lint: ok;
  - build: ok.
- **Linear:** NOB-108, 109, 110, 112, 121 e 162 In Progress; NOB-93 In Review. Nenhuma atualização desde 20/11.
- **Questionário de 5 perguntas:** extraído pelos campos AcroForm, ver `02-RESPOSTAS-CONSOLIDADAS-DR-ALCIDES.md`.

## Regras de execução (adendo)

- Integração **só** pelo `scripts/itest.sh` (`qa-pg16`, porta 5433).
- Uma carga pesada por vez.
- Sem gravar no Supabase compartilhado; o navegador é só para leitura.
- Sem merge, sem deploy, sem migrations remotas.

## Frentes

| Lote | Frente                                                              | Branch                                                       | Estado                                                        | Commit / PR                             | Testes                                  |
| ---- | ------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------- | --------------------------------------- | --------------------------------------- |
| 0    | Reconciliação, fontes e matrizes                                    | (docs)                                                       | **concluído** (01, 02, 03, 04, 04b, 05, 06)                   | —                                       | —                                       |
| 1    | A: pendências de complementares, modalidade e PDF do ASO            | `NOB-110-feat/aso-pendencias-e-documento`                    | **PR aberta**                                                 | `f087c560`, `f0561aef` · PR #183 · 0097 | unit 3131/3131; integração ok; build ok |
| 2    | B: ASO externo (6 campos + liberação do coordenador)                | `NOB-163-feat/aso-externo-conferencia` (empilhada na A)      | **PR aberta**                                                 | `730c92ad`..`10ea9ab8` · PR #184 · 0098 | unit 3164/3164; integração ok; build ok |
| 3    | C1: PCMSO texto-base editável, PDF, citação do relatório finalizado | `NOB-109-feat/pcmso-texto-base-e-documento` (empilhada na B) | **PR aberta**                                                 | `bf2658e4`..`ee4194c8` · PR #185 · 0099 | unit 3182; integração 138 ok; build ok  |
| 4    | C2: clínicas, plano por tipo, cronograma nominal                    | `NOB-109-feat/pcmso-cronograma-e-clinicas` (empilhada na C1) | **interrompida**: código local sem commit (ver 12-HANDOFF §3) | 0100 (não validada)                     | só `tsc` 0 erros                        |

## Diário

- **10/12, Lote 0:**
  - repositório reconciliado e questionário extraído;
  - em andamento: mapeamento de lacunas no código (ASO, complementares e ASO externo; PCMSO e relatório analítico; catálogo, programas e integrações);
  - em andamento: análise dos 13 documentos da ANAMT (doc 03) e matriz normativa com o calendário do Ministério da Saúde (docs 04 e 04b).

- **10/12, Lote 0 concluído:**
  - 03: 13 documentos ANAMT, 48 requisitos e 26 afirmações que não podem virar regra;
  - 04: matriz normativa verificada (NR-7 de 2022, NR-35 com Portaria MTE 1.259/2026, CFM 2.323/2022 art. 6º I, eSocial S-1.3 NT 08/2026);
  - 04b: 22 campanhas verificadas;
  - 05 e 06: matriz e plano.
- **Achados:**
  - não há regra de EEG/ECG (conformidade com a revogação da SCMA 01/2004);
  - a NR-7 só prevê apto/inapto: o "apto com restrição" do cadastro é resolvido pela confirmação do examinador (já existente), e o mapeamento definitivo depende de decisão médica (registrar em 10-PENDÊNCIAS).

- **10/12, Frente A:**
  - implementação completa, revisão independente com 3 achados importantes e 4 menores, todos corrigidos;
  - build ok, PR #183 aberta e comentário na NOB-110;
  - amostras em `amostras/`, não versionadas.

- **10/12, Frente B:**
  - implementação e complementos (pendência de complementar, teleconsulta, aviso de nome);
  - revisão independente: 1 achado importante (o coordenador conseguia liberar o próprio ASO) e 3 menores, todos corrigidos;
  - build ok, PR #184 aberta e comentário na NOB-163.

- **10/12, Frente C1:**
  - revisão independente com 2 achados importantes (coleção Postman legada e prazo de guarda do prontuário com os Anexos) e 5 menores, todos corrigidos;
  - amostra de multissetor sem ECG para motorista;
  - PR #185 aberta.

- **10/12, Frente C2:**
  - o agente parou quando a sessão foi encerrada, com o trabalho só no disco;
  - estado registrado em 12-HANDOFF §3; ordem de merge em 09.

- **10/12, retomada (tarde):**
  - O trabalho da C2 foi preservado:
    - backup em patch + tar no scratchpad;
    - commit WIP `d4b39374`, só com caminhos explícitos (60 arquivos), enviado ao GitHub.
  - O alerta do separador na 0100 era **falso**: a conferência anterior cortava a linha em 200 caracteres. A FK `(clinic_id, org_id)` é composta e impede vincular clínica de outra organização.
  - CI do GitHub **voltou a funcionar**: as PRs #183, #184 e #185 passaram nos 4 checks oficiais (lint/typecheck, build, DOCX/PDF, unitários + integração).
  - Em execução:
    - agente de finalização da C2 (testes, correções, amostras);
    - auditoria clínica só de leitura das Frentes A e B (dispensa, reaproveitamento, liberação, compatibilidade da API).

- **10/12, auditoria clínica das Frentes A e B** (só leitura, sobre os refs remotos):
  - **Defeito confirmado na #183, dispensa de complementar:**
    - a categoria `not_required_on_occasion` é aberta e aceita justificativa livre;
    - a dispensa vence **resultado pendente** (ordem de precedência errada);
    - o examinador consegue contrariar o plano do coordenador (NR-7 7.5.4 d);
    - causa raiz: os itens previstos ignoram a ocasião (tipo de exame) e a periodicidade do item.
  - **Defeito confirmado na #183, reaproveitamento em 90 dias:**
    - é automático, mas a NR-7 7.5.17 diz "a critério do médico responsável", e a matriz 04 pede aceite explícito;
    - a mensagem põe a regra de mesma empresa (decisão MED-07) ao lado da norma, como se fosse exigência legal.
  - **Defeito confirmado na #184, liberação do coordenador:**
    - complementar ausente ou com resultado pendente é tratado como pendência "clínica" liberável, o que contorna o bloqueio da #183;
    - a conclusão diverge, mas pode ser liberada, quando é um dos 6 campos da P4 (deveria bloquear);
    - beco sem saída quando o coordenador é o próprio examinador;
    - a liberação não reconfere o estado.
  - **Lacuna:** não existe modelo de "resultado alterado", que é o único gatilho legítimo da liberação na P4.
  - **OK:** compatibilidade de `clinicalExamModality`. Nenhum consumidor quebra, não há preenchimento automático e ASO legado não aparece como desatualizado.
  - **Decisão:**
    - correção em branch própria no topo da pilha, porque depende de `exam_types`, que vem da C2;
    - **#183 e #184 não devem ser publicadas sem a PR corretiva** (registrado no 09).

- **10/12, C2 finalizada** (commits `d0a37741`, `15896be8`, `12a7dfa7`, `5f444ae1` sobre o WIP `d4b39374`):
  - unitários: 3222 aprovados;
  - integração: 429 aprovados e 4 pulados, mais 121 (ASO e exames);
  - build: ok;
  - amostras: PCMSO simples (6 páginas), multissetor (15) e `cronograma-exemplo.pdf` (5).
- **Revisão independente da C2:** 3 achados importantes e 4 menores, em correção pelo agente.
  - Importantes: injeção em CSV; vencimento pela data do último exame de qualquer tipo; recorrência menor que 12 meses.
  - A mesma rodada tira o ECG das amostras.

- **10/12, C2:**
  - correções da revisão: `f0fd3642`..`370f44e4`;
  - build ok e PR #186 aberta;
  - comentário na NOB-109;
  - aviso de "não mergear isoladamente" deixado na #183 e na #184.
- **10/12, PR corretiva clínica iniciada:** branch `NOB-110-fix/medicina-correcoes-clinicas`, migration 0101.

- **10/12, PR corretiva:**
  - Commits `2e3f9869`..`d4294b61`, migration 0101.
  - Integração rodada pelo coordenador da execução: 51 suítes e 551 testes aprovados, 4 pulados (ASO, exames, REST, plano, PCMSO e plataforma).
  - Revisão independente: 4 achados importantes e 3 menores, em correção pelo agente.
    - A equipe conseguia gerar "autoavaliação" escolhendo o médico do exame.
    - A interpretação do resultado podia ser gravada pela equipe, e o valor nulo contava como "não alterado".
    - A exceção do Quadro 1 (7.5.15) funcionava como dispensa aberta.
    - A liberação não reconferia os 6 campos.

- **10/12, PR corretiva (2ª rodada):**
  - Commits `1ae5d9cf` e `0d5bbc42` corrigiram 6 dos 7 achados.
  - A re-revisão achou um **bloqueador**: a equipe ainda contornava a revisão clínica de duas formas.
    - Marcando o resultado como "pendente" e entregando o ASO.
    - Excluindo o procedimento ou a fonte de reaproveitamento.
  - Também falta repetir no banco a reconferência dos 6 campos na liberação.
  - Correção em andamento pelo agente.
  - A integração ampla sobre `0d5bbc42` (toda a Medicina, REST e exames de pgr, plataforma) **terminou antes** de o sistema encerrar o processo por falta de memória:
    - 69 suítes aprovadas, 1 pulada;
    - 711 testes aprovados, 4 pulados.
  - Ela precisa ser repetida depois da correção do bloqueador.
  - A RAM livre está baixa (cerca de 3 GB): processos de terceiros ocupavam cerca de 6 GB.

- **10/12, PR corretiva concluída:**
  - Bloqueador corrigido em `1ba4c277` e `bc8a0016`.
  - Validação no HEAD `bc8a0016`:
    - unitários 3256/3256;
    - integração de ASO, exames e REST: 140 aprovados;
    - integração de plano, PCMSO, clínicas, prontuário, afastamentos, relatório e plataforma: 457 aprovados e 4 pulados;
    - build, typecheck e lint sem erros.
  - PR #187 aberta.

- **10/12, Frente D:**
  - revisão independente: 4 achados importantes e 4 menores, todos corrigidos em `17c3cb00`..`9b418b46`;
  - unitários 3284/3284, integração 83, build ok;
  - PR #188 aberta e comentário na NOB-108;
  - a CI oficial da #186 e da #187 passou nos 4 checks.
- **10/12, docs:** 08-RELATORIO-DE-TESTES criado e matriz 05 atualizada com o status atual.

- **10/12, docs:**
  - 10 atualizado: CI resolvida (O3) e novas pendências médicas M7 (mapeamento do Quadro 1) e M8 (validação das regras da #187).
  - 13-CHECKLIST-IDENTIDADE-MEDICA criado. Ele não atribui nada ao Douglas, conforme a NOB-162.
  - 14-CONCILIACAO-REQUISITOS em produção por agente só de leitura.

- **10/12, conciliação (doc 14):** 117 linhas.
  - Atendido 60, Parcial 30, Implementação necessária 7, Recomendação opcional 8, Dependência externa 10, Fora do escopo 2.
  - Achados confirmados por mim:
    - a amostra do PCMSO tem EEG de rotina (0536) no grupo Manutenção;
    - o item c do relatório analítico está desatualizado depois da #187;
    - aptidões específicas no ASO (NR-7 7.5.19.2) não existem;
    - recibo de resultado sem exame clínico (7.5.19.3) não existe.

- **10/12, Frente E:**
  - Entregue pelo agente.
  - No meu teste de unitários completos, 2 suítes de página falharam (`date-display-pages`, `clinical-record-page`). O build passou.
  - A revisão independente achou:
    - **vazamento:** o owner via na trilha de acesso "condição crônica registrada";
    - impossibilidade de corrigir a data de retorno;
    - um teste de unicidade que exercitava o caso errado.
  - Correções enviadas ao agente.
- **10/12:** CI da #188 verde nos 4 checks. Rascunho do doc 11 criado.

- **10/12, Frente E:**
  - Correções da revisão feitas em `bd49b86a`..`17514500`.
  - Validação no HEAD: unitários 3299/3299; integração da Medicina 394; plataforma 343 aprovados e 4 pulados; build e lint ok.
  - PR #189 aberta, com comentários na NOB-143 e na NOB-139.

- **10/12, Frente F:**
  - Entregue pelo agente. Na validação: unitários 3325/3325, integração de toda a Medicina 402.
  - A revisão independente achou 2 bloqueadores:
    - a nova versão do plano perde as atividades críticas sem aviso;
    - excluir uma aptidão depois da assinatura não torna o ASO não vigente.
  - Achou também 4 problemas importantes:
    - o histórico das aptidões é mutável;
    - o fluxo B deixa passar trabalhador sem GES;
    - a checagem existe só na aplicação;
    - o item c pode expor uma célula pequena.
  - Correções enviadas ao agente.

- **10/12, Frente F:**
  - Correções em `02a594cc`..`1543b9e1`.
  - Validação: unitários 3333; integração da Medicina 407; plataforma 343; build e lint ok.
  - PR #190 aberta e comentário na NOB-110.

- **10/12, Frente G (S-2220):**
  - Entregue: XSD oficial S-1.3 vendorizado (os 3 pacotes são idênticos para o evtMonit), rascunho em `esocial_events`, sem transmissão.
  - Validação no HEAD: unitários 3368, integração 432, build ok; o `.wasm` e os XSD estão no trace da rota.
  - A revisão não achou bloqueador. Achados importantes:
    - rascunho de ASO substituído pode ficar vivo, numa corrida;
    - `indRetif` é sempre 1.
  - Há ainda alguns achados menores. Correções enviadas ao agente.

- **10/12, Frente G:**
  - Correções em `fc35a9f2` e `beedf035`. Conferi que os arquivos truncados durante a sessão do agente ficaram íntegros.
  - Validação: unitários 3373; integração 437; plataforma 343; build e lint ok.
  - PR #191 aberta e comentário na NOB-140.

- **10/12, revisão do fluxo integrado (doc 15, SHA `beedf035`):**
  - Sem bloqueador. As migrations 0097–0104 não desfazem regras anteriores.
  - 5 achados importantes e 1 menor:
    - **A1:** uma liberação antiga continua cobrindo um resultado que muda depois.
    - **A2:** o rascunho do S-2220 de um ASO desatualizado continua visível.
    - **A3:** a entrega aceita ASO desatualizado.
    - **A4:** o item c pode ser deduzido por subtração.
    - **A5:** excluir o exame de origem do reaproveitamento.
    - **A6:** comparação v4 × v5 ignora o reaproveitamento.
  - **Decisão:** corrigir numa PR corretiva no topo da pilha (migration 0106), depois da fadiga (0105). Corrigir nas PRs do meio exigiria force push, que é proibido.

- **10/12, Frente H (fadiga):**
  - Validação: unitários 3397; integração da Medicina e do eSocial 442.
  - A revisão não achou bloqueador e achou 3 problemas importantes de privacidade e concorrência:
    - diferença entre leituras;
    - um trabalhador com muitos check-ins dominando a célula;
    - corrida na publicação.
  - Correções enviadas ao agente:
    - agregados só de meses fechados e congelados;
    - um valor por trabalhador;
    - supressão de homogeneidade;
    - nenhum valor bruto sai do SQL;
    - checagem de papel no banco.

- **10/12, Frente H:**
  - Correções em `068e47a5`..`ff0bfc29`.
  - Validação: unitários 3398; integração (Medicina, eSocial, exames e empresas) 463 aprovados. O sistema encerrou o processo por falta de memória **depois** de o resultado ser impresso.
  - Build local não executado: só 2,2 GB livres; processos de terceiros que não encerro.
  - PR #192 aberta e comentário na NOB-142.

- **10–11/12, corretiva do fluxo integrado:**
  - Entregue em `7deb4fdb`..`d9dc27c0`.
  - Na minha rodada completa de unitários, 2 expectativas tinham ficado antigas por causa das próprias mudanças. Foram corrigidas em `c09009fa`, e o resultado foi 3405/3405.
  - A revisão achou 3 problemas importantes:
    - **o bloqueio de entrega (A3) estava largo demais:** barrava a entrega de ASO histórico por mudança de PGR, GES ou empresa;
    - TOCTOU da impressão digital (A1);
    - `stale` do S-2220 só por elegibilidade.
  - Achou também 2 problemas menores. Correções enviadas ao agente.
- **11/12:** CI da #191 e da #192 verde nos 4 checks. O build oficial da #192 cobre o build local que não rodou.

- **11/12, testes finais (§15) no HEAD cumulativo `6a9fffa6`:**
  - Unitários: 3406/3406.
  - Integração completa (247 suítes, migrations do zero):
    - Medicina e eSocial: 436;
    - pgr: 392;
    - plataforma e compartilhados: 878 aprovados, 14 pulados;
    - demais domínios: 451.
  - Build e lint ok. Prettier limpo nos arquivos da pilha; os 47 avisos vêm só dos docs não versionados desta pasta.
- **11/12:** PR #193 aberta e comentário na NOB-110.

## Próxima ação

1. Docs finais: 11 e 12, README da Medicina e PR de documentação sanitizada.
2. Relatório final A–J para o Carlos.
