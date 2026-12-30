# Verificação de identidade profissional: provisionamento do operador (NOB-158)

O acesso clínico só existe para profissional com identidade verificada por um **operador designado
da plataforma**, independente do escritório. Este documento descreve o provisionamento seguro. Ele
não designa ninguém: a nomeação dos operadores, o canal de conferência, a política de evidências e a
validade definitiva são decisões do Carlos e precisam estar aprovadas antes da produção.

Enquanto nada abaixo estiver feito, a verificação fica indisponível, e o acesso clínico de todos os
vínculos continua bloqueado. Isso é intencional (falha fechada).

## 1. Papel de banco

A migration `0071_professional_identity_verifications` cria o papel **`identity_verifier` (NOLOGIN)**
e dá a ele só o necessário:

- `SELECT` em `identity_verifiers`, pedidos, verificações, decisões, `medicos`, `org_memberships` e `orgs`;
- `INSERT` em `professional_identity_verifications` e `professional_identity_review_events`.

Ele não tem acesso a nenhuma tabela clínica (prontuário, exames, afastamentos). O `app_runtime` não é
membro desse papel e não tem escrita nas verificações nem leitura da designação.

## 2. Conta de login do operador (infraestrutura)

Feito pelo Carlos, por ambiente, com a conta administrativa do banco, **fora** do
app e das migrations:

```sql
-- Senha gerada e guardada no cofre de segredos; nunca em código ou em log.
CREATE ROLE identity_verifier_login LOGIN PASSWORD '<segredo>' IN ROLE identity_verifier;
```

Para usar o pooler (Supabase), siga o mesmo procedimento usado na criação do `app_runtime`. Configure no
projeto da Vercel, só no servidor:

- `IDENTITY_VERIFIER_DATABASE_URL`: URL dessa conta (nunca a de migrations nem a do `app_runtime`);
- `IDENTITY_CHALLENGE_SECRET`: segredo aleatório longo do desafio de controle da conta;
- `IDENTITY_VERIFICATION_VALIDITY_MONTHS`: validade em meses (1 a 12; padrão 12, decisão NOB-158). Valor maior é limitado a 12 pelo app, e o banco recusa mais de 12 meses (migration `0083`). Verificações antigas com validade maior valem, na autorização, só até 12 meses depois da conferência; as datas gravadas não mudam.

Nenhuma dessas variáveis é exposta ao navegador.

## 3. Designação de operadores

A designação fica em `identity_verifiers` e **não tem caminho pela aplicação**. Nem owner, nem master,
nem o próprio operador designam. Ela é feita com a conta administrativa do banco, depois da aprovação
formal do Carlos:

```sql
INSERT INTO public.identity_verifiers (user_id, designated_by)
VALUES ('<id Clerk do operador aprovado>', '<quem executa o provisionamento>');
-- Revogação (o histórico fica):
UPDATE public.identity_verifiers
   SET revoked_at = now(), revoked_by = '<quem executa>', revoke_reason = '<motivo>'
 WHERE user_id = '<id>' AND revoked_at IS NULL;
```

Além da designação, a tela `/admin-global/identity-verifications`, as Server Actions e as rotas REST `/api/v1/admin/identity-verifications(…)` exigem que o operador seja master pela sessão Clerk real. O bypass dev da REST não substitui essa sessão, e a conta do operador nunca vem do header `x-dev-user`.

## 4. Regras que o banco garante

- O operador não verifica a própria conta nem contas de escritórios dos quais é membro.
- A verificação exige pedido em aberto feito pela própria conta do profissional.
- O CRM/UF conferidos precisam ser iguais ao cadastro no momento da aprovação.
- O checklist precisa estar completo.
- Revogação ou expiração cortam o acesso clínico na hora.
- **Mudança material do cadastro invalida a verificação (NOB-162, migration `0139`, decisão de
  29/12/2026).** Mudar o número do registro ou a UF do conselho para valor diferente do que a
  verificação conferiu, ou mudar a categoria profissional ou o nome do profissional, grava, na mesma
  transação, um evento `invalidated` em `professional_identity_review_events` para cada verificação
  vigente dele, com quem alterou e o motivo. O acesso clínico cai na hora. Completar uma UF vazia
  com a mesma UF conferida não invalida.
- **Restaurar o valor anterior não reativa** a verificação invalidada. A própria conta pede nova
  verificação e o operador confere de novo.
- **Mudança só de formatação não invalida.** O banco compara por chave normalizada
  (`identity_registration_key`, `identity_name_key`): no número, pontuação, espaços e zeros à
  esquerda; na UF, espaços e caixa; no nome, espaços, pontuação ASCII e caixa. Número com letras
  (ex.: `12345-MA`) não é adivinhado: mudar para ele é mudança material. Acento diferente no nome
  também conta como mudança material (conservador).
- Só o gatilho `medicos_identity_change_invalidates` grava `invalidated`; o operador grava só
  `rejected` e `revoked`, e o `app_runtime` não grava decisão nenhuma.
- **Revogar a designação de um operador bloqueia novas aprovações dele**, mas não invalida as
  aprovações anteriores. A revisão delas é decisão explícita (seção 5.2).
- Cada conferência do código fica em `identity_challenge_attempts` (0072), só inclusão e sem o código.
  Só o operador grava e lê; o `app_runtime` não tem acesso.

## 4.1 Limites do código de controle da conta

A aplicação conta só os códigos errados e serializa as tentativas da mesma conta e do mesmo operador:

- **5 por pedido**, no total. Esgotado, o operador recusa o pedido e o profissional abre outro.
- **10 por conta do profissional em 24 h**, somando pedidos e operadores (força bruta distribuída).
- **10 por operador em 1 h**, somando todas as contas.

Com o limite esgotado, nem o código certo é conferido. Bloqueio repetido de operador ou de conta é sinal
de abuso e deve ser investigado (consulta somente leitura em `identity_challenge_attempts`).

## 5. Procedimento operacional (decisões A–E aprovadas em 03/11/2026)

1. O profissional pede a verificação em **Minha identidade profissional**.
2. O operador faz a conferência **presencial ou por vídeo ao vivo, sem gravação**:
   - documento oficial de identidade;
   - documento ou registro profissional;
   - situação do CRM/UF em fonte oficial;
   - correspondência entre pessoa, documentos e cadastro.
3. **Controle da conta:** o profissional lê ao operador o código de 6 dígitos exibido na sessão
   autenticada dele. O código muda a cada 5 minutos e vale no máximo ~10 minutos. O operador pede
   que o profissional recarregue a tela durante a chamada e leia o código atual.
4. O operador registra método, fonte consultada e uma referência de auditoria. Fotos ou documentos não
   são guardados na aplicação.

A conferência documental reduz, mas **não elimina**, o risco de fraude (por exemplo, documentos de
terceiros). A evolução prevista é o certificado ICP-Brasil (MED-12).

Validade de 12 meses (decisão D): a renovação é uma nova verificação. **Guarda das evidências
(decisão C):** só metadados (checklist, método, fonte e referência), sem documento bruto e sem
exclusão automática. O prazo de retenção depende de base jurídica escrita (LGPD e obrigações
aplicáveis) e não foi presumido.

### 5.1 Incidente de sessão ou de conta (risco residual aceito)

Um código copiado de uma sessão que depois foi revogada continua valendo até o fim da janela (no
máximo ~10 minutos). Mesmo assim, **não dá acesso a quem copiou**:

- a verificação fica gravada para a conta dona do pedido;
- todo acesso clínico exige, no momento do uso, uma sessão viva da própria conta e associação
  ativa ao escritório.

Se houver suspeita de sessão ou conta comprometida:

1. No Clerk: revogar as sessões da conta e exigir troca de senha (e MFA, se disponível).
2. Recusar os pedidos de verificação em aberto da conta
   (`POST /api/v1/admin/identity-verifications/requests/{id}/reject`, motivo "incidente de sessão").
3. Se uma verificação foi aprovada durante o incidente, revogá-la
   (`POST /api/v1/admin/identity-verifications/{id}/revoke`). O acesso clínico cai na hora.
4. Registrar o incidente e a data, sem dado clínico, e só abrir novo pedido depois de a conta estar
   sob controle do titular.

### 5.2 Operador comprometido: revisão e revogação das aprovações dele (NOB-162)

Não há dupla aprovação: uma aprovação de um operador designado basta. Se um operador for
comprometido (conta, credencial ou conduta):

1. **[Carlos] Revogar a designação** no banco (seção 3). A partir daí, o banco recusa qualquer nova
   aprovação, recusa ou revogação feita por ele.
2. **Outro operador designado** (master pela sessão real) lista as verificações aprovadas pelo
   operador revisado, com a situação de cada uma (`active`, `revoked`, `invalidated`, `expired`):
   `GET /api/v1/admin/identity-verifiers/{userId}/approvals`. Só metadados.
3. Decide: revogar uma a uma (`POST /api/v1/admin/identity-verifications/{id}/revoke`, com motivo)
   ou todas as vigentes em lote
   (`POST /api/v1/admin/identity-verifiers/{userId}/approvals/revoke`, `{ "reason": "…" }`, mínimo
   de 10 caracteres). O lote só roda com a designação do operador revisado já revogada. Cada
   revogação é um evento `revoked` do operador que agiu, com o motivo informado; o acesso clínico
   correspondente cai na hora. Reaplicar o lote não duplica nada.
4. Os profissionais afetados pedem nova verificação, conferida por outro operador.
5. Registrar o incidente (data, operador, quantidade revogada), sem dado clínico.

Nada é apagado: verificações, eventos e a designação revogada ficam como histórico.

## 6. Liberação (expand/contract)

A 0071 já aplica a regra no banco. Na janela do deploy, e até haver verificação, todo acesso clínico
fica bloqueado: falha fechada, sem bypass. Ordem recomendada por ambiente:

1. rodar o inventário da NOB-159 (somente leitura);
2. provisionar a conta, o segredo e os operadores aprovados;
3. publicar;
4. conferir os profissionais;
5. validar o acesso clínico.

## 7. Checklist de provisionamento por ambiente (NOB-162)

Executado pelo Carlos, por ambiente (homologação antes de produção). Nenhum segredo neste documento;
senhas e URLs ficam no cofre e nas variáveis do servidor.

**Pré-requisitos**

- [ ] Migrations aplicadas até a `0139_identity_change_invalidates` (journal conferido).
- [ ] Papel `identity_verifier` existe e é `NOLOGIN`; o `app_runtime` **não** é membro dele
      (`pg_auth_members`).

**Ordem dos passos**

1. [ ] Inventário NOB-159 somente leitura (`SET default_transaction_read_only = on`): vínculos sem
       convite não revogados; verificações com validade acima de 12 meses; `convalidated` de
       `ck_identity_verifications_validity` e `ck_identity_verifications_evidence_ref`; `medicos`
       sem UF por categoria; operadores ativos que são membros de algum escritório (esperado: 0);
       eventos `invalidated` gravados pela própria `0139` (`actor_user_id = 'system:migration-0139'`).
2. [ ] Criar o login `identity_verifier_login` (`LOGIN … IN ROLE identity_verifier`), senha
       aleatória guardada no cofre (seção 2). Com pooler, mesmo procedimento do `app_runtime`.
3. [ ] Variáveis só do servidor, no projeto da Vercel do ambiente:
   - `IDENTITY_VERIFIER_DATABASE_URL` (conta do passo 2; nunca a de migrations nem a do
     `app_runtime`);
   - `IDENTITY_CHALLENGE_SECRET` (aleatório e longo; diferente por ambiente);
   - `IDENTITY_VERIFICATION_VALIDITY_MONTHS=12`.
4. [ ] Confirmar que `DEV_API_AUTH_BYPASS` não está ligado em produção; redeploy.
5. [ ] Designar os operadores aprovados formalmente (seção 3): master no Clerk, linha em
       `identity_verifiers` com `designated_by`, nenhum vínculo com escritório.
6. [ ] `VALIDATE CONSTRAINT` de `ck_identity_verifications_validity` e
       `ck_identity_verifications_evidence_ref` só se o inventário der 0 linhas fora da regra em
       todos os ambientes (preferir por migration, para nenhum ambiente divergir).

**Como validar**

- [ ] `/admin-global/identity-verifications` mostra a verificação **disponível** (sem a mensagem
      de configuração faltando) para o operador designado; conta sem designação recebe 403.
- [ ] Com um profissional **de teste**: pedido → código de 6 dígitos lido ao vivo → aprovação →
      ato clínico liberado para ele e 403 para o owner.
- [ ] Com o mesmo profissional de teste: reformatar o CRM (ex.: com ponto) mantém o acesso; trocar
      o número corta o acesso e cria um evento `invalidated`; voltar ao número antigo **não**
      devolve o acesso.
- [ ] `GET /api/v1/admin/identity-verifiers/{userId}/approvals` lista as aprovações do operador de
      teste.

**Como revogar**

- Uma verificação: `POST /api/v1/admin/identity-verifications/{id}/revoke` (`{ "reason": "…" }`).
- A designação de um operador: SQL da seção 3 (só o Carlos).
- As aprovações vigentes de um operador revogado: seção 5.2.
- **Nunca** revogar a verificação de um médico real para teste; usar só contas de teste.
