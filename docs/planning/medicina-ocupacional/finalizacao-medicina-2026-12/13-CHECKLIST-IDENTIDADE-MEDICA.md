# 13 · Checklist operacional: identidade médica (NOB-121, NOB-158, NOB-159, NOB-162)

## Para quem é este checklist

- **Responsável:** segundo a NOB-162 e a correção registrada pelo Carlos em 03/11/2026, a execução cabe ao Carlos, com o Claude Code como executor. **Nada aqui é atribuído ao Douglas.** Se o único acesso administrativo ao banco ou à Vercel de algum ambiente estiver com outra pessoa, o Carlos decide como prosseguir.
- **Base:** `docs/deploy/identity-verifier.md` (na develop), migrations 0071, 0072 e 0083, e as issues citadas.
- **Situação do código:** a regra é aplicada no banco e no app em **falha fechada**: sem operador provisionado e verificação concluída, nenhum médico pratica ato clínico. Isso já está na develop. O que falta é **operação**, não código.

## A. Antes de tudo (bloqueia a homologação)

- [ ] **Bypass de autenticação:** confirmar na Vercel, no projeto de homologação, que `DEV_API_AUTH_BYPASS` **não** está `true`. Com bypass ligado, as rotas `/api/v1/*` aceitam cabeçalhos forjáveis.
- [ ] **Merges:** fazer o merge da pilha #183 → #188 na ordem do doc 09 e conferir o CD (migrations, build e publicação).
- [ ] **Journal da homologação:** consulta só de leitura, com credencial autorizada. Esperado depois da pilha: migration 0102 aplicada, `count(*)` = 103 em `drizzle.__drizzle_migrations`. **Não inferir isso pelo log do CD.**

## B. Papel e conta do operador (NOB-162, runbook §1–§2)

- [ ] Conferir que o papel `identity_verifier` existe, é NOLOGIN e tem só os grants do runbook. O `app_runtime` não pode ser membro dele.
- [ ] Criar `identity_verifier_login` (LOGIN, `IN ROLE identity_verifier`) com a conta administrativa, fora do app e das migrations. Senha só no cofre.
- [ ] Configurar na Vercel, apenas no servidor:
  - `IDENTITY_VERIFIER_DATABASE_URL`;
  - `IDENTITY_CHALLENGE_SECRET` (longo e aleatório);
  - `IDENTITY_VERIFICATION_VALIDITY_MONTHS` = 12.
- [ ] Documentar a rotação dos segredos. **Nunca colocar segredos no Linear, em PR ou no chat.**

## C. Designação de operadores (decisão A)

- [ ] Identificar **dois membros independentes da plataforma**, sem vínculo com escritórios clientes. Não inventar contas.
- [ ] Obter a aprovação formal do Carlos para os dois.
- [ ] Inserir os dois em `identity_verifiers` com a conta administrativa (runbook §3).
- [ ] Os dois precisam ser **master** pela sessão Clerk real.
- [ ] Testar a revogação de um operador (`revoked_at`) e conferir que o histórico continua lá.
- [ ] **Decisão pendente:** "dois verificadores" significa dois operadores elegíveis ou duas aprovações em cada caso? Hoje o código exige **uma** conferência por um operador elegível.

## D. Inventário dos vínculos legados (NOB-159), só leitura

- [ ] Em homologação e produção, com credencial de leitura autorizada, registrar apenas **contagens agregadas**:
  - vínculos médico ↔ conta com `invitation_id` nulo;
  - autovínculos (`linked_by = user_id`);
  - verificações com validade acima de 12 meses (para o `VALIDATE` do CHECK da 0083);
  - CRMs canonicamente equivalentes;
  - declarações sem `job_role_id`;
  - contextos com mais de um ASO ou PCMSO assinado vigente.
- [ ] **Não** alterar, revogar nem excluir vínculo real. A regra aprovada (opção A) é que o vínculo legado só ganha efeito depois da verificação independente e da reconfirmação pelo próprio profissional.
- [ ] Com o inventário de validades zerado e a decisão do Carlos: `ALTER TABLE professional_identity_verifications VALIDATE CONSTRAINT ck_identity_verifications_validity`.

## E. Teste de ponta a ponta em homologação, com dados fictícios

| #   | Passo                                                                                                                 | Resultado esperado                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1   | Profissional fictício pede a verificação em "Minha identidade profissional"                                           | Pedido em aberto                                                        |
| 2   | Operador confere por vídeo ao vivo, sem gravação, e o profissional lê o código de 6 dígitos                           | Verificação gravada com método, fonte e referência, sem documento bruto |
| 3   | Código errado 5 vezes                                                                                                 | O pedido esgota                                                         |
| 4   | Limites de 10 tentativas em 24 h por conta e 10 em 1 h por operador                                                   | Bloqueio                                                                |
| 5   | O operador tenta verificar a própria conta                                                                            | Recusado                                                                |
| 6   | O operador tenta verificar um escritório do qual é membro                                                             | Recusado                                                                |
| 7   | Vínculo legado de teste                                                                                               | Sem acesso clínico até a verificação e a reconfirmação                  |
| 8   | Médico que é o único owner do escritório (NOB-160)                                                                    | Só conclui depois da verificação e do aceite próprios                   |
| 9   | Mudar CRM ou UF do cadastro                                                                                           | O acesso clínico cai na hora                                            |
| 10  | Revogar a verificação                                                                                                 | O acesso clínico cai na hora                                            |
| 11  | Ato clínico depois da verificação: exame, ASO prévio, liberação de ASO externo (#187), bloco de texto do PCMSO (#185) | Permitido só ao examinador ou ao coordenador em vigor                   |
| 12  | O mesmo ato com owner ou colaborador                                                                                  | 403, e zero linhas por SQL direto                                       |

- [ ] Registrar as evidências **sem dado clínico e sem PII**.

## F. Pendências de decisão (não decidir aqui)

- [ ] Dois operadores elegíveis ou dupla aprovação por caso (C).
- [ ] CRM alterado e depois restaurado: reativa a verificação ou exige uma nova? Hoje exige uma nova (falha fechada).
- [ ] Renovação antecipada da verificação antes dos 12 meses.
- [ ] Índice `uq_medicos_org_crm`: hoje um CRM de outra UF ou um CRP de psicólogo colidem. A proposta é categoria + UF + número canônico, depois do inventário (NOB-121).
- [ ] Prazo de retenção das evidências: depende de base jurídica escrita (LGPD). Não presumir 5 anos.

## G. O que **não** fazer

- Não criar verificador, master ou médico fictício em ambiente compartilhado.
- Não usar o bypass para "demonstrar" permissão.
- Não promover a Medicina à `main` antes de A–E estarem concluídos com evidência.
