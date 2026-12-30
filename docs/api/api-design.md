# API Design — SST Manager (estado atual)

> **Natureza da "API".** Há **duas** superfícies:
>
> 1. **Server Actions** (App Router) — a interface usada pela UI do app. São funções `"use server"`
>    invocadas via **POST** pelo framework (header `Next-Action: <id de build>` + payload do React);
>    **POST-only por design do Next** e **não** chamáveis "cruas" por Postman/cURL.
> 2. **REST API `/api/v1`** (Route Handlers) — superfície HTTP RESTful de verdade
>    (GET/POST/PUT/DELETE), testável por Postman. Reusa os mesmos repositórios/validação/erros das
>    actions. **É o que está na coleção Postman** (`sst-manager.postman_collection.json`).
>
> Este documento descreve o contrato lógico (assinaturas, entradas, retornos, erros) de tudo que
> existe hoje.

Atualizado conforme o código em `src/shared/server/actions/` e `src/app/api/`.

## Autenticação, identidade e tenant (PRÉ-REQUISITO)

> **Não há API própria de cadastro/login.** A identidade vive no **Clerk** (provedor de auth),
> conforme a fatia 005 (Modelo B). Operar qualquer CRUD exige: (1) ter conta no Clerk, (2) ter um
> tenant/escritório ativo. Ambos são resolvidos fora das nossas Server Actions.

**Fluxo de pré-requisito (estado atual):**

1. **Cadastro / login** — componentes **hospedados do Clerk** (`<SignUp>` / `<SignIn>`) nas
   páginas `/(public)/sign-up` e `/(public)/sign-in`. É o fluxo/Frontend API do Clerk — **não**
   um endpoint nosso. Não é chamável pela nossa API (nem por Postman como "API nossa").
2. **Provisionamento do escritório (free)** — no evento `user.created`, o Clerk dispara o
   **webhook** `POST /api/webhooks/clerk` → `handleClerkEvent` → `provisionPersonalTenant`, que
   cria o **tenant pessoal** (`orgs`, plano `free`) + **membership `owner`**. Toda identidade
   ganha um escritório próprio automaticamente, **mesmo free** (não vira organização no Clerk
   enquanto free — isso é futuro, no upgrade PRO). Não há passo manual de "criar org" para free.
3. **Sincronização** — o mesmo webhook trata `user.{created,updated,deleted}`,
   `organization.{created,updated,deleted}` e `organizationMembership.{created,updated,deleted}`,
   mantendo `users` e `org_memberships` em dia.
4. **Org ativa** — definida pelo cookie **`tenant_active_org`** e reconciliada por
   `reconcileActiveOrg` (Inv-2: a lista/seleção de tenant é dirigida pelos nossos vínculos, não
   pelo Clerk). Não há endpoint dedicado de troca nesta fatia.
5. **Primeiros passos** — a antiga rota `/(protected)/onboarding` (componentes Clerk
   `<CreateOrganization>` / `<OrganizationList>`) está **aposentada**: hoje só redireciona para
   `/welcome`, porque todo usuário já ganha o tenant pessoal no cadastro (passo 2). O cadastro
   termina em `/welcome` (e quem abre `/sign-up` já logado também vai para lá). Para a staff, a
   `/welcome` mostra o progresso e o próximo passo da **Trilha de Sucesso** (`/getting-started`),
   que é derivada dos dados do tenant, sem tabela: Server Action `getOnboardingProgressAction` e
   REST `GET /api/v1/onboarding` (ver "Sumário" e o Postman, pasta "Trilha de Sucesso"). Desde a
   F8 · P4, `/getting-started` também mostra a trilha por empresa e serviço (`?company=<id>`).
   A etapa `pgr.approval` segue o gate da assinatura: no detalhe, o parecer favorável é conferido
   contra a versão atual do PGR (`stale` → "Aprovação desatualizada", ator `reviewer`); na lista,
   que não confere a versão, ele fica `error` (não verificado), nunca concluído; parecer
   rejeitado → ator `author` (o elaborador corrige o PGR). O badge do header (layout, toda
   navegação) usa só a Server Action `getOfficeTrailBadgeAction` (`{show}`: há PGR publicado ou
   PCMSO assinado vigente?, uma consulta), não o progresso inteiro; sem REST própria — a mesma
   informação está na etapa `first_document` de `GET /api/v1/onboarding`.

### Endpoints HTTP de verdade (Route Handlers)

Estes **são** HTTP estável e chamáveis por Postman/cURL (ao contrário das Server Actions):

| Método | Rota                   | Auth                                                                | Retorno                                                                                                |
| ------ | ---------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET`  | `/api/me`              | cookie de sessão Clerk                                              | `200 { userId, orgId }` · `401` (sem sessão) · `403 { error: "NO_ACTIVE_ORG" }`                        |
| `POST` | `/api/webhooks/clerk`  | assinatura **Svix** (`svix-id`, `svix-timestamp`, `svix-signature`) | `200 ok\|ignored\|retained` · `400 invalid_payload\|invalid signature` · `500 db error`                |
| `POST` | `/api/webhooks/stripe` | assinatura **Stripe** (`stripe-signature`; emenda 1.5.0)            | `200 ok` · `400 missing\|invalid signature` (sincroniza `orgs.plan` free/pro por evento de assinatura) |

> `GET /api/me` é o equivalente REST da Server Action `meAction`. O webhook **rejeita** payloads
> sem assinatura Svix válida (`verifyWebhook`), então só dispara com o signing secret do Clerk.

### Rota pública de assinatura — `/sign/{token}` (fatia 012)

Página pública (fora de `/api/v1`, **sem Clerk, sem tenant de sessão, sem bypass dev**): a
credencial é o **token HMAC** de 72h gerado por `generateSignTokenAction` (Server Action interna,
office staff — a geração NÃO tem espelho REST de propósito: o token é credencial de escrita e a
superfície pública testável é a própria rota). O token embute `{ orgId, deliveryId, method, iat }`
assinados; a rota resolve o tenant do payload e roda sob `withOrg(orgId)` (RLS backstop).

| Ação   | Rota            | Auth       | Desfecho                                                                                                                                                                              |
| ------ | --------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/sign/{token}` | só o token | página com itens + assinatura · "link inválido" (`TOKEN_INVALID`, uniforme p/ adulterado/inexistente) · "link expirado" (`TOKEN_EXPIRED`, >72h) · "já confirmado" (negócio, não erro) |
| `POST` | `/sign/{token}` | só o token | Server Action `submitSignatureAction`: `pending → signed_qr\|signed_link` (o `method` vem do payload assinado, nunca do cliente) · repetida → `ALREADY_SIGNED` (mensagem, nunca 500)  |

- Anti-enumeração: espaço de chave HMAC-SHA256 + resposta uniforme; rate-limit por IP é controle
  complementar na **borda** (Cloudflare/WAF — infra, fora do app). `Cache-Control: no-store`.
- O painel interno da entrega reflete a assinatura por **polling** do `signature_status`.

### Integrações externas (`/api/integrations`) — Route Handlers de consulta

Camada de plataforma reutilizável (autofill de formulários). **Só sessão** (`requireAuth()`) — CEP e
CNPJ são **dados públicos**, não do tenant; logo **sem** tenant/papel e **sem** bypass dev. Resposta
no mesmo envelope `ActionResult<T>`. Falha externa **nunca** bloqueia o form (o hook trata em silêncio).

| Método | Rota                            | Auth         | Retorno                                                                                          |
| ------ | ------------------------------- | ------------ | ------------------------------------------------------------------------------------------------ |
| `GET`  | `/api/integrations/cep/{cep}`   | sessão Clerk | `200 ok(endereço)` · `404 NOT_FOUND` · `422 VALIDATION` (formato) · `502 UPSTREAM_ERROR` · `401` |
| `GET`  | `/api/integrations/cnpj/{cnpj}` | sessão Clerk | `200 ok(empresa+endereço)` · `404` · `422` · `502` · `401`                                       |
| `GET`  | `/api/integrations/caepi/{ca}`  | sessão Clerk | `200 ok(CaLookupResult)` — 3 estados como payload · `422 VALIDATION` (formato) · `401`           |

- Provedores: **ViaCEP** (`viacep.com.br/ws`) e **BrasilAPI** (`brasilapi.com.br/api/cnpj/v1`), sem API
  key. `src/shared/integrations/**` valida formato antes de chamar (evita request inútil), aplica
  timeout (`AbortController`) e cacheia só o sucesso.
- ⚠️ **Gotcha**: a BrasilAPI responde **403** ao User-Agent padrão do runtime — o cliente HTTP interno
  manda um `User-Agent` identificável (`providers/http.ts`). Ao testar via cURL, o UA do curl já passa.
- **CAEPI é 100% local** (fatia 011): a consulta lê a tabela global `caepi_certificates` (espelho da
  base pública do MTE, alimentada pelo job `scripts/caepi-sync.ts`) — **nenhum fetch externo por
  request**. Contrato `CaLookupResult`: `{ status: "valid" | "expired", ca, manufacturer, norm,
validUntil, equipmentName? }` ou `{ status: "not_found", ca, baseUnsynced? }`.
  **Divergência consciente do 404 de CEP/CNPJ**: os 3 estados voltam como **payload 200** —
  `not_found`/`expired` são resultado informativo de negócio (aviso na UI, nunca bloqueia o
  cadastro), não falha de transporte; é o que permite ao hook `use-caepi-validation` reusar o
  `useLookup` (que só entrega dado em `response.ok && body.ok`). Sem cache (`Cache-Control:
no-store`): a resposta depende de "hoje" (um CA que vence hoje muda de estado amanhã).

## REST API (`/api/v1`) — CRUD por HTTP

**Serviços por empresa (NOB-100):** `GET /api/v1/companies/{id}/modules` consulta habilitações e histórico paginado; `PUT` altera um serviço, exclusivamente para owner. Ver seção Serviços por empresa abaixo.

Camada **RESTful** sobre Route Handlers (`src/app/api/v1/...`), com **verbos de verdade**
(GET/POST/PUT/DELETE) — esta é a superfície testável por Postman/cURL. Reusa os mesmos
repositórios, schemas zod e mapeamento de erro das Server Actions (sem duplicar regra).
Coleção (arquivo **único**): `sst-manager.postman_collection.json` — as variáveis (`baseUrl`,
`devTenant`, `devRole`, ids) ficam na própria coleção (Variables); troque `baseUrl` para alternar
entre local/homolog/prod. (Mantemos só **um** arquivo Postman de propósito.)

> **Por que existe além das Server Actions?** Server Actions são **POST-only** por design do Next
> (doc oficial) e exigem o header `Next-Action` (hash de build) — logo, não-RESTful e não testáveis
> em Postman. Os Route Handlers são a forma Next-nativa de expor REST.

**Recursos** (todos sob `/api/v1`, escopados ao tenant ativo):

| Recurso                                                                                                                                                        | Verbos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/companies` · `/companies/{id}` · `/companies/{id}/dependents`                                                                                                | GET, POST · GET, PUT, DELETE · GET                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/companies/{id}/modules`                                                                                                                                      | GET (habilitações + histórico), PUT (owner)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/companies/{id}/medical-risk-sources`                                                                                                                         | GET (fontes/riscos paginados), POST (registrar fonte pendente)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/companies/{id}/exam-proposal`                                                                                                                                | GET (proposta **só leitura** de exames complementares a partir dos riscos **validados** de fonte vigente, com a referência da NR-7; `requiresMedicalReview: true`; nada é aprovado; `404` empresa de outro tenant, `403` sem Medicina/`client`) — NOB-147                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/companies/{id}/pcmso-readiness`                                                                                                                              | GET (conferência **só leitura** dos dados do PCMSO: itens `blocking`, `warning` e `not_available`, com referência NR-7/MED e link; `ready` só sem bloqueio nem etapa inexistente; não gera, aprova nem assina; `404` outro tenant, `403` sem Medicina/`client`) — NOB-148                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/medicine/procedures` · `/medicine/procedures/{code}`                                                                                                         | GET (`?search=` código ou descrição sem acento, `?page=`/`?pageSize=` ≤ 100; catálogo da **Tabela 27 do eSocial**, só leitura) · GET (`404` para código fora da tabela) — NOB-147                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/medicine/ntep` · `/companies/{id}/ntep`                                                                                                                      | GET (`?cid=` CID-10 e/ou `?cnae=` classe de 4 dígitos ou subclasse, `?version=`; **Lista C do Anexo II do Decreto 3.048/1999 (NTEP)**, só leitura; código malformado → `422`; `kind`: `match` \| `no_match` \| `unavailable` \| `unvalidated` \| `version_not_available`) · GET (classe do CNAE cadastrado da empresa; Medicina habilitada; `status`: `ok` \| `missing_cnae` \| `invalid_cnae`) — informativo, não conclui nexo individual — NOB-113                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/companies/{id}/machines`                                                                                                                                     | GET/POST; `/{machineId}` GET/PUT/DELETE lógico; `/options` GET                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/pgr/{id}/readiness`                                                                                                                                          | GET conferência de preenchimento/consistência; cada item traz `href` (tela que resolve a pendência: avaliações ou medidas do risco, com `returnTo`) e `linkLabel` (texto do link); aviso `medical_communications_open` (§13)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/pgr/{id}/reviews`                                                                                                                                            | GET/POST amostras; `/{sampleId}` GET; `/{sampleId}/decisions` POST                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/pgr/{id}/approval`                                                                                                                                           | GET estado da revisão por documento; POST ativa (201); `/reviewer` POST; `/reviewer/revocation` POST; `/decisions` POST; `/issues/{issueId}/cancellation` POST                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/pgr-basic-offers`                                                                                                                                            | GET/POST versões; `/{id}` GET; `/{id}/publication` PUT                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/work-units` · `/work-units/{id}` · `/work-units/{id}/dependents`                                                                                             | GET, POST · GET, PUT, DELETE · GET                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/job-roles` · `/job-roles/{id}` · `/job-roles/{id}/dependents`                                                                                                | GET, POST · GET, PUT, DELETE · GET                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/ges` · `/ges/{id}` · `/ges/{id}/dependents` · `/ges/{id}/versions`                                                                                           | GET, POST · GET (inclui `exposedWorkers` = efetivo: informado se houver, senão calculado, e o ajuste completo em `exposed`), PUT, DELETE (GES em PGR emitido ou vigente → `409 ALREADY_SIGNED`) · GET · POST (nova versão do GES: copia funções, riscos vivos com avaliações, medidas, ergonomia, EPIs e o ajuste de expostos; troca o GES só nos PGRs em rascunho e devolve `{ id, replacedInPgrs }`, `201`; inexistente ou de outro escritório → `404`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/ges/{id}/exposed-workers`                                                                                                                                    | GET (calculado, informado, efetivo, `adjusted`, justificativa, quem e quando) · PUT `{ informed, reason }` (ajusta o número de expostos; `informed` inteiro > 0, `reason` com ≥ 10 caracteres após trim; devolve o mesmo DTO, `200`) · DELETE (volta ao calculado, `204`); inexistente ou de outro escritório → `404`; validação → `422`; GES com versão sucessora → `422 VALIDATION` (`GES_ALREADY_VERSIONED_MESSAGE`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/ges/{id}/job-roles` · `/ges/{id}/job-roles/{linkId}`                                                                                                         | GET (`?available=true` p/ não vinculadas), POST · PUT, DELETE                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/ges/{id}/risk-suggestions` · `/ges/{id}/risk-suggestions/accept`                                                                                             | POST (sugere riscos por IA — não persiste) · POST (persiste selecionados como rascunho, `201`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/ges/{id}/risk-fill` · `/ges/{id}/risks`                                                                                                                      | POST (preenche 1 risco completo por IA para o formulário — não persiste; foco opcional `{ agentType?, hazard?, description? }`) · GET (riscos do GES, paginado)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/ges/{id}/copy`                                                                                                                                               | GET (prévia da cópia para outra empresa: `?companyId=` opcional; funções com `sourceWorkerCount` e `existsAtDestination`; contagens de riscos, medidas, EPIs que vão e que não vão, NR-17) · POST (cópia independente do GES, `201` `{ id, skippedEpis }`; `pgrId` opcional vincula ao PGR, travado se assinado/publicado → `409 ALREADY_SIGNED`) — #231                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/risks/{id}/control-measure-suggestions` · `/risks/{id}/control-measure-suggestions/accept`                                                                   | POST (propõe medidas de controle por IA na hierarquia da NR-01 — não persiste) · POST (grava as aceitas em `control_measures`, `201`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/job-roles/{id}/training-suggestions` · `/job-roles/{id}/training-suggestions/accept`                                                                         | POST (propõe treinamentos obrigatórios por IA, já casados com o catálogo — não persiste) · POST (vincula; cria no catálogo o que faltar, `201`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/service-orders/{id}/instruction-suggestions`                                                                                                                 | POST (redige instruções de segurança da OS por IA, NR-01 1.4.1 — não persiste)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/employees` · `/employees/{id}` · `/employees/{id}/epi-record`                                                                                                | GET, POST · GET, PUT, DELETE · GET (ficha de EPI, read-only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/pgr` · `/pgr/{id}`                                                                                                                                           | GET (`?search=` empresa/obra/responsável, `?registrationType=crm\|crea\|mte\|not_applicable`, `?companyId=`, `?workUnitId=`; resposta inclui `createdBy`), POST (persiste `created_by` = autor) · GET, PUT, DELETE (documento PGR; sem `/dependents`; `DELETE` em PGR emitido ou vigente → `409 ALREADY_SIGNED`). **`PUT` em PGR assinado ou publicado → `409 ALREADY_SIGNED`** (trava imposta no servidor, não só na UI)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/pgr/{id}/revisions` · `/pgr/{id}/revisions/{revisionId}/archive`                                                                                             | GET (histórico, mais recente primeiro), POST (número **server-side**; `revisionNumber` no body → `422`; `201`; PGR assinado/publicado → `409 ALREADY_SIGNED`) · PUT (arquiva a revisão, #46; idempotente — repetir não é erro; revisão inexistente/cross-tenant → `404`; PGR assinado/publicado → `409 ALREADY_SIGNED`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/pgr/{id}/ges` · `/pgr/{id}/ges/{gesId}`                                                                                                                      | GET (GES vinculados ao PGR), POST (vincula GES; `201`) · DELETE (desvincula; `204`); ambas as escritas em PGR assinado/publicado → `409 ALREADY_SIGNED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/pgr/{id}/risks/{riskId}`                                                                                                                                     | DELETE (exclui o risco pelo inventário do PGR; `204`; a ordem é: PGR assinado/publicado → `409 ALREADY_SIGNED` antes de qualquer checagem; `riskId` de GES não vinculado a este PGR, de outro escritório ou inexistente → `404`; cancela os planos de ação ativos de origem do risco e das suas medidas, na mesma transação; planos concluídos ficam intactos)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/pgr/{id}/consolidated`                                                                                                                                       | GET (visão consolidada read-only: GES → riscos → avaliação vigente → medidas 5W2H + status → EPIs; campos eSocial S-2240; `planCoverage` por risco, #42)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/pgr/{id}/signature`                                                                                                                                          | POST (cria solicitação; body só `ttlSeconds?`; `201` com `publicUrl`+`qrCodeDataUrl`) · GET (estado derivado; **nunca** token/URL)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/pgr/{id}/pdf`                                                                                                                                                | GET (gera o PDF do PGR via Gotenberg; `?color=` opcional para a capa; `application/pdf`; PGR inexistente/cross-tenant → 404; revisão do documento pendente, recusada ou desatualizada → 422; emissão bloqueada pelo teste comercial → 402; serviço de PDF ausente → 503)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/pgr/{id}/docx`                                                                                                                                               | GET (`?format=docx\|pdf`, default `docx`; PGR preenchido pelo template `templates/pgr/pgr-template.docx` com os semi-fixos padrão) · POST (body `{format?, overrides?}` — semi-fixos alterados: `labels`/`titles`/`texts`/`campaigns`, chave desconhecida → 422); binário com `Content-Disposition`; headers `X-Pgr-Docx-Missing-Tags`, `X-Pgr-Generated-At`, `X-Pgr-Template-Sha256`, `X-Pgr-Source-Sha256`, `X-Pgr-Texts-Sha256`, `X-Pgr-File-Sha256` (identificadores técnicos, sem assinatura/parecer); PDF pelo provedor `PGR_DOCX_PDF_PROVIDER` (`gotenberg` padrão \| `google`); PGR inexistente/cross-tenant → 404; template/provedor ausente → 503                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/pgr/{id}/docx-texts`                                                                                                                                         | GET (versões dos textos padrão do PGR, `page`/`pageSize`; devolve `{rows,total,currentOverrides,currentTextsSha256}`) · POST (`{reason, overrides}` — nova versão, 201 `{id,version,textsSha256}`; chave desconhecida ou motivo vazio → 422; PGR publicado ou assinado → 409 `ALREADY_SIGNED`; outro escritório ou fora do escopo → 404)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/pgr/{id}/texts-fill`                                                                                                                                         | POST (a IA pgr-e adapta a introdução e o fim do objetivo do PGR à atividade, à unidade e aos GES — não persiste)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/pgr/{id}/retention-exports`                                                                                                                                  | GET (histórico das exportações do PGR, `page`/`pageSize`; `{rows,total}`) · POST (gera o pacote de guarda em `.zip` com manifesto e SHA-256, 200 binário; arquivo ausente → pacote `incomplete`; Storage indisponível → 503 `EXPORT_UNAVAILABLE`; outro escritório ou fora do escopo → 404)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/commercial-offers`                                                                                                                                           | GET (catálogo comercial à venda, versão vigente por código; só leitura; catálogo global da plataforma; `403` com `COMMERCIAL_CATALOG_ENABLED` desligada) — NOB-114                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/commercial-trials` · `/commercial-trials/{companyId}`                                                                                                        | GET lista paginada (`page`/`pageSize`) e GET por empresa (`owner` e `collaborator`), POST abre a janela de teste da empresa (`201` cria, `200` devolve a janela original; só `owner`); bloqueia a emissão final e o arquivamento do PGR sem direito pago de PGR (`402 EMISSION_BLOCKED`) — NOB-118                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/commercial-interests` · `/commercial-interests/{id}/seen`                                                                                                    | GET (`?companyId`, `?status=open\|seen`, `page`/`pageSize`; só owner), POST (`201` cria, `200` devolve o aberto existente; owner e collaborator) · POST `seen` (idempotente; só owner); caixa interna, sem envio externo — NOB-119                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/commercial-plans-overview`                                                                                                                                   | GET leitura agregada da tela `/plans` (`{canContract, readOnlyMessage, termStart, offers, trials, customers, companies, contracts}`); `owner` recebe tudo, `collaborator` só ofertas e testes com `canContract:false`; `client` → `403`; flag desligada → `403` — NOB-134                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/commercial-customers` · `/commercial-customers/{id}`                                                                                                         | GET (`?kind`, `?status`, `page`/`pageSize`), POST (`201`; consultoria ou cliente direto; duplicado → `409`) · GET, PUT (sem DELETE: só inativa); só owner — NOB-114                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/commercial-contracts` · `/commercial-contracts/{id}`                                                                                                         | GET (`?customerId`, `page`/`pageSize`), POST (`201`; cópia imutável de preço, itens, cotas e vigência; versão fora de venda → `422`) · GET; sem PUT/DELETE; só owner; não cobra — NOB-114                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/commercial-one-off-orders` · `/commercial-one-off-orders/{id}` · `/commercial-one-off-orders/{id}/authorization`                                             | GET lista paginada (`?companyId`, `?status=pending\|paid\|cancelled`, `page`/`pageSize`; `{rows,total}`) e POST (`201`; `{offerId, companyId}` de oferta `one_time` com itens `one_off`; só owner) · GET por id (só owner) · GET autorização (`?companyId` opcional; `{orderId, companyId, status, purchased}`; owner e collaborator); checkout pela rota do contrato; flag desligada → `403`; sem pagamento confirmado o consumidor recebe `402 PAYMENT_REQUIRED` — NOB-117                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/commercial-contracts/{id}/checkout` · `/commercial-contracts/{id}/billing`                                                                                   | POST (`201`; checkout hospedado com chave de idempotência; preço e quantidade resolvidos no servidor; item sem preço no provedor → `422`; só chave de teste, senão `503`) · GET (assinatura espelhada, direitos de uso com motivo e política de atraso); só owner — NOB-132/133                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/commercial-subscription-sheet`                                                                                                                               | GET ficha "Minha assinatura" (`{contracts:[{offerName, items, companies, trials, financial, access, availableActions}]}`): pagamento (`financial`) separado de acesso (`access`); ações calculadas no servidor (`manage_in_portal`, `resume_checkout`); nenhum identificador do provedor sai na resposta; só owner; flag desligada → `403` — NOB-135                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/commercial-contracts/{id}/portal-session`                                                                                                                    | POST abre o portal hospedado do provedor para o pagador da contratação (`{url}` temporária, retorno em `/plans/subscription`); o cliente do provedor é resolvido no servidor, nunca vem do corpo; `503` sem chave de teste; `404` contratação de outro escritório; `422` pagador sem cliente no provedor; só owner — NOB-136                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/commercial-invoices` · `/commercial-invoices/{id}`                                                                                                           | GET (`?contractId`, `page`/`pageSize`; faturas espelhadas com `totalsByService`) · GET (fatura com itens por serviço: PGR e Medicina separados); só leitura; só owner — NOB-116                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/admin/billing/subscriptions` · `/admin/billing/subscriptions/{contractId}` · `/admin/billing/subscriptions/{contractId}/reconcile`                           | GET lista paginada entre escritórios (`?orgId`, `?companyId`, `?service=pgr\|medicine\|pro`, `?status`, `?from`/`?to`, `?search`) · GET ficha (`?orgId`) · POST `{orgId, reason}` reconcilia e audita (motivo ≥ 10 caracteres → senão `422`); só superadmin `users.is_master` (demais → `403`, inclusive owner); flag desligada → `403`; contratação de outro `orgId` → `404`; nunca cobra — NOB-137                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/retention-policy`                                                                                                                                            | GET (estado da política de guarda, versão vigente, histórico e proposta) · POST (`{status, terms, approval?}` — nova versão, 201; só owner; aprovação sem dados de quem aprovou → 422)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/retention-policy/simulation`                                                                                                                                 | GET (`contract_end`, `company_closure`, `document_issue`, `employee_termination` em AAAA-MM-DD; datas de fim de guarda, avisos e trava de descarte por categoria; só cálculo)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/employees/{id}/health-record-guard`                                                                                                                          | GET guarda mínima do prontuário do trabalhador (`{ status: not_started                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | computed                                                                                                                                                                                                                                    | indeterminate, minimumUntil, bases:[{reference, description, until}], pending, lastRecordOn }`; NR-7 7.6.1.1, Lei 13.787/2018 art. 6º, Anexo V 4.1 e 5.4; só datas, nenhum dado clínico; cliente → `403`; outro tenant → `404`) — NOB-110 F2a |
| `/risks` · `/risks/{id}`                                                                                                                                       | GET, POST · GET, PUT, DELETE (inventário de risco do GES; filtros `companyId`/`workUnitId`/`gesId`; `DELETE` é exclusão lógica (`deleted_at`/`deleted_by`, o risco e os filhos somem das leituras e continuam no banco) e cancela, na mesma transação, os planos de ação ativos com origem no risco e nas medidas dele; se o GES está em PGR emitido ou vigente → `409 ALREADY_SIGNED`; inexistente, excluído ou de outro escritório → `404`; contagens de exclusão na linha `/risks/{id}/dependents`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/risks/{id}/dependents`                                                                                                                                       | GET (`?excludePgrId=` uuid opcional; contagens de avaliações, medidas de controle e planos de ação **ativos** que a exclusão cancela, mais os rótulos `Empresa · Obra · emitido em dd/mm/aaaa` dos **outros** PGRs que usam o GES do risco, separados em `pgrs` (rascunhos, editáveis: o risco sai deles também) e `issuedPgrs` (emitidos ou vigentes, ver abaixo) e `gesId` (GES do risco); quem bloqueia é o `DELETE`, não o dependents; inexistente/cross-tenant → `404`; `excludePgrId` inválido → `422`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/risks/{id}/epis` · `/risks/{id}/epis/{linkId}`                                                                                                               | GET (`?available=true&search=` p/ EPIs não vinculados), POST · PUT (neutralização), DELETE (vínculo EPI × risco)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/risks/{id}/epi-fill` · `/risks/{id}/epi-fill/accept`                                                                                                         | POST (a IA pgr-e preenche EPIs do catálogo para o risco — não persiste) · POST (vincula os revisados, `201`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/risks/{id}/control-measure-fill`                                                                                                                             | POST (a IA pgr-e preenche UMA medida de controle para o nível e o status escolhidos, e sugere o prazo pela classificação do risco — não persiste)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/risks/{id}/assessment-fill`                                                                                                                                  | POST (a IA pgr-e preenche critério, probabilidade, severidade e método da avaliação — não persiste)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/risks/{id}/ergonomic-evaluation-fill`                                                                                                                        | POST (a IA pgr-e preenche método, dimensões com fator descrito e observações da avaliação ergonômica — não persiste)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/risks/{id}/assessments` · `/risk-assessments/{id}`                                                                                                           | GET, POST (avaliação 5×5 do risco + bloco NR-09 opcional; 201) · GET, PUT, DELETE (histórico 1:N; `riskLevel`/`result` calculados; sem `/dependents`, sem 409)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/risks/{id}/ergonomic-evaluations` · `/ergonomic-evaluations/{id}`                                                                                            | GET, POST (avaliação ergonômica NR-17 do risco; 201) · GET, PUT, DELETE (histórico 1:N; vigente = `assessedAt` mais recente; sem `/dependents`, sem 409)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/pgr/{id}/nr18-checklist` · `/pgr/{id}/epi-relation`                                                                                                          | GET (leituras **derivadas** do PGR: checklist informativo dos projetos da NR-18 por `doc_type` e relação deduplicada de EPIs; somente leitura — sem POST/PUT/DELETE)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/risks/{id}/control-measures` · `/control-measures/{id}`                                                                                                      | GET, POST (plano de ação 5W2H por nível NR-01; 201) · GET, PUT, DELETE (nível imutável; vários por nível, sem 409 por nível repetido; sem `/dependents`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/categories` · `/categories/{id}`                                                                                                                             | GET, POST · GET, PUT, DELETE                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/medicos` · `/medicos/{id}`                                                                                                                                   | GET (`?search=` nome/CRM, `?clinic=` empresa/clínica, `?status=active\|inactive`), POST (`201`) · GET, PUT, DELETE (`204`) — registro único por escritório+categoria+UF+texto (`uq_medicos_org_registration`, 0125; `DUPLICATE`, inclusive formato equivalente na mesma categoria+UF → `fields.crm`); sem `/dependents`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/clinics` · `/clinics/{id}` · `/clinics/{id}/dependents`                                                                                                      | GET (`?search=` nome/cidade/CNPJ, `?status=active\|inactive`, paginação), POST (`201`) · GET, PUT, DELETE (`204`) · GET `{ examPlanItems, examPlans }` — CNPJ opcional e único por org (`DUPLICATE` em `fields.cnpj`); clínica indicada em item de plano de exames → `IN_USE` (409); sem portal de clínica                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/medicos/{id}/user-links(/{linkId})` · `/medicos/{id}/user-link-invitations(/{inv}/{ação})` · `/me/professional(-invitations)`                                | GET histórico de vínculos · PUT só revoga (`{ reason }`; sem DELETE) · GET convites, POST convidar (`201`, só `owner`) · POST `accept`/`decline` (só a conta convidada), `approve` (outro `owner`, no autovínculo), `cancel` (`owner`) · GET perfil da sessão e convites pendentes — NOB-149/NOB-157                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/me/professional-identity(/requests)` · `/me/medico-links/{id}/reconfirm` · `/admin/identity-verifications(…)`                                                | GET situação da identidade e do acesso clínico, POST pedido (`201`, só a própria conta) · POST reconfirmação de vínculo legado (`201`) · GET fila, POST aprovação (`201`), POST recusa/revogação — só master pela sessão real **e** designado (banco), nunca pelo bypass dev; demais → `403` — NOB-158/159/160                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/admin/identity-verifiers/{userId}/approvals` · `/admin/identity-verifiers/{userId}/approvals/revoke`                                                         | GET aprovações registradas pelo operador `{userId}` (`designationRevoked`, itens com estado `active\|revoked\|invalidated\|expired`) · POST `{reason}` revoga em lote as ainda ativas (`201`, `{revoked: [ids]}`; motivo e autor na trilha `identity_reviews`); só se a designação do operador revisado já foi revogada (senão `422`); só master pela sessão real **e** designado; demais → `403`; idempotente — NOB-162                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/companies/{id}/exam-plans` · `/exam-plans/{id}` · `/exam-plans/{id}/items(/{itemId})` · `/exam-plans/{id}/approval`                                          | GET versões, POST rascunho (`201`) · GET detalhe · POST acrescentar (`201`), PUT decidir · POST aprovar — decisões e aprovação só da coordenadora vinculada (RLS); sem DELETE — NOB-150                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/exam-plans/{id}/critical-activities` · `/exam-plans/{id}/critical-activities/{activityId}`                                                                   | GET atividades críticas da versão · POST (`201`, `{ exposureGroup*, jobRole?, activityCode* }`; repetida → `409`) · DELETE (`204`) · POST `/copy-previous` (`201`, `{ companyId, copied[] }`: copia as da versão aprovada em vigor) · POST `/withdrawals` (`201`, `{ exposureGroup*, jobRole?, activityCode*, reason* }`: retira, com motivo, a da versão anterior que não segue) — só a coordenadora vinculada e só no rascunho (fora dele → `422`, RLS); aprovação com atividade da versão anterior sem destino → `422`; NR-7 7.5.3 — NOB-110                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/companies/{id}/pcmso-documents` · `/pcmso-documents/{id}`                                                                                                    | GET versões, POST gerar prévia (`201`, `{ cycleStart }`; só sem bloqueio na conferência) · GET versão arquivada — sem PUT/DELETE; só `preview` (sem assinatura não há emissão) — NOB-151                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/companies/{id}/pcmso-documents/{docId}/pdf`                                                                                                                  | GET PDF da prévia arquivada (`application/pdf`, anexo `pcmso-previa-v{n}.pdf`), gerado do conteúdo **arquivado** pelo Gotenberg (capa, sumário, seções, tabela GES × função, citação do relatório analítico, assinatura em branco, rodapé com página X de Y); faixa "PRÉVIA — sem validade como PCMSO assinado"; hash divergente → `422`; cliente → `403`; outro tenant ou prévia de outra empresa → `404`; Gotenberg fora → `503` — NOB-109                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/companies/{id}/pcmso-documents/{docId}/signing-pdf`                                                                                                          | GET versão para assinatura (`application/pdf`, anexo `pcmso-para-assinatura-v{n}.pdf`): o mesmo conteúdo arquivado da prévia (mesmo SHA-256 do conteúdo), sem a faixa "PRÉVIA — sem validade", com o aviso "VERSÃO PARA ASSINATURA — este PCMSO só tem validade depois de assinado pelo médico responsável"; só se o registro do PCMSO assinado aceitaria a prévia agora (a mais recente, plano aprovado vigente, base de riscos válida, coordenador em vigor nomeado na prévia; senão `422` com o motivo; prévia anterior ao leiaute definitivo v7 → `422`); cliente → `403`; outro tenant → `404`; nada é gravado; emissão no log de auditoria — NOB-110 (P1-01)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/companies/{id}/pcmso-schedule`                                                                                                                               | GET cronograma nominal VIVO (plano aprovado × trabalhadores ativos de hoje; ciclo de 12 meses a partir de hoje); `?month=AAAA-MM`, `?ges=` (nome), `?type=` (tipo de exame), `?sort=` (`month` padrão, `worker`, `ges`, `type`); `?cycleId=` (ciclo do cronograma anual, F5a); `?format=csv` baixa CSV (`;`, BOM UTF-8, 7 colunas + situação). Só equipe do escritório (cliente → `403`); só nomes e exames previstos — questionário do médico, P2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/companies/{id}/pcmso-text-blocks` · `/companies/{id}/pcmso-text-blocks/{key}`                                                                                | GET texto-base (blocos fixos e editáveis, texto efetivo, proveniência e `canEdit`), POST nova versão de bloco editável (`201`, `{ key*, body }` ou `{ key*, revertToDefault: true }`; só o coordenador em vigor, médico verificado; demais → `403`) · GET histórico do bloco (chave fixa ou inválida → `422`) — só inclusão — NOB-109                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/companies/{id}/health-campaigns(/suggestions)` · `/health-campaigns/{campaignId}(/execution\|/history)` · `/health-campaign-catalog`                         | GET (`?year=` cruza o ano, `?status=planned\|in_progress\|done\|cancelled`, paginação), POST (`201`) · POST sugerir do catálogo (`201`; `200` com `created: []` se nada novo; `{ year*, responsibleName*, items*: [{ code*, periodStart?, periodEnd? }] }` → `{ year, created, skipped }`, idempotente por empresa+código+ano) · GET, PUT, DELETE (`204`; só `planned`, demais → `422`) · PUT registro da realização (status `done`) · GET histórico só inclusão · GET catálogo versionado de sugestões (nenhuma obrigatória) — NOB-108                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/companies/{id}/pcmso-action-cycles` · `/pcmso-action-cycles/{cycleId}(/…)` · `/pcmso-schedule-actions/{actionId}(/events)` · `/pcmso-schedule-events/…/void` | Cronograma anual (qualquer mês inicial) e ações 5W1H: GET/POST ciclos (`201`; sobreposição `422`, mesmo mês `409`) · GET/PUT/DELETE ciclo (`204`; só rascunho, senão `422`) · GET `/dependents` · POST `/suggestions` (`201`; `200` se nada novo) · POST `/baseline` (`{ confirm: true }`) e `/close` (`201`) · GET `/view` (`?asOf=`) · GET `/pending` (`?asOf=`, `?kind=`, `?format=csv`) · GET `/history` · GET/POST `/actions` (`201`) · GET/PUT/DELETE ação · GET/POST `/events` (`201`) · POST `/void` (`201`; segunda anulação `409`) · GET `/pdf` (`?asOf=`; PDF de acompanhamento sem nomes, Gotenberg fora `503`) — NOB-110 F5a/F5b                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/companies/{id}/signed-pcmsos` · `/signed-pcmsos/{id}/download`                                                                                               | GET PCMSOs assinados + vigente + alertas · POST multipart (`201`; `file` PDF ≤ 25 MB + `{ origin*, previewDocumentId*, signatureMethod*, verificationReference*, signerName*, signerRegistration*, signerUf*, signedOn*, replacesId?, changeKind?, replaceReason? }`) · GET URL assinada curta — sem PUT/DELETE; conferência documental, sem validação criptográfica — NOB-166                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/companies/{id}/interpretation-criteria` · `/companies/{id}/interpretation-criteria/{code}`                                                                   | GET exames do plano aprovado com o critério vigente e os que faltam, POST nova versão (`201`, `{ code*, otherDescription?, criteria*, conduct* }`; só o coordenador vinculado, demais → `403`) · GET histórico do procedimento (código inválido → `422`) — só inclusão; NR-7 7.5.4 c — NOB-153                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/companies/{id}/analytical-reports` · `/companies/{id}/analytical-reports/context` · `/analytical-reports/{id}` (+ `/view`, `/revisions`, `/pdf`)             | GET versões, POST elaborar (`201`; só o coordenador vinculado, demais → `403`; entrada inválida → `422`) · GET contexto (período sugerido, anterior, 7.6.6, efetivo, totais) · GET original arquivado (+ `archiveNotice`; v2/v3 só ao coordenador, demais → `403`; D8) · GET `/view` protegida · POST `/revisions` (`201`, só a mais recente) · GET `/pdf` (hash divergente `422`, Gotenberg fora `503`) — conteúdo v7 (v5 + anexo do cronograma anual; inscrição CNPJ/CAEPF e termos de transferência do período), sem UPDATE/DELETE; NR-7 7.6.2–7.6.6 — NOB-154, NOB-110                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/companies/{id}/analytical-report-events` · `/analytical-reports/{id}/events` · `/analytical-report-events/{id}/void`                                         | GET eventos + versão vigente + situação · POST `{ kind: finalized \| presented \| discussed, ... }` (`201`; finalizar só o médico responsável autor; apresentar só versão finalizada; discutir só depois de apresentar; versão vigente) · POST correção (`{ reason* }`, `201`) — NR-7 7.6.5 — NOB-168                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/health-exams` · `/health-exams/{id}`                                                                                                                         | GET (`?search=` funcionário ou tipo de exame, `?examType=`, `?employeeId=`, `?companyId=` = empresa **atual** do funcionário; ID malformado ou tipo inválido → `422 VALIDATION`), POST (`201`) · GET, PUT, DELETE (sempre `409 IN_USE` desde a NOB-110 F2a: exame é prontuário, use a anulação) — exames ocupacionais/ASO; `?includeAnnulled=true` lista também os anulados (padrão: só ativos); validade **derivada** na leitura; `validUntil < performedAt` e troca de `employeeId` no PUT → `422 VALIDATION`; funcionário/médico cross-tenant → `422 FK_NOT_FOUND`; `clinicalExamModality*` (`in_person`\|`remote`, NOB-110); sem `/dependents`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/health-exams/{id}/annulment` · `/health-exams/{id}/reinstatement` · `/health-exams/{id}/lifecycle-events`                                                    | POST anulação auditada (`201`, `{ reason* }` 10–2000; ASO assinado, entrega, liberação externa, S-2220 além de rascunho, retorno de afastamento vinculado ou origem de aproveitamento vigente → `409 IN_USE`; já anulado → `409`) · POST reativação (`201`, `{ reason* }`, só owner, demais → `403`; não anulado → `422`) · GET histórico (`{ action, reason, actorUserId, occurredAt }`) — sem DELETE; cliente → `403`; outro tenant → `404` — NOB-110 F2a                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/health-exams/{id}/procedures` · `/health-exams/{id}/procedures/{procedureId}`                                                                                | GET, POST (`201`, `{ code*, otherDescription?, performedAt*, resultStatus? }`; Tabela 27; data não futura; duplicado → `409`) · PUT situação e/ou interpretação do resultado (`{ resultStatus?, resultInterpretation? }`; `available`\|`pending` e `normal`\|`altered`\|`null`; interpretação só com resultado disponível, pendente a limpa; interpretação só do examinador do exame ou do coordenador em vigor, médico verificado — demais → `403`, também no gatilho; NOB-110/NOB-163) · DELETE (`204`) — exames complementares realizados (NR-7 7.5.19.1 d), sem resultado clínico — NOB-152 · leitura (GET e respostas do POST/PUT): `resultInterpretation` só para o examinador do exame e o coordenador em vigor (médico verificado); os demais recebem `null` com `interpretationRestricted: true` (NOB-110, sigilo)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/health-exams/{id}/aso-readiness` · `/health-exams/{id}/aso-documents` · `/aso-documents/{id}`                                                                | GET conferência 7.5.19.1 a–g · GET prévias, POST gerar (`201`, sem corpo; só sem bloqueio) · GET prévia arquivada — sem PUT/DELETE; só `preview` (sem assinatura do examinador não há ASO emitido) — NOB-152                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/health-exams/{id}/aso-documents/{docId}/pdf`                                                                                                                 | GET PDF da prévia arquivada (`application/pdf`, anexo `aso-previa-v{n}.pdf`), gerado do conteúdo **arquivado** pelo Gotenberg; marca "PRÉVIA — sem validade como ASO assinado"; hash divergente → `422`; cliente → `403`; outro tenant/exame → `404`; Gotenberg fora → `503` — NOB-110                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/health-exams/{id}/aso-documents/{docId}/signing-pdf`                                                                                                         | GET versão para assinatura do ASO (`application/pdf`, anexo `aso-para-assinatura-v{n}.pdf`): o mesmo conteúdo arquivado da prévia, sem "PRÉVIA — sem validade", com aviso de que só vale depois de assinado; só o examinador do exame com identidade verificada (demais, inclusive owner → `403`); exame anulado, pendência clínica, sem registro clínico do examinador, prévia antiga ou diferente da composição atual → `422`; outro tenant/exame → `404`; nada é gravado — NOB-110 (P1-01)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/health-exams/{id}/procedure-waivers` · `/health-exams/{id}/procedure-waivers/{waiverId}/revoke`                                                              | GET histórico de dispensas · POST dispensa de complementar previsto por exceção da NR-7 (`201`, `{ code*, otherDescription?, reasonCategory*: normative_exception, normativeRef* (lista fechada), justification* ≥ 15 }`; referência que não vale para o exame/procedimento ou resultado pendente → `422`) · POST revogação (`201`, `{ justification* }`) — dispensa só o coordenador do PCMSO em vigor, pela conta vinculada (examinador e demais → `403`, também na RLS); revoga examinador ou coordenador; só inclusão — NOB-110                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/health-exams/{id}/procedure-reuses` · `/health-exams/{id}/procedure-reuses/{reuseId}/revoke`                                                                 | GET histórico de aproveitamentos · POST aceite do aproveitamento de complementar anterior no admissional (`201`, `{ sourceProcedureId*, justification* ≥ 15 }`; mesmo trabalhador e empresa (MED-07), mesmo procedimento, resultado disponível, nos 90 dias anteriores (NR-7 7.5.17); fora disso → `422`) · POST revogação (`201`, `{ justification* }`) — só o coordenador do PCMSO em vigor (demais → `403`, também na RLS); nunca automático; só inclusão — NOB-110                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/health-exams/{id}/company-origin` · `/health-exams/{id}/examiner-conclusions`                                                                                | POST confirma origem de exame antigo (`{ justification* }`, owner, `200`) · GET confirmações, POST apto/inapto para “apto com restrição” (`{ conclusion* }`, só o examinador vinculado, `201`) — NOB-152; sem registro clínico do examinador no prontuário → `422` (NOB-110 F2b)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/health-exams/{id}/signed-asos` · `/signed-asos/{id}/download`                                                                                                | GET ASOs assinados (cadeia de substituição) · POST multipart (`201`; `file` PDF ≤ 25 MB + `{ origin*, previewDocumentId?, signatureMethod*, verificationReference*, signerName*, signerRegistration*, signerUf*, conclusion*, signedOn*, replacesId?, replaceReason?; fluxo B também docWorkerName*, docWorkerCpf*, docCompanyCnpj*, docExamType*, docExamDate*, docAptitude_<atividade>? }`) · GET URL assinada curta (`{ url, expiresInSeconds, sha256 }`) — sem PUT/DELETE; o sistema não assina — NOB-163; fluxo A sem registro clínico do examinador → `422`; GET com `clinicalRecordStatus` — NOB-110 F2b                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/health-exams/{id}/signed-asos/external-conference`                                                                                                           | GET dados do exame para comparar (CPF mascarado) · POST conferência prévia de 6 campos, sem gravar (`200`, `{ docWorkerName*, docWorkerCpf*, docCompanyCnpj*, docExamType*, docExamDate*, signerName, signerRegistration, signerUf, conclusion* }` → `{ divergences, warnings, modalityProblem, canRegister, clinicalReleaseRequired, clinicalSelfReviewed, exam }`) — NOB-163 P4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/health-exams/{id}/signed-asos/{signedId}/external-releases` · `…/external-releases/{releaseId}/revoke`                                                       | GET histórico de liberações clínicas · POST liberação (`201`, `{ justification* ≥ 15 }`) · POST revogação (`201`, `{ justification* }`) — só o coordenador do PCMSO em vigor, médico, pela conta vinculada e verificada (demais → `403`, também na RLS); `kind` `coordinator_release` ou, se ele é o signatário, `examiner_attestation` (avaliação do próprio examinador); confere de novo os 6 campos (divergência → `422`); o ASO assinado não é alterado; só inclusão — NOB-163 P4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/health-exams/{id}/signed-asos/{signedId}/s2220`                                                                                                              | GET S-2220 atual do ASO assinado (`null` sem evento; como gravado, sem revalidar) · POST gera o S-2220 do ASO assinado vigente, valida no XSD oficial e grava o rascunho (`200`, `{ audiometryOrders?: [{ procedureId, order: initial\|sequential }] }` → `{ xml, schemaVersion, problems, eventId, status }`); ASO substituído, desatualizado, não efetivo ou dado obrigatório ausente → `422` com a lista em `fields`; SEM assinatura e SEM transmissão — NOB-140                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/health-exams/{id}/aso-deliveries` · `/health-exams/{id}/aso-deliveries/{deliveryId}/void` · `/aso-deliveries/{id}/evidence`                                  | GET entregas + situação do ASO vigente · POST multipart (`201`; `{ kind*, method?, channelDescription?, occurredAt*, evidenceReference?, evidenceKind? }` + `evidence?` PDF/JPEG/PNG ≤ 10 MB) · POST correção (`{ reason* }`, `201`) · GET URL assinada curta do comprovante — sem PUT/DELETE; só ASO assinado vigente; recebimento só com recibo assinado — NOB-165                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/health-exams/{id}/aso-deliveries/{deliveryId}/review`                                                                                                        | POST conferência humana do comprovante (`201`, `{ method* (documentary\|signature_witnessed), result* (confirmed\|rejected), reference* }`; revisor = usuário da sessão; uma por comprovante) — NOB-167                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/standalone-procedures` · `/standalone-procedures/{id}(/annulment\|/dependents)`                                                                              | GET complementares sem exame clínico (`?employeeId=&companyId=&status=&includeAnnulled=true`; `status` = situação derivada, inválida → `422`), POST (`201`, `{ employeeId*, code*, otherDescription?, performedAt*, clinicId?, resultStatus?, resultAvailableOn? }`; `0295` → `422`; ativo repetido → `409`) · GET com situação e recibos, PUT (`{ resultStatus*, resultAvailableOn?, clinicId? }`; anulado ou resultado já entregue → `422`) · POST anulação (`{ reason* }`, `201`) · GET dependentes — sem DELETE; não gera ASO nem aptidão; nunca guarda o resultado; cliente → `403` — NOB-110 F2d                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/standalone-procedures/{id}/result-receipts(/{receiptId}/void)` · `/result-receipts/{id}/pdf` · `/result-receipts/{id}/evidence`                              | GET recibos + situação · POST multipart (`201`; `{ kind*, occurredAt*, method?, channelDescription?, deliveredByKind?, deliveredByName?, evidenceKind? }` + `evidence?` PDF/JPEG/PNG ≤ 10 MB: o recibo assinado, nunca o laudo) · POST correção (`{ reason* }`, `201`) · GET PDF do recibo arquivado (só entrega; o trabalhador assina à mão) · GET URL assinada curta do comprovante — sem PUT/DELETE; entrega com resultado pendente → `422`; NR-7 7.5.19.3 — NOB-110 F2d                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/health-exams/{id}/clinical-notes` · `/health-exams/{id}/work-restrictions` · `/health-exams/{id}/clinical-access-events`                                     | GET prontuário (leitura auditada), POST observação (`201`, `{ content* }`) — só a conta vinculada ao examinador ou ao coordenador, demais → `403` · GET restrições (RH lê), POST (`201`, `{ kind: restriction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | withdrawal, restriction? }`, sem CID → senão `422`; só o médico vinculado) · GET trilha de acesso (owner) — NOB-155                                                                                                                         |
| `/health-exams/{id}/clinical-record-status`                                                                                                                    | GET situação do registro clínico do atendimento pelo examinador atual (`{ examinerRecord: present\|missing, firstRecordedAt, examinerAssigned }`), sem conteúdo, autor nem quantidade; equipe do escritório lê; fora da trilha de acesso; cliente → `403`; outro tenant → `404` — NOB-110 F2b                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/health-exams/{id}/chronic-conditions` · `/health-exams/{id}/chronic-conditions/{conditionId}(/periodicity-confirmation)`                                     | GET condições crônicas do trabalhador na empresa do exame (leitura auditada), POST (`201`, `{ description*, icd10Code?, diagnosedOn?, status?, notes?, followUpPeriodicityMonths? }`) · GET com histórico, PUT · POST confirmação da periodicidade (`{ followUpPeriodicityMonths* }` igual ao registrado, senão `422`) — só o coordenador do PCMSO em vigor ou o examinador com exame **não anulado** do trabalhador na empresa nos últimos 30 dias (GET devolve `accessUntil`; fora da janela → `403` com o prazo encerrado), demais → `403`; outro tenant → `404`; sem periodicidade automática; sem DELETE — NOB-143, NOB-110 F2c                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/companies/{id}/fatigue-program(/versions(/{versionId}(/publish))\|/checkins(/{checkinId})\|/aggregates)`                                                     | GET programa (`{ program, canConfigure, ges }`), PUT (só coordenador em vigor) · GET versões, POST rascunho (`201`; um por programa) · GET, PUT perguntas do rascunho, DELETE rascunho (`204`; publicada → `422`) · POST publicar · GET check-ins (`?employeeId=`), POST (`201`; `worker_portal` → `422`, portal indisponível, NOB-122/123) · GET check-in — só equipe de saúde, demais → `403`; sem PUT/DELETE · GET agregados (`?month=AAAA-MM`; escritório; só mês fechado; grupo mínimo e supressão) — NOB-142                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/health-exams/{id}/specific-aptitudes`                                                                                                                        | GET aptidões específicas do exame (do examinador atual) + `requiredActivities` do plano aprovado · PUT conjunto completo (`{ aptitudes: [{ activityCode* (height_work, confined_space, ionizing_radiation), result* (fit, unfit), notes? }] }`, o que não vier é retirado) — só o médico examinador do exame, demais → `403` (RLS + gatilho `42501`); NR-7 7.5.19.2 — NOB-110                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/employees/{id}/absences` · `/absences/{id}(/return                                                                                                           | /cancel)`·`/absences/{id}/clinical-notes`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | GET afastamentos com avaliação (retorno NR-7 7.5.9, sinalização 7.5.19.5 c), POST (`201`) · GET/PUT previsão do fim · POST retorno confirmado e cancelamento · GET/POST área clínica (atestado e CID), só o coordenador vinculado — NOB-139 |
| `/employees/{id}/absences?returnExam=` · `/absences/{id}/return-exam` · `/absences/{id}/return-correction`                                                     | GET com `returnExamLink` (`return_exam_required`, `linked`, `missing`, `not_required`) e filtro `returnExam=pending` (exigido ou faltando) ou a situação exata · PUT vínculo do exame de retorno (`{ healthExamId: uuid \| null }`; mesmo funcionário, tipo `return_to_work`, feito no retorno ou até 15 dias antes; senão `422`) · POST `/absences/{id}/return-correction` (`{ returnedOn*, reason* }`, só sem vínculo) — NOB-139                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/employees/{id}/assignment-changes` · `/employees/{id}/assignment-change-preview` · `/assignment-changes/{id}/assessments`                                    | GET histórico de lotação com a situação do exame de mudança de riscos (NR-7 7.5.10) · POST simulação `{ gesId, jobRoleId }` (`200`, nada gravado) · POST avaliação do coordenador em vigor `{ kind: medical_waiver \| medical_required, justification* }` (`201`) — NOB-110 F6a                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/companies/{id}/pgr-communications` · `/pgr-communications/{id}` · `/pgr-communications/{id}/events`                                                          | GET lista (Medicina OU PGR da empresa) · POST comunicação do coordenador do PCMSO em vigor `{ basis*, scopeKind*: ges\|job_role\|work_unit, scopeId*, subject*, description*, destination*: internal_pgr\|external_pgr }` (`201`; CPF → `422`; outra conta → `403`) · GET uma · POST evento `{ kind*, note?, actionPlanId?, deliveredOn? }` (`201`). Sem PUT/DELETE — NOB-110 F6b (NR-7 7.5.5, 7.5.19.4, 7.5.19.5 d)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/employees/{id}/cat-notices` · `/companies/{id}/cat-notices` · `/cat-notices/{id}` · `/cat-notices/{id}/events`                                               | GET lista do trabalhador ou da empresa (Medicina na empresa) · POST indicação do examinador do exame ou do coordenador do PCMSO em vigor `{ healthExamId?, absenceId?, nature*: occupational_disease\|work_accident, eventOn*, leaveRecommended*, socialSecurityReferralRecommended*, note? }` (`201`; CID/CPF/data futura → `422`; outra conta → `403`) · GET uma · POST desfecho `{ kind*: cat_registered\|not_issued\|cancelled, accidentId?, note? }` (`201`; um por indicação). Não emite a CAT nem transmite nada. Sem PUT/DELETE — NOB-110 F6b (NR-7 7.5.19.5 a–c, 7.5.19.6)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/companies/{id}/custody-transfers` · `/custody-transfers/{id}` · `/custody-transfers/{id}/events` (+ `/pdf`)                                                  | GET termos da empresa (contagens e situação) · POST termo manual de designação encerrada antes da F6b `{ fromAssignmentId*, physicalArchiveNote?, custodianNote? }` (`201`, só owner; já tem termo → `409`) · GET um (lista nominal só para owner e médicos anterior e sucessor) · POST evento `{ kind*: accepted\|accepted_with_reservations\|not_received\|custody_by_organization\|cancelled, note? }` (`201`). A troca do coordenador abre o termo. GET `/pdf` do termo (partes, data, contagens, situação; sem lista nominal, nota ou dado clínico; Gotenberg fora `503`). Sem PUT/DELETE — NOB-110 F6b (NR-7 7.6.1.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/pgr/{id}/ges/{gesId}/psychosocial-evaluation`                                                                                                                | GET registro da avaliação psicossocial do GES no PGR (ou ausente) · PUT cria ou substitui o registro "não identificado" `{ justification*, listeningMethod*: campaign\|interview\|meeting\|questionnaire\|other, listeningDescription?, campaignId?, confirmedBy*, confirmedOn* }` (`200` tanto na criação quanto na substituição; `422` na validação e quando o GES já tem risco psicossocial no inventário) · DELETE remove o registro (`204`). GES fora do PGR → `404`; PGR travado → `409 ALREADY_SIGNED`. Sem `/dependents`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/companies/{id}/pgr-exemption` · `/companies/{id}/pgr-exemption/revocations` · `/companies/{id}/pgr-exemption/history`                                        | GET situação da dispensa do PGR (NR-01 1.8.4) com as condições vivas e o histórico · POST declaração `{ companySize*: me\|epp, sizeEvidence*, digitalDeclarationOn*, digitalDeclarationReference? }` (`201`, só owner; condição não atendida → `422` com a lista) · POST revogação `{ reason* }` (`201`, só owner) · GET histórico (só inclusão)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/companies/{id}/pcmso-exemption` · `/companies/{id}/pcmso-exemption/revocations` · `/companies/{id}/pcmso-exemption/history`                                  | GET situação da dispensa do PCMSO (NR-01 1.8.6) com as 4 condições vivas e o histórico · POST declaração `{ companySize*: mei\|me\|epp, sizeEvidence*, digitalDeclarationOn*, digitalDeclarationReference? }` (`201`, só owner; condição não confirmada → `422` com a lista) · POST revogação `{ reason* }` (`201`, só owner) · GET histórico. Só inclusão, sem PUT/DELETE; empresa com Medicina ou PGR — NOB-110 F6c1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/companies/{id}/immunization-requirements` · `/immunization-requirements/{id}`                                                                                | GET/POST requisitos por GES, só pelo coordenador do PCMSO em vigor `{ gesId*, vaccineName*, requiredDoses*, boosterMonths?, basisReference*, linkedRiskDescription? }` (`201`; outro → `403`; repetido → `409`) · GET/PUT um (`status: retired` retira). Sem DELETE — NOB-110 F6c2 (NR-7 7.3.2 l)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/employees/{id}/immunization-records` · `/immunization-records/{id}/voids` · `/companies/{id}/immunization-pendencies`                                        | GET situação derivada e registros · POST `{ kind: dose\|not_administered, … }` (`201`; só inclusão; `client` → `403`) · POST anulação `{ reason* }` (`201`) · GET pendências por GES, sem nomes — NOB-110 F6c2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/medicine/annex-i` · `/medicine/annex-i/{id}`                                                                                                                 | GET (`?quadro=1\|2`, `?q=`; Anexo I da NR-7, Quadros 1 e 2, só leitura; `source` com URL e SHA-256 do PDF; linha `unverified` ou com problema estrutural → `selectable: false`; valores só como texto; 62 linhas transcritas, nenhuma disponível) · GET uma — NOB-110 F6c2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `PUT /employees/{id}` (`assignmentEffectiveOn`) · `PUT /absences/{id}/return-exam` (`late`) · `POST /health-exams/{id}/work-restrictions` (`gradual_return`)   | data da troca de lotação (não futura; vazia = hoje) · vínculo `linked_late` com motivo · retorno gradativo comunicado pelo médico; `GET /health-exams/{id}` traz `admissionalTiming` — NOB-110 F6a                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/companies/{id}/risk-absence-declarations`                                                                                                                    | GET declarações e permissão (equipe do escritório; cliente só com autorização ativa) · POST declarar (`201`, `{ sourceId*, gesId*, jobRoleId?, justification* }`; só o profissional com autorização ativa de validação de riscos, demais → `403`; fonte substituída ou grupo/função com risco pendente/validado ou `jobRoleId` fora das funções vinculadas ao GES → `422`; `jobRole` texto não é mais aceito → `422`) — NOB-156/NOB-112                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/medicine/overview` · `/medicine/employees`                                                                                                                   | GET (read-model do painel da Medicina: empresas com Medicina habilitada + contagem pela validade **informada** do último exame de cada funcionário) · GET (`?companyId=` **obrigatório**, `?search=`, `?page=`/`?pageSize=` ≤ 100; funcionários da empresa + último exame; `422` sem/má `companyId`, `404` empresa de outro tenant, `403` empresa sem Medicina); só GET, sem `/dependents` — não são entidades                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/companies/{id}/pcmso-coordinators` · `/pcmso-coordinators/{id}`                                                                                              | GET (histórico, mais recente primeiro), POST (`201`, designa; a designação aberta é encerrada na véspera) · GET, PUT (só encerra: `{ endsOn, endReason }`) — **sem DELETE** (histórico preservado, `405`); escrita só `owner`; empresa com Medicina habilitada                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/risk-methodology`                                                                                                                                            | GET, PUT (singleton por org — sem `list`/`{id}`/`dependents`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/epi-catalog` · `/epi-catalog/{id}` · `/epi-catalog/{id}/dependents`                                                                                          | GET (`?search=` nome/CA/**fabricante**/categoria, `?type=epi\|machine\|supply`, `?categoryId=`), POST · GET, PUT, DELETE (em uso → `409 IN_USE`) · GET (`{stock, risk, deliveryItems}`). Body aceita `companyId?` (Empresa do EPI, #201/R1 — nullable, cross-tenant → `422 FK_NOT_FOUND`) e `usefulLifeMonths?` (inteiro > 0). Migration `0038_epi_company_useful_life`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/epi-deliveries` · `/epi-deliveries/{id}` · `/epi-deliveries/{id}/sign` · `/epi-deliveries/{id}/return`                                                       | GET, POST (baixa transacional) · GET, DELETE (só `pending`; **sem PUT** — entrega imutável) · POST (assinatura manual) · POST (devolução de item)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/training-catalog` · `/training-catalog/{id}` · `/training-catalog/{id}/dependents`                                                                           | GET (`?search=` nome/norma, `?norm=`), POST · GET, PUT, DELETE (em uso → `409 IN_USE`) · GET (`{records, requiredLinks}`) — redesign: `number` (`TR-0201`) + `is_active` (Vigente/Inativo); Validade derivada da periodicidade; migration `0044`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/training-records` · `/training-records/{id}`                                                                                                                 | GET (`?employeeId=`), POST (`valid_until` calculado no servidor; **sem PUT** — realização imutável) · GET, DELETE                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/job-role-required-trainings` · `/job-role-required-trainings/{id}`                                                                                           | GET (`?jobRoleId=`), POST (add **idempotente** por UNIQUE) · DELETE (sem GET/PUT de item — vínculo magro)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/profile`                                                                                                                                                     | GET, PUT (perfil do **usuário logado** — self; edita só campos app-managed `phone`/`cpf`/`jobTitle`; nome/e-mail/foto são do Clerk)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/team` · `/team/{userId}` · `/team/invitations`                                                                                                               | GET (roster do tenant; `?search=`) · PUT, DELETE (papel / remoção — **owner**; via Clerk; barra o último owner) · POST (convite — **PRO**, `201`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/team/{userId}/access-scopes` · `/team/{userId}/access-scopes/{scopeId}`                                                                                      | GET (owner ou o próprio membro), POST (owner; 201) · DELETE (owner; 204)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/pending-items`                                                                                                                                               | GET (read-model das pendências: PGRs vencidos, controles em atraso, EPIs abaixo do mínimo — top 5 cada, com link à origem). F8 · P9, só acréscimo: `providers[]` (um item por provedor visível; `count: null` em erro, nunca 0); `client` → `403`. Detalhe: seção "Pendências e Notificações (F8 · P9)"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/notifications` · `/notifications/badge`                                                                                                                      | GET — mesma fonte das Pendências (F8 · P9). `/notifications`: chaves de antes mantidas + `status`/`audience`/`count`/`providerKey`; **`epis_pending_return` removida**. `/badge`: `{ keys, failed }` do sino. Detalhe: seção "Pendências e Notificações (F8 · P9)"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/dashboard/summary`                                                                                                                                           | GET (agregações read-model do tenant: KPIs, riscos por agente, planos por nível, pendências/vencimentos; **sem tabelas novas**)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/schedule-events` · `/schedule-events/{id}`                                                                                                                   | GET (`?eventType=&from=&to=`), POST · GET, PUT, DELETE (agenda: CRUD de compromissos de SST; `201`/`204`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/vehicles` · `/vehicles/{id}`                                                                                                                                 | GET (`?search=` placa/modelo/marca, `?companyId=`), POST · GET, PUT, DELETE (frota; placa BR/Mercosul; `UNIQUE(org,placa)`→`DUPLICATE`; empresa/unidade/plano cross-tenant→`FK_NOT_FOUND`; `201`/`204`; migration `0041`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/vehicles/photo` · `/vehicles/{id}/photo`                                                                                                                     | POST multipart (`file`, PNG/JPG até 5 MB) → `{path,url}`, `201`; GET → `{url}` (URL assinada por 1h; veículo de outro tenant → `404`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/inspection-plans` · `/inspection-plans/{id}`                                                                                                                 | GET (`?search=` título, `?type=vehicular\|equipment`, `?status=active\|draft\|inactive`, `?category=`), POST · GET (inclui `items[]`), PUT, DELETE (`204`) — código sequencial `PI-NNNN` server-side; migration `0042`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/vehicular-inspections` · `/vehicular-inspections/{id}` · `/vehicular-inspections/{id}/checklist`                                                             | GET (`?status=`/`?search=`), POST (cabeçalho → `in_progress`, `201`) · GET (inclui itens+respostas), PUT (cabeçalho), DELETE (`204`) · PUT (respostas → `completed`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/equipment-inspections` · `/equipment-inspections/{id}` · `/equipment-inspections/{id}/checklist`                                                             | GET (`?status=`), POST (cabeçalho equipamento → `in_progress`, `201`) · GET, PUT, DELETE (`204`) · PUT (respostas → `completed`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/safety-inspections` · `/safety-inspections/{id}` · `/safety-inspections/{id}/occurrences`                                                                    | GET (`?status=`/`?category=`/`?companyId=`/`?search=`), POST (cabeçalho → `in_progress`, `201`) · GET (inclui `occurrences[]`), PUT, DELETE (`204`) · PUT (ocorrências → `completed`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/work-permits` · `/work-permits/{id}`                                                                                                                         | GET (`?search=`/`?status=`/`?type=`), POST (`201`) · GET, PUT, DELETE (`204`) — nº único por org (`DUPLICATE`), empresa opcional                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/work-permits/precautions-fill`                                                                                                                               | POST (a IA pgr-e preenche as precauções da PT a partir do tipo, da área e da descrição — não persiste)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/psychosocial-campaigns` · `/{id}` · `/{id}/status` · `/{id}/questions(/{qid}(/reorder))` · `/{id}/stats` · `/{id}/risks(/{rid}/register)` · `/{id}/conclude` | GET (`?status=`/`?workUnitId=`), POST · GET (inclui `questions[]`), PUT, DELETE · PUT (transição) · POST perguntas + PUT/DELETE + POST reorder · GET agregações · GET/POST derivar + POST registrar no PGR · POST encerrar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/psychosocial-risk-factors` · `/{id}`                                                                                                                         | GET (`?search=` fator, `?level=` `low`\|`medium`\|`high`), POST (`201`) · GET, PUT, DELETE (`204`) — catálogo de fatores por GES (NR-01); código sequencial `number` (`PS-07`, `UNIQUE(org,number)`, backfill); GES cross-tenant → `422 FK_NOT_FOUND`; GES exibido via JOIN; migration `0045`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/esocial-events` · `/{id}` · `/esocial-batches` · `/esocial-batches/{id}/return`                                                                              | GET (`?status=`/`?eventType=`/`?dateFrom=`/`?dateTo=`), POST (gera+persiste, `201`) · GET · GET (lotes), POST (lote de pending, `201`) · POST (retorno). Sem transmissão real: lote e retorno → `409 ESOCIAL_NOT_CONTRACTED`, nada muda; só a simulação local (`ESOCIAL_TRANSMISSION=simulation`, ambiente local/teste) grava, rotulada                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/esocial-config`                                                                                                                                              | GET (config do tenant; `null` se nunca salva) · PUT (upsert — **singleton por tenant**, sem coleção/`[id]`). Campos: `environment` (`production`\|`homologation`), `employerCnpj`, `taxClassification`, `certificateName`/`certificateExpiresAt` (informativos), `enabledEvents[]`, `autoSend`, `checkFrequencyHours`. Migration `0047`. **Persistência de preferência — não dispara transmissão.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/esocial-dashboard`                                                                                                                                           | GET — painel agregado do eSocial (#218), **somente leitura**: KPIs (`transmitted`/`pending`/`failed`/`total`), `conformityPercent` (sempre `null` hoje: sem transmissão contratada não há veredito do governo, e um percentual sobre registros do fluxo antigo ou da simulação seria fictício; a UI mostra "—" com a explicação — revisão F12R), `byType[]` (catálogo completo com contagem) e `recent[]` (6 últimos). **Zero migration** — tudo derivado de `esocial_events`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/onboarding`                                                                                                                                                  | GET (progresso da Trilha DERIVADO dos dados do tenant; sem tabela; read-only). F8 · P2, só acréscimo: por passo `status` (done/todo/blocked/waiting/not_applicable/restricted/error), `actor`, `waitingFor`, `blockedBy`, `cta` (só em `todo`) e `reason`; e `next`. `completed`/`total`/`percent` dependem do papel e da área de quem pede: passo `restricted` não aparece e sai do `total`. Passos novos `service_enabled` (só o owner conclui; colaborador vê `waiting`) e `workUnits`; risco e PGR exigem o serviço PGR. F8 · P3: na ordem de `steps`, `ges` vem antes de `employees` (só a ordem; formato igual)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/onboarding` (`tracks`) · `/onboarding/companies` · `/onboarding/companies/{id}`                                                                              | GET — F8 · P4, read-only, só acréscimo em `/onboarding`: `tracks` = recorte Escritório (`company`→`service_enabled`→`first_document`: PGR publicado ou PCMSO assinado vigente; `team` opcional, Pro). · GET (`?page`/`?pageSize`/`?search`) empresas visíveis (RLS + escopo) com `tracks[]` por serviço (`pgr`\|`medicine`; `state`, `summary`, `next`), fatos com `GROUP BY company_id` · GET trilha da empresa: PGR P1–P16 (`pgr.enable`…`pgr.published`; `pgr.approval` se exigida; fim = publicado) e Medicina (F8 · M1: `med.enable`, `med.doctors`, `med.coordinator`, `med.coordinator_account`, `med.coordinator_identity`, `med.risk_source`, `med.risk_authorizer` (owner indica o autorizador em `/risk-authorizations/{id}`; indicado, aguarda a autorização profissional), `med.risks_validated`, `med.pcmso_texts`, `med.exam_plan_draft`, `med.exam_plan_approved`, `med.criteria`, `med.pcmso_preview`, `med.pcmso_signed`, `med.first_exam`, `med.first_aso`, `med.delivery`, `med.action_schedule`, `med.analytical_report`; dispensa do PCMSO em vigor → etapas do PCMSO `not_applicable`; relatório só depois de 12 meses do 1º PCMSO assinado; só existência e contagem; a lista mostra só o estado da Medicina). Outro tenant/fora do escopo → `404`; erro de grupo → `error` só nas etapas dele |
| `/onboarding/companies/{id}` (`documents`)                                                                                                                     | GET — F8 · P5 (hub `/companies/{id}`), só acréscimo: `documents` `{pgr, pcmso}`, cada um `{state, actor, detail}` ou `null` (serviço não ativo para quem pede); `state` §7.2 (`none`/`draft`/`preview`/`checking`/`awaiting_approval`/`awaiting_signature`/`signed`/`available`/`error`); na aprovação, `actor`/`detail` = os da etapa `pgr.approval`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/service-orders` · `/service-orders/{id}` · `/service-orders/{id}/status` · `/service-orders/{id}/signature`                                                  | GET, POST (número **server-side**; itens na mesma tx; `201`) · GET (inclui itens), PUT (itens imutáveis se assinada), DELETE (`204`; só não-assinada + open/in_progress) · PUT (transição; terminal não volta) · GET (estado derivado, **sem** token/URL), POST (cria solicitação; `201` com `publicUrl`+`qrCodeDataUrl`; cota compartilhada)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/incidents` (tabela `accidents`) · `/incidents/{id}` · `/incidents/{id}/status`                                                                               | GET, POST · GET, PUT, DELETE (`204`) · PUT (state machine `registered→awaiting_planning→awaiting_completion→completed`/`cancelled`; conclusão exige justificativa **e** sem plano ativo → `422`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/action-plans` · `/action-plans/{id}` · `/action-plans/{id}/status`                                                                                           | GET (`?type=corrective\|preventive`, `?status`, `?origin_type`, `?overdue`…; Empresa derivada; KPIs), POST (origem `risk\|incident\|control_measure\|medical_communication` → `422 FK_NOT_FOUND` se inválida/cross-tenant; `201`) · GET, PUT, DELETE (`204`; física só `planned`, senão `409 IN_USE` → cancelar) · PUT (`planned→in_progress→completed`/`cancelled`; terminal não volta) · migration `0042`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/risk-audits` · `/risk-audits/{id}` · `/risk-audits/{id}/status` · `/risk-audits/{id}/suggest-action-plan`                                                    | GET, POST (uma ativa por origem → `409 IN_USE`; `201`) · GET (inclui planos da origem) · PUT (transição explícita `awaiting_analysis→planning_actions→completed`; conclusão exige justificativa; inválida → `422`) · POST (sugestão 5W2H por IA; `200`; `402 QUOTA_EXCEEDED` / `502 AI_UNAVAILABLE`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/form-controls` · `/form-controls/{id}`                                                                                                                       | GET (`?search=`/`?formType=`/`?companyId=`/`?status=`/`?type=`), POST (`201`) · GET, PUT, DELETE (`204`) — código FRM único por org (`DUPLICATE`), empresa/GES opcionais; redesign: `type` (ficha\|checklist\|documento) + `status` (draft\|published\|archived), migration `0048`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/documents` · `/documents/{id}` · `/documents/{id}/versions` · `/documents/{id}/move` · `/documents/{id}/download`                                            | GET (`?folderId=`/`?search=`/`?docType=`/`?validity=`/`?relatedEntityType=`+`?relatedEntityId=`; versão corrente + KPIs + árvore de pastas + breadcrumb), POST (multipart; `201`) · GET, PUT (só a versão vigente; versão antiga → `409 DOCUMENT_VERSION_READ_ONLY`), DELETE (`204`; remove TODAS as versões do grupo) · GET (histórico: mais nova primeiro, `isCurrent` em exatamente uma) + POST (nova versão = vigente+1, herda metadados da vigente, multipart; corrida → `409 DUPLICATE`; `201`) · POST (mover entre pastas; pasta cross-tenant → `422 FK_NOT_FOUND`) · GET (URL assinada de download, TTL 60s; `{url, expiresInSeconds}`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/folders` · `/folders/{id}`                                                                                                                                   | GET (`?parentId=`; filhas diretas + breadcrumb), POST (`201`) · PUT (renomear; irmã duplicada → `409 DUPLICATE`; pai inválido → `422 FK_NOT_FOUND`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

- **Filtros (query)**: list de cada recurso aceita `search`, `page`, `pageSize` + os filtros do
  recurso (`companyId`, `workUnitId`, `status`, `type`). Body de create/update = o mesmo `*Input`
  das actions. **`/categories`** filtra por `search` + `type` (`epi`|`machine`); **PUT exige corpo
  completo `CategoryInput`** (espelho de companies, sem `.partial()`); **não há `/dependents`**.
- **PGR emitido ou vigente** (regra única `isPgrIssued`, no servidor): PGR assinado, publicado, com parecer
  vigente aprovado ou com emissão final não cancelada. Gerar PDF/DOCX pelo lote é prévia e não conta;
  `issued_at` também não conta. Enquanto o GES está em algum PGR emitido ou vigente: `DELETE /ges/{id}` →
  `409 ALREADY_SIGNED`, `DELETE /risks/{id}` e `DELETE /pgr/{id}/risks/{riskId}` → `409 ALREADY_SIGNED`, e
  `DELETE /pgr/{id}` do próprio PGR emitido ou vigente → `409 ALREADY_SIGNED`. Para mudar os rascunhos
  use `POST /ges/{id}/versions`: a nova versão entra no lugar do GES só nos PGRs em rascunho.
- **Exclusão que guarda o inventário** (#238): `DELETE /ges/{id}` é exclusão lógica (`deleted_at`/`deleted_by`):
  o GES, os riscos, as funções e os fatores psicossociais somem das leituras e continuam no banco; o vínculo
  com PGR em rascunho sai, os lotados ficam sem GES e os requisitos de imunização do GES são retirados. GES com
  máquina instalada → `409 IN_USE`. `DELETE /companies/{id}` e `DELETE /work-units/{id}` com GES em PGR emitido
  ou vigente → `409 ALREADY_SIGNED`; com qualquer GES no inventário, inclusive excluído → `409 IN_USE` (a
  empresa ou unidade é inativada, não apagada). `DELETE /pgr/{id}/ges/{gesId}` em PGR emitido ou vigente
  (inclusive aprovado ou com emissão final sem assinatura) → `409 ALREADY_SIGNED`.
- **Versão de GES** (#238): `POST /ges/{id}/versions` grava no GES novo `previousVersionId`, `lineageId` e
  `versionNumber`; GES que já tem versão nova (não excluída) → `409 DUPLICATE`, também no pedido repetido ou
  simultâneo (índice único parcial). `GET /ges` devolve `isPreviousVersion` por GES; `POST /pgr/{id}/ges` com
  GES que tem versão nova → `422 VALIDATION`. Vale o **GES vigente** da linhagem: a versão mais nova em PGR
  emitido ou vigente; sem nenhuma, a mais nova. O funcionário continua lotado na versão em que estava e conta no
  GES vigente (PCMSO, cronograma, ASO, comunicação ao PGR, imunização, mudança de lotação); o seletor de
  lotação (`purpose=assignment`) oferece só o vigente e o de vínculo a PGR (`purpose=pgr`) esconde a versão
  anterior.
- **Número de expostos do GES** (ponto 7): o padrão é a soma das funções vinculadas (`computed`). `PUT
/ges/{id}/exposed-workers` grava um número informado (`informed`) com justificativa (`reason`), quem (`informedBy`,
  do contexto da sessão, nunca do corpo) e quando (`informedAt`, `now()` do servidor); `DELETE` apaga o ajuste e volta
  ao calculado. `effective` = `informed` se houver, senão `computed`. `GET /ges` (`exposedWorkers`,
  `computedExposedWorkers`, `exposedAdjusted` e `totalWorkers`, sem a versão anterior) e `GET /ges/{id}`
  (`exposedWorkers` = efetivo e o DTO completo em `exposed`) devolvem sempre o efetivo ao vivo. Ao emitir o PGR
  (mesmo predicado do ponto 6: assinatura, publicação, parecer aprovado ou emissão final não cancelada), o número de
  cada GES do PGR é gravado em `pgr_ges_exposed_snapshots` (calculado, informado, efetivo e justificativa). O DOCX do
  PGR emitido usa esse número, então mudar o quadro ou o ajuste depois não altera o documento; a linha "Ajuste
  informado nos GES" mostra só a diferença entre o informado e o calculado gravados. Uma nova solicitação de
  assinatura (o PGR deixa de estar emitido) apaga o número gravado, e a próxima emissão grava o atual. PGR emitido
  antes desta mudança, sem número gravado, usa o calculado. O PCMSO e a sugestão de riscos por IA não são documentos
  do PGR e usam o efetivo ao vivo. `copyGes` não leva o ajuste; `createGesVersion` leva.
- **`/risk-methodology`** é um **singleton por organização** (issue #76): `GET` devolve a metodologia
  ativa **ou** o padrão derivado (`configured:false`) quando nenhuma foi salva; `PUT` faz **upsert** do
  corpo completo `RiskMethodologyInput` (gradações 1–5 + faixas que particionam 1–25). Sem `list`,
  `{id}` nem `dependents`.
- **`/risks`** — `noxiousAgentCode` (código do agente, S-2240) é validado pela **Tabela 24 do eSocial**
  do grupo do risco: físico `02.*`, químico `01.*`, biológico `03.*`. Os códigos gerais `04.*`, `05.01.001` e
  `09.01.001` ("Ausência de agente nocivo…", usado pela proposta de exames da Medicina) valem em qualquer grupo. Fonte: eSocial S-1.3, Tabela 24,
  versão consolidada até a NT 08/2026 (`ESOCIAL_TABLE24_VERSION`), em
  <https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/tabelas.html>.
  No `POST` (e no lote da IA, `/ges/{id}/risk-suggestions/accept`), um código informado fora da Tabela 24
  do grupo responde `422 VALIDATION` com `fields.noxiousAgentCode` ("Código fora da Tabela 24 do eSocial
  para este grupo."). No `PUT`, o código só é validado quando **muda** em relação ao salvo ou quando o grupo do risco
  muda: registro antigo com código fora da tabela continua editável. Sem código é sempre válido, em qualquer grupo
  (ergonômico, acidente, mecânico e psicossocial não têm agente na Tabela 24, só os códigos gerais).
- **`/ges/{id}/risk-suggestions`** (sugestão de riscos por IA): `POST` monta o contexto **não-PII** do
  GES (processo, ambiente, títulos de função) e consulta o LLM via OpenRouter (chave só no servidor)
  — **nada é persistido**. Corpo **opcional**
  `{ selected: [{ agentType, hazard }], drafts: [{ agentType?, hazard?, description? }] }` (sem corpo ou
  `{}` a IA sugere riscos novos). `selected` são os riscos marcados na tela (máximo 12; repetidos por
  `agentType`+`hazard` são descartados); `drafts` são os rascunhos da revisão já em edição, usados só para não repetir
  riscos (rascunho vazio não conta no teto). Resposta `200`:
  `{ suggestions: [{ agentType, hazard?, description, sources?, ... }], missing: [{ agentType, hazard }], hasPsychosocial }`.
  Com `selected`, cada marcado volta em `suggestions` (na ordem enviada); o que a IA não devolveu vai para
  `missing`. `hasPsychosocial` indica se o GES já tem risco psicossocial salvo.
  - **Teto**: mais de 12 marcados, ou marcados + rascunhos preenchidos acima de 12 → `422 VALIDATION`;
    revisão cheia (12 rascunhos preenchidos, sem marcados) → `422 VALIDATION` com a mensagem
    "Você já tem 12 riscos nesta revisão. Salve antes de pedir mais.". Esses casos não chamam a IA.
  - **Cota**: consome 1 da cota mensal `risk_suggestion` por geração que devolve ao menos um risco
    aproveitado; geração sem resultado não consome. Cota estourada no plano free → `402 QUOTA_EXCEEDED`.
  - **Permissão**: serviço PGR desligado na empresa do GES → `403 FORBIDDEN`, checado **antes** da IA
    (sem cota consumida). GES de outra org → `422 FK_NOT_FOUND`; falha ou timeout do LLM →
    `502 AI_UNAVAILABLE` (nunca bloqueia o cadastro).
    `POST /accept` recebe os riscos selecionados/revisados e os grava como **rascunho** em `risks` numa transação só
    (até 12; se um falhar, nenhum fica), `201` com `{ created }`.
    A IA preenche também `propagation`, `possibleInjuries` e `exposureTime` (enum; sinônimo em pt-BR é
    aceito, valor irreconhecível vira vazio). Concentração, unidade de medida e código eSocial **nunca** vêm
    da IA. O `/accept` recebe os riscos já revisados e editados pelo usuário, com os mesmos campos.
- **`/ges/{id}/analysis-queue`** (fila de análise de riscos do GES): `GET` devolve `200
{ queue, quota }`. `queue` traz, do risco **mais antigo para o mais novo**, só os riscos que ainda
  precisam de IA, cada um com os campos de `GesRiskItem` mais `step` (`analysis` = sem avaliação;
  `measures` = avaliado e sem medida); riscos `incomplete`/`covered` ficam fora. `quota` é
  `[{ kind, needed, remaining, enough }]` para `risk_assessment_fill` (1 por item em `analysis`) e
  `control_measure_suggestion` (1 por item da fila); `remaining: null` = ilimitado (plano pro).
  Somente leitura, não chama a IA. GES de outra org → `404 NOT_FOUND`; papel `client` → `403 FORBIDDEN`.
- **`/ges/{id}/risk-fill`** (preenchimento de 1 risco por IA no formulário de risco): `POST` com corpo
  `{ agentType?, hazard?, description? }` (o que o usuário já digitou, usado como foco; `{}` vale) devolve
  `200 { risk: { agentType, description, hazard?, sources?, propagation?, possibleInjuries?, exposureTime? } }`
  ou `{ risk: null }` quando a IA não devolve nada útil (sem consumir cota). **Nada é persistido**: o
  usuário revisa e salva pelo `POST /risks` ou `PUT /risks/{id}`. Mesma cota (`risk_suggestion`) e mesmos
  erros do `/risk-suggestions`: GES de outra org → `422 FK_NOT_FOUND`; cota estourada → `402
QUOTA_EXCEEDED`; falha do LLM → `502 AI_UNAVAILABLE`; grupo de agente inválido no foco → `422 VALIDATION`.
- **`/risks/{id}/control-measure-suggestions`** (medidas de controle por IA): `POST` monta o contexto
  **não-PII** do risco (o risco, o ambiente do GES, títulos de função, classificação vigente e os
  medidas já cadastradas) e devolve `{ suggestions: [{ controlLevel, actionWhat, actionWhy?, actionHow,
monitoring?, justification? }], requiresResponsibleAndDeadline, suggestedDeadline }`, ordenadas pela
  hierarquia da NR-01 — **nada é persistido**. A tela mostra cada medida num card editável, e o usuário
  confirma antes de gravar. O risco aceita **várias medidas por nível**; só são descartadas as sugestões
  que repetem nível e texto de uma medida já cadastrada. A resposta traz `requiresResponsibleAndDeadline`: risco
  **moderado ou superior** exige `actionResponsible` + `actionDeadline` em cada medida
  aplicável (regra da issue #42). A IA não preenche o responsável (é compromisso de pessoa); o prazo
  vem de `suggestedDeadline` (padrão do sistema pela classificação, `null` em tolerável, trivial ou sem
  avaliação). O aceite tem de trazer os dois ou o servidor recusa com `422 VALIDATION`. Cada item do
  aceite aceita `deadlineJustification?`: obrigatório quando o prazo difere do sugerido.
  `POST /accept` grava as aceitas (já editadas) reusando `createControlMeasure`
  (que aplica a regra de status pela classificação e espelha no Plano de Ação), `201` com `{ created }`.
  O lote é conferido antes de gravar: falta de responsável/prazo em risco moderado+ →
  `422 VALIDATION`, sem gravar parte do lote. Mais de uma medida no mesmo nível, no lote ou já
  cadastrada, é aceita.
  Risco de outra org → `422 FK_NOT_FOUND`; cota → `402`; falha do LLM → `502 AI_UNAVAILABLE`.
- **`/risks/{id}/control-measure-fill`** (medida de controle preenchida pela IA pgr-e): `POST` recebe o foco
  `{ controlLevel, status?, actionWhat?, actionWhy?, actionHow?, actionTracking?, actionMeasurement?, monitoring? }`
  (campos de texto até 2000 caracteres; `status` vazio é ignorado), monta o contexto **não-PII** do risco e
  pede **uma** medida no nível informado, coerente com o status e completando o que já foi digitado. Devolve
  `{ measure: { controlLevel, actionWhat, actionWhy?, actionHow, actionTracking?, actionMeasurement?,
monitoring?, justification? } | null, suggestedDeadline: string | null }` — **nada é persistido**; o usuário
  revisa no formulário e salva pelo `POST /risks/{id}/control-measures` de sempre. O prazo sugerido vem da
  classificação do risco (padrão do sistema: intolerável = hoje, substancial 30 dias, moderado 90; tolerável,
  trivial ou risco sem avaliação → `null`) e é só sugestão; trocá-lo exige `deadlineJustification` no salvamento. A IA **nunca** define status, responsável, prazo nem custo: o nível e o
  status são os escolhidos pela pessoa.
  Na edição, o nível da própria medida já está cadastrado e **não** é descartado. `measure: null` quando a IA
  não devolve medida do nível pedido (nesse caso não registra uso). Foco inválido → `422 VALIDATION` (sem
  chamar a IA); risco de outra org → `422 FK_NOT_FOUND` (sem chamar a IA); cota mensal
  (`control_measure_suggestion`) → `402 QUOTA_EXCEEDED`; falha do LLM → `502 AI_UNAVAILABLE`.
- **`/risks/{id}/epi-fill`** (EPIs do risco preenchidos pela IA pgr-e): `POST` monta o contexto **não-PII**
  do risco (grupo, perigo, descrição, fontes, propagação, tempo de exposição) e envia junto os EPIs do
  catálogo da organização (`type = 'epi'`, nome + CA) que ainda não estão vinculados ao risco, no máximo 80. Devolve `{ links: [{ catalogId, neutralization, rationale?, name, ca }] }` — **nada é persistido**.
  `catalogId` que não estava na lista enviada é descartado. Sem EPI disponível no catálogo → `422
VALIDATION` (sem chamar a IA); risco de outra org → `422 FK_NOT_FOUND`; cota mensal (`epi_risk_fill`)
  → `402 QUOTA_EXCEEDED`; falha do LLM → `502 AI_UNAVAILABLE`. `POST /accept` recebe `{ links: [{
catalogId, neutralization }] }` já revisados e cria os vínculos pelo mesmo caminho do `POST
/risks/{id}/epis`, pulando os EPIs já vinculados: `201` com `{ created, skipped }`.
- **`/risks/{id}/assessment-fill`** (avaliação do risco preenchida pela IA pgr-e): `POST` monta o contexto
  **não-PII** do risco (grupo, perigo, descrição, fontes, propagação, tempo de exposição, possíveis danos) e
  informa só **se** há medição registrada (`risks.concentration_intensity` ou avaliação anterior com
  `measured_value`), sem mandar valor. Devolve `{ assessment: { criterion, probability, severity,
evaluationMethod, justification } | null }` — **nada é persistido**; o usuário revisa no formulário e
  salva pelo `POST /risks/{id}/assessments` de sempre. Sem medição registrada o critério volta sempre
  `qualitative`; `evaluationMethod` só vem no quantitativo de agente da NR-09. A IA **nunca** preenche
  valor medido, unidade, limite de tolerância, grau de incerteza nem conclusão da NR-09. Risco de outra
  org → `422 FK_NOT_FOUND` (sem chamar a IA); cota mensal (`risk_assessment_fill`) → `402
QUOTA_EXCEEDED`; falha do LLM → `502 AI_UNAVAILABLE`.
- **`/risks/{id}/ergonomic-evaluation-fill`** (avaliação ergonômica preenchida pela IA pgr-e): `POST` monta o
  contexto **não-PII** do risco (grupo, perigo, descrição, fontes, tempo de exposição, possíveis danos), do GES (nome,
  processo, iluminação, ventilação, outras características) e dos títulos, setores, jornadas e atividades das funções
  expostas — nunca `employees`. Devolve `{ evaluation }`, com `method`, `notes` e
  `dimensions: [{ dimension, adequacy, evidence, note }]`, ou `evaluation: null` — **nada é persistido**; o usuário
  revisa e salva pelo `POST /risks/{id}/ergonomic-evaluations` de sempre.
  `adequacy` é só `inadequate` ou `null`: a IA **nunca** declara dimensão adequada ou não aplicável, nem escore ou
  conclusão. `inadequate` só fica quando `evidence` é trecho literal do perigo, da descrição ou das fontes do risco;
  sem isso o servidor devolve `adequacy: null`. Risco de outra org → `422 FK_NOT_FOUND` (sem chamar a IA); cota
  mensal (`ergonomic_evaluation_fill`) → `402 QUOTA_EXCEEDED`; falha do LLM → `502 AI_UNAVAILABLE`.
- **`/pgr/{id}/texts-fill`** (textos do PGR adaptados pela IA pgr-e): `POST` monta o contexto **não-PII** do PGR
  (atividade principal, CNAE e grau de risco da empresa, tipo e descrição da unidade, nome e processo dos GES do PGR e
  títulos das funções) — nunca razão social, CNPJ, endereço nem `employees`. Devolve `{ texts }`, com `introduction`
  e `objectiveScope`, ou `texts: null` — **nada é persistido**. A tela troca só a introdução e o objetivo que ainda
  estão no texto padrão; o objetivo mantém as alíneas da NR-01 literais e ganha o escopo da IA no fim. O usuário
  revisa e salva pelo `POST /pgr/{id}/docx-texts` de sempre. PGR de outra org → `422 FK_NOT_FOUND` (sem chamar a
  IA); cota mensal (`pgr_texts_fill`) → `402 QUOTA_EXCEEDED`; falha do LLM → `502 AI_UNAVAILABLE`.
- **`/job-roles/{id}/training-suggestions`** (treinamentos obrigatórios por IA): `POST` envia cargo,
  GES, riscos da exposição e o **catálogo da organização**, e devolve `{ suggestions: [{ name,
referenceNorm?, periodicity, workloadHours, rationale?, trainingId, alreadyRequired }] }`. O catálogo
  entra no prompt para reconciliar nomes: `trainingId` vem preenchido quando o curso já existe
  (comparação por tokens, então "Trabalho em Altura" casa com "NR-35 — Trabalho em Altura") e `null`
  quando o aceite terá de criá-lo. A tela mostra cada treinamento num card editável (o que já é
  obrigatório aparece só como informação) e pede confirmação antes de vincular. `POST /accept`
  **cria no catálogo o que faltar** e vincula, `201` com `{ linked, createdInCatalog }`. O aceite é
  idempotente: curso de mesmo nome (sem diferenciar maiúsculas) é reaproveitado e `linked` conta só os
  vínculos novos. Função de outra org → `422 FK_NOT_FOUND`, sem criar nada no catálogo.
- **`/service-orders/{id}/instruction-suggestions`** (instruções de segurança da OS, NR-01 1.4.1):
  `POST` envia função, GES, unidade, riscos e EPIs da atividade e devolve `{ suggestions: [{
description }] }` na voz imperativa, sem repetir os itens que a OS já tem. **Não há `/accept` de
  propósito**: a coleção de itens é substituída em bloco por `PUT /service-orders/{id}`, que guarda as
  regras de OS assinada (imutável) e estado terminal — um caminho de escrita próprio duplicaria essas
  guardas. O trabalhador designado entra apenas pelo **título da função**: nome, CPF e matrícula nunca
  saem do servidor.
- **`/epi-stock/{id}/movements`** (NOB-180, regra **provisória** — aguarda o responsável de SST):
  `POST` com `kind: "entry"` registra a compra (`quantity`, `movementDate`, `invoiceNumber?`,
  `invoiceDate?`, `batch?`) e `kind: "exit"` registra ajuste ou descarte; `GET` devolve o histórico
  do item com o lote e o saldo resultante. A **entrada por compra** só é aceita quando o EPI do
  catálogo tem `ca` e `caValidUntil` informados e `caValidUntil >= hoje` (fuso `America/Sao_Paulo`,
  o dia do vencimento ainda vale). CA vencido ou não informado → `422 VALIDATION` com o motivo e
  **nada é gravado**; `movementDate` não entra na comparação. A mesma recusa vale para o
  `initialQuantity` de `POST /epi-stock`. Itens `machine`/`supply` não exigem CA. Saída, entrega
  (`/epi-deliveries`) e devolução **não** verificam o CA: o que já está no estoque segue disponível
  (SEG-31). A regra lê só o cadastro do EPI, nunca a base CAEPI. Cenários em
  `docs/planning/nob-180-epi-ca-vencido.md`.
- **`/epi-deliveries`** (fatia 012): list filtra por `employeeId` + `search` (nome do funcionário).
  Create: `{ employeeId, deliveryDate, items: [{ stockId, quantity }] }` → `201` com a baixa
  aplicada por item; qualquer item sem saldo → `422 INSUFFICIENT_STOCK` com **rollback total**.
  `DELETE` de entrega assinada → `403 FORBIDDEN` (não estorna saldo). `POST /{id}/sign` (body `{}`)
  transiciona `pending → signed_manual`; repetida → `409 ALREADY_SIGNED`. Sem `PUT`: entregas são
  imutáveis após a criação (é o que torna o `updated_at` da assinatura um timestamp legal).
  `POST /{id}/return` (body `{ itemId }`) devolve UM item: seta `returned_at` (one-shot; repetida →
  `409 ALREADY_RETURNED`) e repõe o saldo via movimento `employee_return`; independe do status de
  assinatura.
- **`/employees/{id}/epi-record`** (fatia 012): ficha de EPI do funcionário, **read-only** (GET).
  Query `?status=pendente|devolvido|todos&from=&to=&page=&pageSize=` — `status` mapeia para
  `returned_at` (`pendente` ⇒ NULL, `devolvido` ⇒ NOT NULL); período filtra `delivery_date`.
  Funcionário cross-tenant → `404 NOT_FOUND`; sem entregas → `{ rows: [], total: 0 }`.
- **Treinamentos (fatia 017; redesign fatia 045 — migration `0044_training_catalog_fields`)**: **`/training-catalog`** — os 5 campos ePGR + código sequencial `number` (`TR-0201`, server-side, `UNIQUE(org,number)`, backfill), `is_active` (Vigente/Inativo) e filtro `?norm=`; "Validade" da lista é derivada da periodicidade (12/24/36/60 meses; Única). Demais 5 campos ePGR
  (`name`, `referenceNorm?`, `workloadHours` inteiro > 0, `periodicity` enum
  `annual|biennial|triennial|quinquennial|single`, `description?`); nome duplicado no escritório →
  `409 DUPLICATE`; exclusão de item com realizações/vínculos → `409 IN_USE` (cheque `/dependents`
  antes). **`/training-records`** — `{ employeeId, trainingId, completedAt, certificatePath? }`;
  `valid_until` é **calculado no servidor** pela periodicidade do catálogo (`single` → `null`) e
  nunca vem do cliente; `completedAt` futuro → `422 VALIDATION`; funcionário/treinamento de outro
  tenant → `422 FK_NOT_FOUND`. **`/job-role-required-trainings`** — `{ jobRoleId, trainingId }`;
  POST repetido devolve o vínculo existente (idempotente). Leituras de vencimento/conformidade
  (US3/US4) são consultas de Server Component, sem endpoint próprio nesta fase.
- **Planos de inspeção (fatia 036; redesign fatia 043 — migration `0042_inspection_plan_fields`)**:
  **`/inspection-plans`** — checklist reutilizável das inspeções. Redesign acrescenta **código
  sequencial por tenant** (`number` → exibido `PI-0014`, server-side, `UNIQUE(org,number)`, backfill),
  **status** `active|draft|inactive` (Ativo/Rascunho/Inativo, default `active`) e **frequência**
  recomendada (reusa o enum `inspection_frequency`, agora com `biweekly`/Quinzenal). "Categoria" reusa
  o campo `subtype` (texto livre). `GET` aceita `?search=` (título), `?type=`, `?status=` e `?category=`
  (subtype exato); `itemCount` derivado por subconsulta. `POST`/`PUT` corpo
  `{ type, subtype?, title, description?, frequency?, status?, items[] }`.
- **Veículos — frota (fatia 034; redesign fatia 042 — migration `0041_vehicles_company_inspection`)**:
  **`/vehicles`** — CRUD da frota. `POST`/`PUT`
  `{ plate*, renavam?, brand?, model?, type?, year?, color?, owner?, companyId?, workUnitId?, inspectionPlanId?, inspectionFrequency?, initialKm?, photoPath?, notes? }`.
  Novos campos do redesign: `company_id`/`work_unit_id`/`inspection_plan_id` (FKs, `ON DELETE SET NULL` — cross-tenant → `422 FK_NOT_FOUND`), `renavam`, `year` (CHECK 1900–2100) e `inspection_frequency`
  (`daily|weekly|monthly|quarterly|semiannual|annual`). **`GET /vehicles`** aceita `?search=` (placa/modelo/marca) e `?companyId=`.
  A lista **deriva** `companyName` (via `company_id`), **Últ. Inspeção** (`MAX(inspected_at)` das inspeções
  veiculares `completed`) e o **Status** Regular/A vencer/Vencida (`classifyDocumentValidity` sobre
  `última + intervalo da frequência`; sem inspeção → "Sem inspeção") — nenhuma coluna de status persistida.
  **Foto do veículo:** `POST /vehicles/photo` recebe multipart com `file` (PNG/JPG, até 5 MB) e devolve `{ path, url }`; o formulário envia `path` como `photoPath` no CRUD. `GET /vehicles/{id}/photo` devolve a URL assinada (1h) após consultar o veículo no tenant ativo. Campo `photoPath` vazio limpa o vínculo (`NULL`) ao salvar. O binário usa o bucket privado `documents`, path `<org_id>/vehicles/<uuid>/foto.<png|jpg>`; upload/troca/remoção do vínculo seguem o padrão do catálogo de EPI, sem apagar os objetos antigos do Storage. Foto de outro tenant/caminho inválido → `422 VALIDATION`.
- **Inspeções veiculares (fatia 037)**: **`/vehicular-inspections`** — fluxo em **2 passos**. Passo 1 (`POST`): cabeçalho `{ vehicleId, planId, inspectedAt, responsible?, driverName?, driverLicense?, currentKm?, route?, notes? }` cria a inspeção `type=vehicular` em `in_progress` (`201`). `vehicleId`/`planId` devem ser do tenant e o plano ser **veicular** — senão `422 FK_NOT_FOUND`. Passo 2 (`PUT /{id}/checklist`): `{ responses: [{ planItemId, value: true|false|null, observation? }] }` **substitui** as respostas e conclui (`status=completed`); respostas de `planItemId` fora do plano são ignoradas. `GET /{id}` devolve `{ inspection, vehicle, plan, items }` (itens do plano + resposta atual). Plano imutável do lado do item — só o plano edita seus itens (fatia 036).
- **Inspeções de equipamentos (fatia 038)**: **`/equipment-inspections`** — mesmo fluxo em 2 passos da veicular, mas o cabeçalho referencia um **equipamento do catálogo** (`epi_catalog` tipo `machine`) + um **plano de equipamento**. `POST`: `{ equipmentCatalogId, planId, inspectedAt, responsible?, notes? }`. Equipamento não-`machine`/cross-tenant ou plano não-`equipment` → `422 FK_NOT_FOUND`. Checklist (`PUT /{id}/checklist`) reusa o contrato tri-state da veicular. `GET /{id}` = `{ inspection, equipment, plan, items }`.
- **Inspeções de segurança (fatia 039)**: **`/safety-inspections`** — inspeção **livre** (sem plano/checklist). `POST`: `{ category, inspectedAt, planned?, area?, companyId?, responsible?, notes? }` cria `type=safety` em `in_progress`. `companyId` opcional; se informado, deve ser do tenant → senão `422 FK_NOT_FOUND`. `PUT /{id}/occurrences`: `{ occurrences: [{ description, severity: low|medium|high|null }] }` **substitui** as ocorrências e conclui (`completed`). `GET /{id}` = `{ inspection, company, occurrences }`. **Assinatura digital** reusa a infra de assinaturas (fatia 010) com `target_type: "inspection"` — via a Server Action `requestInspectionSignatureAction` (mesma superfície das assinaturas: sem espelho REST de criação; a rota pública `/sign/{token}` é a superfície testável).
- **Permissões de trabalho (fatia 040)**: **`/work-permits`** — PT autorizando trabalho de risco (NR-33/35/10/18). Body `{ number, type (hot_work|confined_space|height|electrical|excavation|cold_work|other), status?, companyId?, area?, description, validFrom, validUntil, requestedBy?, approvedBy?, precautions?, notes? }`. `number` **único por org** → `409 DUPLICATE`; `validUntil >= validFrom` (Zod + CHECK no banco) → `422`; empresa opcional cross-tenant → `422 FK_NOT_FOUND`. **Migration `0020_work_permits`** (1 tabela + 2 enums, isolada por tenant). Módulo independente da cadeia de inspeções.
- **`/work-permits/precautions-fill`** (precauções da PT preenchidas pela IA pgr-e, NOB-124): `POST` com `{ type, area?, description, precautions? }` — o formulário manda o que está na tela, então serve para PT nova e para edição. O contexto enviado à IA é só o **rótulo do tipo**, a área, a descrição e as precauções já escritas (solicitante e aprovador **nunca** vão). Devolve `{ precautions: string[] }` só com o que é novo (sem repetir o que a PT já tem, até 12 itens de até 240 caracteres) — **nada é persistido**; o usuário revisa e salva pelo `POST`/`PUT /work-permits` de sempre, depois da confirmação. Sem descrição → `422 VALIDATION`; cota mensal do plano free por org (`kind` `work_permit_precautions_fill` em `ai_usage_events`) → `402 QUOTA_EXCEEDED`; toda chamada à IA gasta 1 uso, mesmo quando não vem precaução nova.
- **Controle de formulário — ISO (fatia 042, issue #88)**: **`/form-controls`** — metadados de cabeçalho estilo ISO (Tipo de Formulário, Empresa, Código FRM, REV, Data, N.C., GES/Setor, Posicionamento) injetados nos documentos gerados (PGR, OS, fichas, inspeções); a injeção em si é fronteira de outra fatia (cliente/template Gotenberg). Body `{ formType, companyId?, frmCode, revision, issueDate (AAAA-MM-DD), nonConformityNumber?, gesId?, position (top|bottom|both), type (ficha|checklist|documento), status (draft|published|archived), notes? }`. `frmCode` **único por org** → `409 DUPLICATE` (mesmo código aceito em orgs distintas); `companyId`/`gesId` opcionais, cross-tenant → `422 FK_NOT_FOUND`. **Migration `0027_form_controls`** (1 tabela + 1 enum, isolada por tenant). **Redesign (migration `0048_form_control_type_status`)**: adiciona `type` (categoria) e `status` (situação real — substitui o "Ativo" fixo da lista) + 2 enums; filtros `?status=`/`?type=`; **o pipeline ISO/Gotenberg é preservado** (usa `frm_code`/`revision`/`position` — os novos campos são só metadados de catálogo). UI com preview em tempo real do cabeçalho + filtro de situação.
- **Documentos (GED) — fatia 024, issue #34**: **`/documents`** — acervo de documentos com versionamento (schema/RLS da fatia 023, zero migration nesta fatia). Um "documento lógico" (`document_group_id`) agrupa N versões físicas; a listagem/KPIs sempre mostram a **versão corrente** (`MAX(version)` do grupo). `POST` é **multipart** (`file` + `name`, `docType`, `validUntil?`, `folderId?`, `relatedEntityType?`, `relatedEntityId?`) — tipo/tamanho validados **antes** do upload (PDF/PNG/JPG/DOC/DOCX/XLS/XLSX, máx. 25 MB) via `validateFile`; vínculo polimórfico é completo-ou-vazio (CHECK do banco). Upload no Storage (bucket privado `documents`, path `<org_id>/documentos/<group_id>/v<version>-<slug>`) acontece **antes** do INSERT; falha do INSERT compensa removendo o objeto órfão. `POST /documents/{id}/versions` publica nova versão (vigente+1 no grupo, herda metadados **da versão vigente**, histórico preservado); corrida na mesma versão → `409 DUPLICATE` (UNIQUE do banco, ou objeto já existente no Storage quando o nome do arquivo coincide). **Histórico (#56)**: `GET /documents/{id}/versions` lista todas as versões do documento lógico (qualquer versão do grupo serve de entrada), mais nova primeiro, com `isCurrent` em exatamente uma e o `status` de cada versão (`generating`|`ready`; acréscimo da F8 · P6 — a tela não mostra versão em geração como "Disponível"); versão antiga é **somente leitura** — `PUT /documents/{idAntigo}` → `409 DOCUMENT_VERSION_READ_ONLY`, nada gravado. A regra de vigência (hoje a maior versão; com aprovação #54, a maior aprovada) vive só em `db/repositories/document-versions.ts`. `POST /documents/{id}/move` move **todas as versões** do grupo entre pastas; pasta cross-tenant → `422 FK_NOT_FOUND`. `DELETE` remove o documento lógico inteiro (todas as versões, uma transação); os objetos do Storage são removidos **pós-commit**, best-effort — falha de Storage é logada e **não reverte** a exclusão. O par `?relatedEntityType=`+`?relatedEntityId=` filtra o acervo pelo **vínculo polimórfico** (ex.: `?relatedEntityType=pgr&relatedEntityId=<uuid>` devolve só os anexos daquele PGR) — é o que alimenta a etapa "Conferência e documentos" da tela `/pgr/{id}` (renomeada na F8 · P7; a conferência e as prévias ficam nela, a assinatura vem depois). Validade (`validUntil`) é **derivada na leitura** (`ok`/`due_soon`/`expired`/`no_expiry`, janela fixa de 30 dias — mesmo padrão de `classifyTrainingStatus`/`classifyDocumentValidity`), nunca coluna de status. **`/folders`** — hierarquia de pastas (`GET ?parentId=` filhas diretas + breadcrumb raiz→atual); nome duplicado entre irmãs (incl. raiz, `NULLS NOT DISTINCT`) → `409 DUPLICATE`; pai inválido/cross-tenant → `422 FK_NOT_FOUND`; renome de pasta de outro escritório → `404`.
- **Download de documento — URL assinada (fatia 024, issue #35)**: **`GET /documents/{id}/download`** — devolve `{ url, expiresInSeconds }` (mesmo padrão de `POST /pgr/{id}/signature`/`POST /service-orders/{id}/signature`: JSON com a URL, nunca `302`, o cliente decide o que fazer — abrir aba, `<a download>`, etc). O tenant é resolvido via `getDocumentById` (mesmo caminho do `GET /documents/{id}`) **antes** de assinar; `storage_path` nunca vem do cliente — documento de outro escritório, ou vinculado a PGR, GES ou risco fora do escopo do membro ou com o serviço da empresa desligado (NOB-129, `0126`) → `404` (nunca revela o path nem chega a assinar). URL expira em **60s** (`SIGNED_DOWNLOAD_URL_TTL_SECONDS`, `createSignedUrl` do Supabase Storage com `download` = nome de exibição do documento + extensão real do arquivo). Bucket `documents` permanece privado (sem acesso público permanente).
- **Fatores de risco psicossocial (catálogo; redesign fatia 046 — migration `0045_psychosocial_risk_factors`)**: **`/psychosocial-risk-factors`** — catálogo **standalone** de fatores mapeados por GES (NR-01), **distinto** das campanhas (que não foram alteradas). Campos: fator (nome), `gesId` (FK ao GES do tenant; cross-tenant → `422 FK_NOT_FOUND`), `level` (`low`/`medium`/`high` → Baixo/Médio/Alto), `assessmentMethod` (texto livre — Questionário COPSOQ/Escuta ativa/Entrevista), `status` (`in_action`/`monitored`/`controlled` → Em ação/Monitorado/Controlado; default `monitored`), descrição. Código sequencial `number` gerado no servidor (`PS-07`, `UNIQUE(org,number)`, sob lock de `orgs`); nome do GES **derivado por JOIN** na leitura. Filtros `?search=` (fator) e `?level=`. Sem FK de entrada → exclusão direta.
- **Riscos psicossociais (Fase 09)**: **`/psychosocial-campaigns`** — campanha de mapeamento (NR-01/GRO). CRUD da campanha + **sub-entidade `questions`** (add/update/remove/reorder, sempre escopada ao `campaign_id`). `POST` body `{ name, companyId, workUnitId, startsAt?, endsAt?, themeColor?, coverPath?, workerDescription? }`; empresa/obra cross-tenant → `422 FK_NOT_FOUND`; ativar sem perguntas → `422 VALIDATION`. `/{id}/status` transiciona (`draft→active→closed`, `archived` terminal). Dashboard: `/{id}/stats` (média Likert + participação). Riscos: `POST /{id}/risks` **deriva** (upsert idempotente); `POST /{id}/risks/{rid}/register` cria risco no inventário/PGR (agente `psychosocial`) no GES informado. **Rota pública anônima** `/psychosocial-response/{campaignId}/{token}` (fora de `/api/v1`, sem sessão): resolve a campanha pela **policy de capability** do token; respostas gravadas sem vínculo nominal; campanha fechada/fora do período → mensagem amigável. **Migration `0021_psychosocial`** (5 tabelas + 2 enums, tenant-isoladas).
- **eSocial SST (Fase 10)**: **`/esocial-events`** — eventos S-2190..S-2300. `POST` `{ type, input, referenceId? }` valida o `input` pelo schema do tipo (builder), monta o **XML** (`ambientePadrao="Producao"` fixo) e persiste com status `pending`. Geração a partir de fontes existentes via Server Action (`generateS2200FromEmployee`, `generateS2240FromRisk` — usa código do agente nocivo + unidade do inventário de riscos); origem cross-tenant → `422 FK_NOT_FOUND`. **`/esocial-batches`** — **não há transmissão real** (sem certificado digital nem cliente do webservice; revisão F9, P0): `POST { eventIds }` e `POST /{id}/return` respondem `409 ESOCIAL_NOT_CONTRACTED` ("A transmissão ao eSocial não está contratada; nada foi enviado.") e nada é gravado. Só a **simulação local** — `ESOCIAL_TRANSMISSION=simulation` **e** ambiente local/teste pela regra do bypass dev (`APP_ENV` local/development/test, `NODE_ENV` ≠ production, sem marcador de plataforma hospedada; impossível em deploy) — agrupa os `pending` do tenant num lote com protocolo `SIMULADO-…`, marca `sent` (ids não-pending/cross-tenant ignorados) e, no retorno, marca `accepted` com a resposta "Simulação local: nenhum evento foi transmitido ao eSocial.". A UI desabilita envio e retorno com o motivo "transmissão não contratada", mostra o selo "Simulação" na simulação, o painel não fala em "Transmitidos" e o ambiente "Produção" avisa que não há transmissão. O XML de rascunho (relatório e S-2220 do ASO) continua disponível. **Rótulo honesto do status (revisão F12R, sem migration — derivado na leitura por `esocialEventStatusView` em `domains/esocial/events.ts`, de status + protocolo do lote):** todo `sent`/`accepted`/`rejected`/`error` sem protocolo `SIMULADO-` (os `PROT-…` do fluxo falso antigo) sai como "Registro anterior: não houve transmissão" (tom neutro, nunca verde) e, com `SIMULADO-`, como "Simulação". Vale para `statusLabel`/`statusTone` da lista e do painel, o PDF consolidado (`/reports/esocial-events`), os comentários do XML do relatório e o detalhe (bloco "Registro do sistema", que não repete o "aceito" gravado pelo fluxo antigo; `GET /esocial-events/{id}` passa a trazer `protocolNumber`), o painel S-2220 da tela do ASO (`GET /health-exams/{id}/signed-asos/{signedId}/s2220` também traz `protocolNumber`) e a recusa de regerar o S-2220 ("na situação …"). O filtro por status, sem protocolo, usa rótulos que nunca dizem "Enviado"/"Aceito" ("Em lote (não transmitido)", "Retorno registrado (não transmitido)" etc.). A configuração (`/esocial/config`) só registra a preferência de envio automático e conta "Em lote". UI `/esocial` (lista+filtros+seleção múltipla+lote) e `/esocial/detalhe/{id}`. **Migration `0022_esocial`** (2 tabelas + 3 enums; `reference_id` polimórfico; payload XML como texto). **S-2220 no caminho genérico (NOB-110, auditoria C-08):** a regra é uma só, em `server/esocial/esocial-events-core.ts` + `assertS2220ExportableTx` (`repositories/esocial-s2220.ts`). `POST /esocial-events` e `generateEventAction` recusam `type: "S-2220"` (`422`): o S-2220 só nasce do ASO assinado (`/health-exams/{id}/signed-asos/{signedId}/s2220`, com elegibilidade, carimbo v2 e conferência). `GET /esocial-events/{id}` e `getEventAction` de um S-2220 exigem o ASO assinado visível (tenant e módulo Medicina da empresa; senão `404`) e devolvem `stale`/`staleReasons` (mesma regra da tela do ASO; demais tipos `stale: false`); a tela de detalhe mostra o aviso. O relatório (`generateReportAction`) omite o XML de S-2220 sem acesso ou desatualizado, com o motivo em comentário. `POST /esocial-batches` (`sendBatchAction`): S-2220 só entra com carimbo v2, ASO assinado visível e, com o exame travado, ainda elegível e com o carimbo recalculado igual ao gravado; senão `422` (`s2220.not_verifiable`, pendência do ASO ou `exam.changed_after_generation`) e **nenhum** evento do lote é enviado. JSON malformado nos POSTs → `422`.
- **eSocial — Configuração (redesign; migration `0047_esocial_config`)**: **`/esocial-config`** — tabela `esocial_config` **singleton por tenant** (`UNIQUE(org_id)`, upsert) com os parâmetros de transmissão: ambiente (Produção/Homologação), CNPJ empregador, classificação tributária, certificado (nome + validade **informativos** — sem upload do `.pfx` nem credencial de transmissão), eventos SST habilitados (`enabled_events text[]`), envio automático e frequência de verificação. **Fatia de persistência de configuração apenas**: `auto_send`/`check_frequency_hours` registram a **preferência** do usuário; nenhum worker/scheduler é acionado e nenhuma integração externa é simulada como funcional. A tela `/esocial/config` mostra ainda contagens **reais** de eventos (pendentes/enviados/total) derivadas de `esocial_events`. Enum novo `esocial_environment`.
- **eSocial — Painel (#218) e Eventos (#217) (redesign; ZERO migration)**: **`/esocial-dashboard`** entrega o painel agregado — KPIs por _bucket_ de status (`pending`=draft+pending · `transmitted`=sent+accepted · `failed`=rejected+error, partição completa dos 6 status), **conformidade** = aceitos ÷ (aceitos+rejeitados+erro) arredondado, **`null`** quando nenhum evento teve veredito (sem divisão por zero; a UI mostra "—"), contagem **por tipo** (catálogo real do enum, sem inventar S-2245) e **6 eventos recentes**. A listagem **`/esocial-events`** ganha as colunas do mockup: `description` (derivada do tipo, fonte única em `EVENT_TYPE_DESCRIPTIONS`), `employeeName`, `sentAt` e `protocolNumber`. `sentAt`/`protocolNumber` vêm de **LEFT JOIN** em `esocial_batches` (relação **many-to-one** → não duplica a linha do evento); `employeeName` vem de LEFT JOIN em `employees` **escopado ao tenant** e só é exposto quando o tipo de evento de fato referencia um funcionário — `reference_id` é **polimórfico**: em **S-2240 aponta para um risco**, então a coluna fica vazia em vez de exibir dado inventado. "Transmitir Lote" reusa a capacidade real já existente (`sendBatch`: agrupa `pending`, gera protocolo e marca `sent`) — **sem worker/scheduler e sem simular transmissão externa**.
- **Fase 06 — Ordens de Serviço (fatia 023; redesign fatia 040 — migration `0039_service_order_type`)**:
  **`/service-orders`** — OS de SST com itens. `POST`
  `{ title, osType?, openedAt (AAAA-MM-DD), assignedEmployeeId?, workUnitId?, dueDate?, items?: [{ description, done? }] }`;
  `osType` reusa o enum **`exam_type`** (`admissional|periodic|change_of_function|return_to_work|dismissal`)
  para o "Tipo de OS" do mockup; `workUnitId` é a unidade/obra (FK `work_units`, `ON DELETE SET NULL`).
  `status` inicial é sempre `open` (não configurável); o **número** é gerado no servidor (`FOR UPDATE` na
  linha do tenant + `max+1`, `UNIQUE(org,number)` backstop) e OS+itens gravam na **mesma transação**.
  `assignedEmployeeId`/`workUnitId` cross-tenant → `422 FK_NOT_FOUND`; OS cross-tenant → `404`.
  **`GET /service-orders`** aceita `?search=` (nome do funcionário, empresa/razão social, título ou nº exato),
  `?status=` (workflow) e **`?signed=true|false`** (abas "OS Assinadas"/"OS Abertas" — assinatura concluída).
  A lista deriva `companyName` (funcionário → empresa) e `signatureState`
  (`none|pending|signed|…` da última solicitação, exibido como Pendente/Enviada/Assinada), sem colunas novas
  para isso. `PUT /{id}` (corpo completo `{ title, osType?, workUnitId?, openedAt, status, items, … }`)
  bloqueia edição de itens se a OS estiver assinada
  (imutável); `DELETE` só se **não** assinada e status ∈ {open, in_progress}, senão erro de estado. `PUT
/{id}/status` transiciona (terminal não volta). **Assinatura**: `POST /{id}/signature` monta o payload
  público **no servidor** e delega a `createSignatureRequestCore` (cota de assinatura compartilhada →
  `402 QUOTA_EXCEEDED`), devolvendo `{ signature, requestId, publicUrl, qrCodeDataUrl }` (`publicUrl`/token
  **só** na criação); exige **funcionário atribuído** (senão `422 VALIDATION` — sem `employeeName`/
  `companyName` no payload). `GET /{id}/signature` devolve o estado derivado
  (`none|pending|signed|expired|cancelled`), **nunca** token/URL. Só office staff; `client` → `403`.
  **Zero** upload/base64 aqui.
- **Fase 06 — Incidentes/Acidentes (fatia 023; redesign fatia 041 — migration
  `0040_accidents_number_severity`)**: **`/incidents`** (tabela canônica `accidents`, rótulo de
  UI "Incidentes/Acidentes") — registro com enums fechados (`type`, `category`, `severity`) e campos CAT
  **textuais opcionais** (registro **interno**; **sem** S-2210/`esocial_events`). Cada incidente tem um
  **número sequencial por tenant** (`number`, `max+1` sob lock da linha de `orgs`, `UNIQUE(org_id,number)`),
  exibido como `INC-0001`; `number` é **server-side** (nunca aceito do cliente). `severity` ganhou o nível
  **`no_injury`** ("Sem lesão") para quase-acidentes. Dado de saúde é **P0**: só office staff (`client` →
  `403 FORBIDDEN`), nunca em log/audit/erro. **`GET /incidents`** aceita `?search=` (busca **apenas** em
  campos não-sensíveis: número do incidente, `location`, `responsible_area`, `cat_number` — **nunca** por
  nome de funcionário/PII, por privacidade; `%`/`_` literais), `?q=` (modo seletor, ver "Seletor com
  busca") e os filtros `?status`, `?type`, `?category`, `?severity`,
  `?company_id`, `?employee_id`, `?occurred_from`/`?occurred_to`. Cross-tenant → `404`. `PUT
/{id}/status` aplica a state machine (`incident-lifecycle`, fonte única); **conclusão** exige justificativa
  e é **bloqueada** enquanto houver plano de ação ativo (→ `422 VALIDATION`). Sem upload de fotos (a aba
  "Fotos" da UI é placeholder).
- **Fase 06 — Planos de Ação 5W2H (fatia 023; redesign fatia 044 — migration `0042_action_plan_type`)**:
  **`/action-plans`** — central multiorigem. `POST`
  `{ originType: risk|incident, originId, type?, what, why, who, where, how, when?, howMuch?, priority? }`;
  `type` é o enum novo **`action_plan_type`** (`corrective|preventive` — Corretiva/Preventiva).
  `origin_type` é **TEXT** validado na app (`risk|incident|control_measure|medical_communication` — a
  última é a comunicação da Medicina ao PGR, NOB-110 F6b, fora da auditoria de riscos e da IA;
  `inspection`/`non_conformity` **não** são aceitos). Origem inválida/inexistente/cross-tenant → `422 FK_NOT_FOUND`; plano cross-tenant → `404`.
  A lista **deriva Empresa** da origem (risco→GES→empresa; incidente→empresa) — sem coluna própria — e
  expõe **KPIs** derivados (planejados/em andamento/concluídos + a vencer em ≤30d) via ação dedicada.
  **`GET`** aceita `?status`, **`?type`**, `?priority`, `?origin_type`, `?origin_id`, `?overdue`,
  `?when_from`/`?when_to`, `?search`.
  O **primeiro** plano ativo de um incidente avança `awaiting_planning → awaiting_completion` (acoplamento
  unidirecional, mesma transação). `overdue` é **derivado** (prazo vencido + não terminal). `DELETE` físico
  só em `planned`; iniciado/finalizado → `409 IN_USE` (usar cancelamento). Filtros: `status`, `origin_type`,
  `origin_id`, `overdue`, `page`.
- **Fase 06 — Auditorias de Risco / Kanban + IA (fatia 023)**: **`/risk-audits`** — análise por origem em
  kanban de 3 estados. `POST` `{ originType: risk|incident, originId }`; origem inválida/cross-tenant →
  `422 FK_NOT_FOUND`; **uma auditoria ativa por origem** (UNIQUE parcial `WHERE status <> 'completed'` como
  backstop) → segunda ativa devolve `409 IN_USE`. `PUT /{id}/status` faz a transição **explícita**
  (`awaiting_analysis → planning_actions → completed`; sem reabrir/pular; conclusão exige justificativa;
  transição inválida → `422 VALIDATION`); `started_at`/`completed_at` são preenchidos no servidor.
  `GET /{id}` inclui os planos vinculados **à origem** (não à auditoria — sem `risk_audit_id`). `POST
/{id}/suggest-action-plan` sugere um plano 5W2H por IA: **só para origem risco**, input
  **sanitizado** por allowlist não-PII (nunca nome/CPF/hospital/lesão/testemunhas/CAT). Origem
  incidente/acidente → `422 AI_SUGGESTION_NOT_ALLOWED` ("A sugestão por IA não está disponível para
  planos de ação originados de incidentes."), antes de ler a origem, da cota e do LLM: acidente é dado de
  saúde P0, "nunca em log/IA/fixture", e mesmo tipo + categoria (`occupational_disease`, `fatal`,
  `with_leave`) + data reidentificam o caso (revisão F12R, P2; a tela esconde o botão e mostra o
  motivo). Medida de controle e comunicação da Medicina também recusam com o mesmo código.
  **Reabilitar o incidente com campos mínimos é decisão do Carlos** (pendente; hoje bloqueado). Saída 5W2H validada por Zod, uso registrado em
  `ai_usage_events` (`kind = action_plan_suggestion`, coluna TEXT → **zero migration**); cota `free` 20/mês
  (`pro` ilimitado) → `402 QUOTA_EXCEEDED`; falha/timeout do LLM → `502 AI_UNAVAILABLE` (**degradação
  graciosa** — nunca persiste plano nem bloqueia o CRUD; a sugestão só **preenche** o formulário, que é
  confirmado pelo fluxo normal de `action-plans`).
- **Assinatura pública da OS**: reusa a **página** (não-REST) `/signature-requests/{token}` (fatia 022) —
  ver a seção dedicada abaixo. **Não** há endpoint REST público de assinatura, nem rota `/assinar/{token}`.
- **Respostas**: recurso no corpo (`200`), `201` no create, `204` no delete. Erros:
  `{ error: { code, message, fields? } }` com HTTP `422 VALIDATION` · `409 DUPLICATE` ·
  `409 IN_USE` · `422 FK_NOT_FOUND` · `404 NOT_FOUND` · `403 FORBIDDEN`/`NO_TENANT_CONTEXT` ·
  `401 UNAUTHORIZED` · `402 QUOTA_EXCEEDED` · `422 AI_SUGGESTION_NOT_ALLOWED` · `502 AI_UNAVAILABLE`.

### Autenticação da REST API (2 modos) e os 3 ambientes

| Modo                  | Quando                                                      | Como                                                                                         | Tenant/papel                                   |
| --------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| **Auth real (Clerk)** | qualquer ambiente, **default**; **obrigatório em produção** | cookie `__session` (ou `Authorization: Bearer <session token>`) + cookie `tenant_active_org` | resolvidos por `requireOfficeStaff()` (sessão) |
| **Bypass DEV**        | só máquina local, opt-in                                    | headers `x-dev-tenant`, `x-dev-role` (`owner\|collaborator\|client`), `x-dev-user`           | injetados; **não** toca no Clerk               |

O bypass é ligado por **env** e só funciona em **máquina local**. Ele tem kill-switch duro em qualquer deploy, de homologação ou de produção:

```bash
# máquina local (.env.local), servidor com `npm run dev`
APP_ENV=local              # aceitos: local | development | test
DEV_API_AUTH_BYPASS=true   # libera /api/v1 sem token Clerk
DEV_TENANT_ID=<orgId>      # tenant injetado (pode vir do header x-dev-tenant)
DEV_ROLE=owner

# homologação (APP_ENV=sandbox) e produção (APP_ENV=production)
# DEV_API_AUTH_BYPASS é IGNORADO; /api/v1 exige sessão Clerk real
```

O predicado é único (`src/shared/api/dev-bypass.ts`), usado pelo `proxy.ts` e pelo `restHandler`. Ele liga **só** quando todas as condições abaixo valem ao mesmo tempo:

1. `DEV_API_AUTH_BYPASS=true`, com o valor exato.
2. `APP_ENV` está numa lista fechada de ambientes locais: `local`, `development` ou `test`. A comparação ignora maiúsculas e espaços. Com `sandbox`, `homolog`, `production`, ausente ou vazio, o bypass fica desligado.
3. `NODE_ENV` é diferente de `production`. Todo `next build` ou `vercel build`, inclusive o do CD, fixa `production`. Por isso **nenhum deploy liga o bypass**, e `next start` local também não.
4. Não existe marcador de plataforma hospedada: `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `NETLIFY`, `AWS_LAMBDA_FUNCTION_NAME`, `K_SERVICE`, `RENDER`, `FLY_APP_NAME` ou `RAILWAY_ENVIRONMENT`.

Fora disso, `isDevAuthBypassEnabled()` é `false`, e o middleware (`proxy.ts`) **não** torna `/api/v1` público. O Clerk protege normalmente.

Na máquina local, com a flag, o middleware libera `/api/v1` e o handler resolve o contexto pelos headers `x-dev-*` (ou pelas envs `DEV_*`). Isso permite testar o isolamento trocando `x-dev-tenant` e testar o gate de papel com `x-dev-role: client` (resposta `403`).

Para testar a **homologação**, use a auth real: cookie `__session`, ou `Authorization: Bearer`.

- **Auth real** (`/api/me` e o caminho default) usa a **org ativa do Clerk** via `requireOrgContext`
  para `/api/me`, enquanto `/api/v1` usa o **tenant interno** (Modelo B) via `requireOfficeStaff`.

## Sumário das actions/endpoints existentes

| Domínio                       | Arquivo                                      | Superfície                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REST API (Route Handlers)     | `app/api/v1/**`                              | CRUD HTTP de companies/work-units/job-roles/ges(+vínculos)/employees                                                                                                                                                                                                                                                                                                                                                          |
| Auth (Route Handler)          | `app/api/me/route.ts`                        | `GET /api/me`                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Webhook (Route Handler)       | `app/api/webhooks/clerk/route.ts`            | `POST /api/webhooks/clerk` (provisiona tenant/sync)                                                                                                                                                                                                                                                                                                                                                                           |
| Sessão / Identidade           | `actions/me.ts`                              | `meAction` (Server Action)                                                                                                                                                                                                                                                                                                                                                                                                    |
| Empresa                       | `actions/pgr/companies.ts`                   | list, options, get, create, update, delete, dependents                                                                                                                                                                                                                                                                                                                                                                        |
| Serviços por empresa          | `actions/platform/company-modules.ts`        | getCompanyModuleOverviewAction, changeCompanyModuleAction; REST GET/PUT modules                                                                                                                                                                                                                                                                                                                                               |
| Riscos para Medicina          | `actions/medicine/risk-sources.ts`           | getMedicalRiskInventoryAction, registerMedicalRiskSourceAction; REST GET/POST medical-risk-sources                                                                                                                                                                                                                                                                                                                            |
| Medicina — exames (NOB-147)   | `actions/medicine/exam-proposal.ts`          | searchProceduresAction, getProcedureAction, getExamProposalAction + REST `GET /api/v1/medicine/procedures(/{code})` · `GET /api/v1/companies/{id}/exam-proposal` (core `server/medicine/exam-proposal-core.ts`; só leitura, sem migration)                                                                                                                                                                                    |
| Medicina — Lista C (NOB-113)  | `actions/medicine/ntep.ts`                   | lookupNtepAction, getCompanyNtepAction + REST `GET /api/v1/medicine/ntep` · `GET /api/v1/companies/{id}/ntep` (core `server/medicine/ntep-core.ts`; só leitura, sem migration)                                                                                                                                                                                                                                                |
| Medicina — PCMSO (NOB-148)    | `actions/medicine/pcmso-readiness.ts`        | getPcmsoReadinessAction + REST `GET /api/v1/companies/{id}/pcmso-readiness` (core `server/medicine/pcmso-readiness-core.ts`; só leitura, sem migration)                                                                                                                                                                                                                                                                       |
| eSocial — S-2220 (NOB-140)    | `actions/esocial/s2220.ts`                   | generateS2220FromSignedAsoAction, getS2220ForSignedAsoAction + REST `GET/POST /api/v1/health-exams/{id}/signed-asos/{signedId}/s2220` (core `server/esocial/s2220-core.ts`; rascunho em `esocial_events`, sem migration, sem transmissão)                                                                                                                                                                                     |
| Agenda (plataforma)           | `actions/platform/scheduling.ts`             | list, get, create, update, delete + REST `/api/v1/schedule-events/**` (CRUD de agendamentos; migration `0023_schedule_events`; filtros tipo/período)                                                                                                                                                                                                                                                                          |
| Ve�culos (inspe��es)          | `actions/inspections/vehicles.ts`            | list, get, create, update, delete, uploadVehiclePhotoAction, getVehiclePhotoUrlAction + REST `/api/v1/vehicles/**` (frota; base das inspe��es veiculares; modelo na fatia 034)                                                                                                                                                                                                                                                |
| Unidade de Obra               | `actions/pgr/work-units.ts`                  | list, get, create, update, delete, dependents                                                                                                                                                                                                                                                                                                                                                                                 |
| Função (Cargo)                | `actions/pgr/job-roles.ts`                   | list, get, create, update, delete, dependents                                                                                                                                                                                                                                                                                                                                                                                 |
| GES + vínculos                | `actions/pgr/ges.ts`                         | list, get, create, update, delete, dependents, createGesVersionAction (`POST /api/v1/ges/{id}/versions`, 201) + gestão de `ges_job_roles`                                                                                                                                                                                                                                                                                     |
| Cópia de GES (#231)           | `actions/pgr/ges-copy.ts`                    | previewGesCopyAction, copyGesAction + REST `GET/POST /api/v1/ges/{id}/copy` (repositório `db/repositories/ges-copy.ts`; cópia em uma transação, sem migration)                                                                                                                                                                                                                                                                |
| Funcionário                   | `actions/pgr/employees.ts`                   | list, get, create, update, delete + picker de função                                                                                                                                                                                                                                                                                                                                                                          |
| PGR (documento)               | `actions/pgr/pgr.ts`                         | list, get, create, update, delete, publish + REST `/api/v1/pgr/**` (aceite NR-01 não persistido; escrita em PGR assinado/publicado → `409 ALREADY_SIGNED`; publicar sem assinatura → `422 VALIDATION`)                                                                                                                                                                                                                        |
| PGR · Revisões                | `actions/pgr/pgr-revisions.ts`               | list, create (número **server-side**, `.strict()`), archive (#46, `null → archived_at`, idempotente) + REST `/api/v1/pgr/{id}/revisions` (GET, POST 201; `revisionNumber` no body → 422) · `/api/v1/pgr/{id}/revisions/{revisionId}/archive` (PUT 200)                                                                                                                                                                        |
| PGR · GES (escopo)            | `actions/pgr/pgr-ges.ts`                     | list, add, remove + REST `/api/v1/pgr/{id}/ges` · `/{gesId}` (GET, POST 201, DELETE 204)                                                                                                                                                                                                                                                                                                                                      |
| PGR · Consolidada             | `actions/pgr/pgr-consolidated.ts`            | get (read-only; GES→riscos→avaliação→5W2H + status→EPIs; S-2240; `planCoverage` por risco) + REST `GET /api/v1/pgr/{id}/consolidated`                                                                                                                                                                                                                                                                                         |
| PGR · Assinatura              | `actions/pgr/pgr-signature.ts`               | createPgrSignatureRequestAction, getPgrSignatureViewAction + REST `/api/v1/pgr/{id}/signature` (POST 201 payload server-side; GET estado, sem token/URL; cota compartilhada 402)                                                                                                                                                                                                                                              |
| PGR · PDF                     | `server/platform/pgr-pdf-core.ts`            | generatePgrPdf (reusa a consolidada; template `domains/pgr/pgr-pdf-template.ts`, cor parametrizável com default) + REST `GET /api/v1/pgr/{id}/pdf` (binário; `?color=`; 404/503)                                                                                                                                                                                                                                              |
| PGR · DOCX (template)         | `server/platform/pgr-docx-core.ts`           | generatePgrDocx (consolidada + `repositories/pgr-docx-extras.ts` → `domains/pgr/pgr-docx/from-consolidated.ts` → `build-data.ts` → docxtemplater; logo da empresa no cabeçalho; PDF via Gotenberg/LibreOffice ou Google Docs por Service Account) + REST `GET`/`POST /api/v1/pgr/{id}/docx` (binário; 404/422/503). Sem Server Action: download binário, mesmo precedente do `/pdf`                                           |
| PGR · Revisão por documento   | `actions/pgr/document-approval.ts`           | get, require, assign, revoke, decide, cancelIssue + REST `/api/v1/pgr/{id}/approval/**`; emissão final pelo `POST /api/v1/pgr/{id}/docx` (`purpose:"issue"`)                                                                                                                                                                                                                                                                  |
| PGR · Textos padrão           | `actions/pgr/pgr-docx-texts.ts`              | listPgrDocxTextVersions, savePgrDocxTextVersion + REST `GET`/`POST /api/v1/pgr/{id}/docx-texts` (histórico só de inserção; hash dos textos em cada geração)                                                                                                                                                                                                                                                                   |
| PGR · Textos (IA)             | `actions/pgr/ai-pgr-texts-fill.ts`           | fill (não persiste) + REST `/api/v1/pgr/{id}/texts-fill`                                                                                                                                                                                                                                                                                                                                                                      |
| Guarda, exportação e descarte | `actions/retention/retention.ts`             | getRetentionPolicy, recordRetentionPolicyVersion (piso de 240 meses para registros de saúde, NOB-110 F2a), simulateRetention, listPgrRetentionExports, getEmployeeHealthRecordGuard + REST `GET /api/v1/employees/{id}/health-record-guard`, `GET`/`POST /api/v1/retention-policy`, `GET /api/v1/retention-policy/simulation`, `GET`/`POST /api/v1/pgr/{id}/retention-exports` (pacote binário só por REST; nenhuma exclusão) |
| Comercial (NOB-114)           | `actions/commercial/commercial.ts`           | listCommercialOffers; list/get/register/update customer; list/get/register contract + REST `/api/v1/commercial-offers`, `/commercial-customers/**`, `/commercial-contracts/**` (flag `COMMERCIAL_CATALOG_ENABLED`, desligada por padrão; só owner; nenhuma cobrança)                                                                                                                                                          |
| Comercial · pedido avulso     | `actions/commercial/commercial.ts`           | createCommercialOneOffOrder, listCommercialOneOffOrders, getCommercialOneOffOrder, getCommercialOneOffAuthorization (NOB-117) + REST `/api/v1/commercial-one-off-orders/**` (mesma flag; owner gerencia, collaborator só consulta a autorização; só modo de teste do provedor)                                                                                                                                                |
| Comercial · cobrança          | `actions/commercial/commercial.ts`           | startCommercialCheckout, getCommercialBilling, listCommercialInvoices, getCommercialInvoice (NOB-132/133/116) + REST `/api/v1/commercial-contracts/{id}/checkout`, `/billing`, `/commercial-invoices/**` (mesma flag; só owner; só modo de teste do provedor)                                                                                                                                                                 |
| Comercial · painel admin      | `actions/commercial/admin-subscriptions.ts`  | listAdminSubscriptions, getAdminSubscription, reconcileSubscription (NOB-137) + REST `GET /api/v1/admin/billing/subscriptions`, `GET /api/v1/admin/billing/subscriptions/{contractId}?orgId=`, `POST /api/v1/admin/billing/subscriptions/{contractId}/reconcile` (mesma flag; só superadmin `users.is_master`; leitura entre escritórios; nenhuma cobrança)                                                                   |
| Riscos (GES)                  | `actions/pgr/risks.ts`                       | list, get, create, update, delete, dependents (`getRiskDependentsAction`) + REST `/api/v1/risks/**` (regra `qualitative_na`; reuso por prefill; sem 409)                                                                                                                                                                                                                                                                      |
| Riscos · pelo PGR             | `actions/pgr/pgr-risks.ts`                   | excluir pelo documento (`deleteRiskFromPgrAction`) + REST `DELETE /api/v1/pgr/{id}/risks/{riskId}`                                                                                                                                                                                                                                                                                                                            |
| Perfil (plataforma)           | `actions/platform/profile.ts`                | getProfile, updateProfile (self) + REST `/api/v1/profile` (campos app-managed; nome/e-mail/foto delegados ao Clerk)                                                                                                                                                                                                                                                                                                           |
| Equipe (plataforma)           | `actions/platform/team.ts`                   | listTeamMembers, inviteMember, changeMemberRole, removeMember + REST `/api/v1/team/**` (multiusuário **PRO** via Clerk Org; owner-only; protege o último owner)                                                                                                                                                                                                                                                               |
| Escopos de acesso (NOB-175)   | `actions/platform/access-scopes.ts`          | listAccessScopesAction, getOwnAccessAreasAction, grantAccessScopeAction, revokeAccessScopeAction + REST `/api/v1/team/{userId}/access-scopes(/{scopeId})` (core `server/platform/access-scope-core.ts`; concessão e revogação só owner)                                                                                                                                                                                       |
| Dashboard (plataforma)        | `actions/platform/dashboard.ts`              | getDashboardSummaryAction + REST `GET /api/v1/dashboard/summary` (read-model agregado por tenant; sem tabelas novas)                                                                                                                                                                                                                                                                                                          |
| Pendências (F8 · P9)          | `actions/platform/pending-items.ts`          | getPendingItemsAction (= REST `GET /api/v1/pending-items`), getPendingOverviewAction (só `providers[]`, página `/pending-items`); núcleo `server/platform/pending-items-core.ts`                                                                                                                                                                                                                                              |
| Notificações (F8 · P9)        | `actions/platform/notifications.ts`          | listNotificationsAction + REST `GET /api/v1/notifications`; getNotificationsBadgeAction + REST `GET /api/v1/notifications/badge` (sino); mesma fonte das Pendências                                                                                                                                                                                                                                                           |
| Trilha de Sucesso             | `actions/platform/onboarding.ts`             | getOnboardingProgressAction + REST `GET /api/v1/onboarding` (núcleo comum `server/platform/onboarding-core.ts`; `steps`/`bonusSteps` com `tips` em texto, `completed`, `total`, `percent`, `allDone`, `next`; por passo `status`/`actor`/`cta` por papel; erro por grupo de fatos; sem tabela)                                                                                                                                |
| Trilha por empresa (F8 · P4)  | `actions/platform/onboarding.ts`             | listTrailCompaniesAction(params), getCompanyTrailAction(companyId) + REST `GET /api/v1/onboarding/companies(/{id})` (núcleo `onboarding-core.ts`; repositório `success-trail.ts`: uma transação `withOrg`, savepoint por grupo, sem N+1; só existência/estado/contagem)                                                                                                                                                       |
| EPI × risco (vínculo)         | `actions/pgr/epi-risk.ts`                    | list, available (busca nome/CA), add, update (neutralização), remove + REST `/api/v1/risks/{id}/epis/**`                                                                                                                                                                                                                                                                                                                      |
| EPI × risco (IA pgr-e)        | `actions/pgr/ai-epi-risk-fill.ts`            | fill (não persiste), acceptFill + REST `/api/v1/risks/{id}/epi-fill(/accept)`                                                                                                                                                                                                                                                                                                                                                 |
| Avaliação de risco (5×5)      | `actions/pgr/risk-assessments.ts`            | list, get, getCurrent, create, update, delete + REST `/api/v1/risks/{id}/assessments` · `/risk-assessments/{id}` · `/risk-assessments/{id}/confirm` (histórico 1:N; snapshot de `result`; sem 409; confirmação de cópia)                                                                                                                                                                                                      |
| Avaliação de risco (IA pgr-e) | `actions/pgr/ai-risk-assessment-fill.ts`     | fill (não persiste) + REST `/api/v1/risks/{id}/assessment-fill`                                                                                                                                                                                                                                                                                                                                                               |
| Avaliação ergonômica (IA)     | `actions/pgr/ai-ergonomic-*.ts`              | fill (não persiste) + REST `/api/v1/risks/{id}/ergonomic-evaluation-fill`                                                                                                                                                                                                                                                                                                                                                     |
| Medida de controle (IA pgr-e) | `actions/pgr/ai-control-measures.ts`         | fill (não persiste; uma medida por nível + prazo pela classificação) + REST `/api/v1/risks/{id}/control-measure-fill`                                                                                                                                                                                                                                                                                                         |
| PT (IA pgr-e)                 | `actions/work-permits/ai-precautions.ts`     | fill (não persiste) + REST `/api/v1/work-permits/precautions-fill`                                                                                                                                                                                                                                                                                                                                                            |
| Avaliação ergonômica (NR-17)  | `actions/pgr/ergonomic-evaluations.ts`       | list, get, getCurrent, listLinkableCampaigns, create, update, delete + REST `/api/v1/risks/{id}/ergonomic-evaluations` · `/ergonomic-evaluations/{id}` · `/ergonomic-evaluations/{id}/confirm` (histórico 1:N; seis dimensões opcionais; vínculo opcional com campanha psicossocial encerrada; confirmação de cópia)                                                                                                          |
| NR-18 + relação de EPIs       | `actions/pgr/pgr-nr18.ts`                    | getPgrNr18Checklist, getPgrEpiRelation + REST `GET /api/v1/pgr/{id}/nr18-checklist` · `GET /api/v1/pgr/{id}/epi-relation` (derivados; nenhuma escrita, nenhuma tabela nova)                                                                                                                                                                                                                                                   |
| Medidas de controle (5W2H)    | `actions/pgr/control-measures.ts`            | list, get, create, update, delete + REST `/api/v1/risks/{id}/control-measures` · `/control-measures/{id}` (várias por nível NR-01; estados derivados; sem 409 por nível repetido)                                                                                                                                                                                                                                             |
| Categoria                     | `actions/pgr/categories.ts`                  | list, get, create, update, delete (catálogo `epi`/`machine`)                                                                                                                                                                                                                                                                                                                                                                  |
| Médico                        | `actions/pgr/medicos.ts`                     | list (busca nome/CRM, filtro empresa/clínica e status), options, clinics, get, create, update, delete + REST `/api/v1/medicos/**` (cadastro de médicos do trabalho; registro único por escritório+categoria+UF+texto, 0125 → `DUPLICATE`; sem `/dependents`)                                                                                                                                                                  |
| Coordenador do PCMSO          | `actions/medicine/pcmso-coordinators.ts`     | list (histórico por empresa), designate, close + REST `/api/v1/companies/{id}/pcmso-coordinators` e `/api/v1/pcmso-coordinators/{id}` (MED-02/NOB-121; escrita só `owner`, policy RLS de ator; sem DELETE)                                                                                                                                                                                                                    |
| Vínculo profissional          | `actions/medicine/professional-links.ts`     | list, invite, accept/decline/approve/cancel, revoke, perfil e convites da sessão + REST (NOB-149/NOB-157; vínculo só por aceite)                                                                                                                                                                                                                                                                                              |
| Identidade profissional       | `actions/medicine/professional-identity.ts`  | pedido, reconfirmação, fila, aprovação, recusa, revogação + REST (NOB-158/159/160; operador independente; acesso clínico só com verificação)                                                                                                                                                                                                                                                                                  |
| Plano de exames               | `actions/medicine/exam-plans.ts`             | list, get, draft, decide, add, approve, atividades críticas (add/remove) + REST (NOB-150; coordenadora vinculada no app e na RLS; versões; sem DELETE)                                                                                                                                                                                                                                                                        |
| Clínicas                      | `actions/medicine/clinics.ts`                | list (busca nome/cidade/CNPJ, status), options (ativas), get, dependents, create, update, delete + REST `/api/v1/clinics/**` (CNPJ único por org → `DUPLICATE`; em uso no plano → `IN_USE`; `/dependents`)                                                                                                                                                                                                                    |
| Cronograma nominal do PCMSO   | `actions/medicine/pcmso-schedule.ts`         | get (vivo) + REST `GET /api/v1/companies/{id}/pcmso-schedule` (JSON ou `?format=csv`; filtros mês, GES, tipo; `?sort=`)                                                                                                                                                                                                                                                                                                       |
| PCMSO (prévias)               | `actions/medicine/pcmso-documents.ts`        | list, get, generate + REST (NOB-151; prévia composta do plano aprovado, arquivada com SHA-256; imutável)                                                                                                                                                                                                                                                                                                                      |
| PCMSO assinado (oficial)      | `actions/medicine/pcmso-documents.ts`        | registro do PDF da prévia assinado pelo médico responsável, conferência documental, substituição com tipo de mudança (MED-14) e download + REST (NOB-166)                                                                                                                                                                                                                                                                     |
| Critérios de interpretação    | actions/medicine/interpretation-criteria.ts  | list, history, define + REST (NOB-153; NR-7 7.5.4 c; texto do coordenador vinculado; versões só inclusão)                                                                                                                                                                                                                                                                                                                     |
| Texto-base do PCMSO           | actions/medicine/pcmso-text-blocks.ts        | list, history, define + REST (NOB-109; blocos editáveis versionados só pelo coordenador em vigor; só inclusão)                                                                                                                                                                                                                                                                                                                |
| Campanhas de saúde            | actions/medicine/health-campaigns.ts         | list, get, history, create, update, recordExecution, delete, suggest + REST (NOB-108; plano anual da empresa; calendário do MS é só sugestão; sem dado clínico)                                                                                                                                                                                                                                                               |
| Cronograma anual de ações     | `actions/medicine/pcmso-action-schedule.ts`  | ciclos (list, get, create, update, delete, dependents), suggest, baseline, close, view, pending, history; ações (list, get, create, update, delete); registros (record, void) + REST e PDF de acompanhamento (NOB-110 F5a/F5b; programado × realizado; sem dado clínico)                                                                                                                                                      |
| PDF da prévia do PCMSO        | — (REST binário)                             | `GET /api/v1/companies/{id}/pcmso-documents/{docId}/pdf` e a versão para assinatura `…/signing-pdf` (NOB-110, P1-01) (NOB-109; do conteúdo arquivado; sem Server Action, precedente do PDF do ASO)                                                                                                                                                                                                                            |
| Relatório analítico           | actions/medicine/analytical-reports.ts       | list, get, view, context, generate, revise + REST e PDF (NOB-154, NOB-110 v6; NR-7 7.6.2–7.6.6; coordenador vinculado; dados consolidados)                                                                                                                                                                                                                                                                                    |
| Apresentação do relatório     | actions/medicine/analytical-reports.ts       | finalização pelo médico, apresentação e discussão com SST/CIPA, correção + REST (NOB-168; NR-7 7.6.5)                                                                                                                                                                                                                                                                                                                         |
| Exame ocupacional (ASO)       | `actions/pgr/health-exams.ts`                | list (busca funcionário ou tipo de exame, filtros tipo/funcionário/empresa, `includeAnnulled`), get, create, update, annul/reinstate/lifecycle (sem exclusão, NOB-110 F2a) + REST `/api/v1/health-exams/**` (validade derivada na leitura; funcionário/médico cross-tenant → `FK_NOT_FOUND`; sem `/dependents`)                                                                                                               |
| ASO (conferência e prévias)   | `actions/medicine/aso.ts`                    | readiness, procedimentos (situação e interpretação do resultado), prévias, origem do exame, confirmação do examinador, dispensa normativa e aceite de aproveitamento pelo coordenador + REST (NOB-152/NOB-110; NR-7 7.5.19.1, 7.5.17; sem assinatura)                                                                                                                                                                         |
| ASO assinado (oficial)        | `actions/medicine/aso.ts`                    | registro do PDF assinado (examinador ou clínica externa), conferência da assinatura, conferência de 6 campos do ASO externo, liberação clínica pelo coordenador do PCMSO, substituição com motivo e download + REST (NOB-163; MED-01/11/12; P4)                                                                                                                                                                               |
| Entrega do ASO                | `actions/medicine/aso.ts`                    | disponibilização (via física ou cópia digital por canal informado), comprovante, pedido de via física e correção + REST (NOB-165; MED-13; NR-7 7.5.19)                                                                                                                                                                                                                                                                        |
| Complementar avulso (recibo)  | actions/medicine/standalone-procedures.ts    | list (filtros trabalhador, empresa, situação e `includeAnnulled`), get, create, update do resultado, annul, dependents, recibos (entrega, pedido de via física, correção), PDF do recibo e comprovante + REST (NOB-110 F2d; NR-7 7.5.19.3; sem ASO nem aptidão; resultado nunca guardado; sem DELETE)                                                                                                                         |
| Prontuário segregado          | actions/medicine/clinical-record.ts          | access, read, addNote, restrictions, accessEvents, status do registro do examinador + REST (NOB-155; DT-21; examinador ou coordenador vinculado; leitura auditada; NOB-110 F2b)                                                                                                                                                                                                                                               |
| Condições crônicas            | actions/medicine/chronic-conditions.ts       | list, get, create, update, confirmPeriodicity + REST (NOB-143; prontuário segregado; coordenador em vigor ou examinador na janela de 30 dias, NOB-110 F2c; periodicidade só confirmada)                                                                                                                                                                                                                                       |
| Programa de fadiga            | actions/medicine/fatigue-program.ts          | program, versions, drafts, publish, checkins, aggregates + REST (NOB-142; sem critério clínico; check-ins só da equipe de saúde; escritório vê só agregados de mês fechado com grupo mínimo)                                                                                                                                                                                                                                  |
| Aptidões específicas          | `actions/medicine/aso.ts`                    | get, canRecord, put + REST (NOB-110; NR-7 7.5.19.2; só o examinador do exame, app e banco; ASO v5)                                                                                                                                                                                                                                                                                                                            |
| Afastamentos                  | actions/medicine/absences.ts                 | list (filtro de pendentes), get, create, end, return, vínculo do exame de retorno, cancel, área clínica + REST (NOB-139; administrativo sem CID; NR-7 7.5.9)                                                                                                                                                                                                                                                                  |
| Mudança de lotação            | actions/medicine/assignment-changes.ts       | listAssignmentChangesAction, previewAssignmentRiskChangeAction, recordRiskChangeAssessmentAction + REST (NOB-110 F6a; NR-7 7.5.10; histórico só de inclusão)                                                                                                                                                                                                                                                                  |
| Comunicação ao PGR            | actions/medicine/pgr-communications.ts       | listPgrCommunicationsAction, getPgrCommunicationAction, listPgrCommunicationScopesAction, createPgrCommunicationAction, recordPgrCommunicationEventAction + REST (NOB-110 F6b; só inclusão; grupo, nunca trabalhador)                                                                                                                                                                                                         |
| Indicação de CAT              | actions/medicine/cat-notices.ts              | listEmployeeCatNoticesAction, listCompanyCatNoticesAction, getCatNoticeAction, createCatNoticeAction, recordCatNoticeEventAction + REST (NOB-110 F6b; só inclusão; sem CID, sem diagnóstico, sem emissão)                                                                                                                                                                                                                     |
| Transferência de prontuários  | actions/medicine/custody-transfers.ts        | listCustodyTransfersAction, listAssignmentsWithoutTransferAction, getCustodyTransferAction, openCustodyTransferAction, recordCustodyTransferEventAction + REST (NOB-110 F6b; só inclusão; nada copiado nem movido)                                                                                                                                                                                                            |
| PGR · Avaliação psicossocial  | `actions/pgr/psychosocial-evaluation.ts`     | getPsychosocialEvaluationAction, getPsychosocialScreenAction, savePsychosocialEvaluationAction, removePsychosocialEvaluationAction + REST `/api/v1/pgr/{id}/ges/{gesId}/psychosocial-evaluation` (GET, PUT, DELETE; 204 no DELETE)                                                                                                                                                                                            |
| Dispensa do PGR (NR-01 1.8.4) | `actions/pgr/pgr-exemption.ts`               | getPgrExemptionAction, listPgrExemptionHistoryAction, declarePgrExemptionAction, revokePgrExemptionAction + REST `/api/v1/companies/{id}/pgr-exemption/**` (só inclusão; owner declara e revoga)                                                                                                                                                                                                                              |
| Dispensa do PCMSO             | actions/medicine/pcmso-exemption.ts          | getPcmsoExemptionAction, listPcmsoExemptionHistoryAction, declarePcmsoExemptionAction, revokePcmsoExemptionAction + REST (NOB-110 F6c1; NR-01 1.8.6; só inclusão; nada é apagado)                                                                                                                                                                                                                                             |
| Imunização ocupacional        | actions/medicine/immunization.ts             | listImmunizationRequirementsAction, getImmunizationRequirementAction, createImmunizationRequirementAction, updateImmunizationRequirementAction, getEmployeeImmunizationAction, recordImmunizationAction, voidImmunizationRecordAction, immunizationPendenciesAction + REST (NOB-110 F6c2; requisitos só pelo coordenador em vigor; registros só inclusão)                                                                     |
| Anexo I da NR-7               | actions/medicine/annex-i.ts                  | searchAnnexIAction, getAnnexIEntryAction + REST `GET /api/v1/medicine/annex-i(/{id})` (NOB-110 F6c2; só leitura, sem migration; 62 linhas transcritas, nenhuma validada clinicamente)                                                                                                                                                                                                                                         |
| Inexistência de riscos        | actions/medicine/risk-absence.ts             | list, declare + REST (NOB-156; DT-12; profissional autorizado; por versão da fonte)                                                                                                                                                                                                                                                                                                                                           |
| Medicina — painel             | `actions/medicine/overview.ts`               | getMedicineOverviewAction, listMedicineEmployeesAction + REST `GET /api/v1/medicine/overview` · `GET /api/v1/medicine/employees` (read-models; core `server/medicine/overview-core.ts`; validade informada, sem periodicidade; sem `notes`/CPF)                                                                                                                                                                               |
| Controle de formulário (ISO)  | `actions/documents/form-controls.ts`         | list, get, create, update, delete + REST `/api/v1/form-controls/**` (código FRM único por org → `DUPLICATE`; empresa/GES opcionais)                                                                                                                                                                                                                                                                                           |
| Documentos (GED)              | `actions/documents/documents.ts`             | list (versão corrente + KPIs + árvore + breadcrumb), get, create (multipart), update (só a vigente; antiga → `DOCUMENT_VERSION_READ_ONLY`), addVersion (vigente+1, herda da vigente; corrida → `DUPLICATE`), versions (histórico, #56), move, delete (grupo inteiro) + REST `/api/v1/documents/**`                                                                                                                            |
| Documento · Download          | `actions/documents/download.ts`              | download (URL assinada, TTL 60s; tenant via `getDocumentById` antes de assinar) + REST `GET /api/v1/documents/{id}/download`                                                                                                                                                                                                                                                                                                  |
| Planos / Billing (Stripe)     | `actions/platform/billing.ts`                | startProCheckoutAction (Checkout hospedado, `owner`-only, trial 7d), openBillingPortalAction (Portal hospedado — cartão/fatura/cancelamento, exige customer existente) — **sem REST mirror** (redirect de navegador, não é fluxo Postman-testável; webhook `/api/webhooks/stripe` sincroniza `orgs.plan`); vazio `STRIPE_SECRET_KEY` ⇒ `503 BILLING_UNAVAILABLE` gracioso, nunca crash                                        |
| Pastas (GED)                  | `db/repositories/folders.ts`                 | createFolder, renameFolder, listFolderTree (sem Server Action própria ainda) + REST `/api/v1/folders/**` (irmã duplicada → `DUPLICATE`; pai inválido → `FK_NOT_FOUND`)                                                                                                                                                                                                                                                        |
| Metodologia de Risco          | `actions/pgr/risk-methodology.ts`            | get (config ou padrão), save (upsert) + `GET`/`PUT /api/v1/risk-methodology`                                                                                                                                                                                                                                                                                                                                                  |
| Fila de análise do GES        | `actions/pgr/risk-analysis-queue.ts`         | `getGesAnalysisQueueAction` (fila do mais antigo ao mais novo + cota de IA) + REST `GET /api/v1/ges/{id}/analysis-queue`                                                                                                                                                                                                                                                                                                      |
| Sugestão de riscos (IA)       | `actions/pgr/ai-risk-suggestion.ts`          | suggest (LLM, não persiste), fill (1 risco completo, não persiste), accept (grava rascunhos) + REST `POST /api/v1/ges/{id}/risk-suggestions(/accept)` e `POST /api/v1/ges/{id}/risk-fill`                                                                                                                                                                                                                                     |
| CAEPI (consulta de CA)        | `actions/epi/lookup-ca.ts`                   | `lookupCa` (Server Action, só sessão) + `GET /api/integrations/caepi/{ca}`                                                                                                                                                                                                                                                                                                                                                    |
| Catálogo de EPI               | `actions/pgr/epi-catalog.ts`                 | list, get, create, update, delete (em uso → `409 IN_USE`), dependents + REST `/api/v1/epi-catalog/**` (FK composta categoria+tipo → `422 FK_NOT_FOUND`)                                                                                                                                                                                                                                                                       |
| Entrega de EPI                | `actions/pgr/epi-deliveries.ts`              | create (baixa transacional), list, get, delete (guard), signManual, returnItem + REST `/api/v1/epi-deliveries/**`                                                                                                                                                                                                                                                                                                             |
| Ficha de EPI                  | `actions/pgr/epi-record.ts`                  | `getEmployeeEpiRecordAction` (read-only) + REST `GET /api/v1/employees/{id}/epi-record`                                                                                                                                                                                                                                                                                                                                       |
| Treinamento (catálogo)        | `actions/pgr/training-catalog.ts`            | list, options, get, create, update, delete, dependents + REST `/api/v1/training-catalog/**`                                                                                                                                                                                                                                                                                                                                   |
| Realização de treinamento     | `actions/pgr/training-records.ts`            | list (por funcionário), get, create (`valid_until` via D1 no servidor), delete + vencimento (`listTrainingExpiry`, `getTrainingDueSummary`) + REST `/api/v1/training-records/**`                                                                                                                                                                                                                                              |
| Fator de risco psicossocial   | `actions/psychosocial/risk-factors.ts`       | list (`?search=`/`?level=`, GES via JOIN), get, create (código `PS-07` server-side + `assertGesInTenant`), update, delete + REST `/api/v1/psychosocial-risk-factors/**`                                                                                                                                                                                                                                                       |
| Obrigatórios por função       | `actions/pgr/job-role-required-trainings.ts` | list, add (idempotente), remove + conformidade (`getEmployeeCompliance`, `listNonCompliance`) + REST `/api/v1/job-role-required-trainings/**`                                                                                                                                                                                                                                                                                 |
| Ordem de Serviço (023)        | `actions/safety/service-orders.ts`           | list, get, create, update, delete + REST `/api/v1/service-orders/**` (número server-side; itens na mesma tx; itens imutáveis se assinada)                                                                                                                                                                                                                                                                                     |
| OS · Assinatura (023)         | `actions/safety/service-order-signature.ts`  | create (payload server-side; `publicUrl`/QR só na criação), get (estado derivado) + REST `/api/v1/service-orders/{id}/signature` (cota compartilhada 402)                                                                                                                                                                                                                                                                     |
| Incidentes/Acidentes (023)    | `actions/safety/accidents.ts`                | list, get, create, update, delete, setStatus (incident-lifecycle) + REST `/api/v1/incidents/**` (dado de saúde P0; `client`→403; CAT interno, sem S-2210)                                                                                                                                                                                                                                                                     |
| Planos de Ação 5W2H (023)     | `actions/safety/action-plans.ts`             | list, get, create, update, setStatus, delete + REST `/api/v1/action-plans/**` (origem `risk\|incident\|control_measure\|medical_communication`→422; overdue derivado; física só `planned`, senão `409 IN_USE`)                                                                                                                                                                                                                |
| Auditorias de Risco (023)     | `actions/safety/risk-audits.ts`              | list, get, create, setStatus, suggestActionPlan (IA) + REST `/api/v1/risk-audits/**` (uma ativa/origem→409; `suggest-action-plan` allowlist não-PII, `kind=action_plan_suggestion`)                                                                                                                                                                                                                                           |

---

## Contrato de retorno — `ActionResult<T>`

Local: `src/shared/server/result.ts`. **Todas as actions de CRUD** retornam este envelope;
nenhuma exceção crua chega à UI.

```ts
type ActionError = {
  code: string; // ver tabela abaixo
  message: string; // mensagem curta exibível
  fields?: Record<string, string>; // erros por campo (origem zod)
};

type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ActionError };
```

> A `meAction` é anterior a este contrato e usa um envelope próprio (ver seção Sessão).

### Códigos de erro (canônicos)

Mapeados por `toActionError` (`src/shared/server/action-error.ts`). Erro inesperado é
**relançado** (nunca silenciado), caindo no error boundary do Next.

| code                         | Origem                                       | HTTP equiv. | Quando                                                                                                                                       |
| ---------------------------- | -------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION`                 | `ZodError` (com `fields`); CHECK `23514`     | 422         | Entrada inválida                                                                                                                             |
| `DUPLICATE`                  | UNIQUE `23505`                               | 409         | CNPJ/CPF/título/vínculo duplicado no escritório                                                                                              |
| `FK_NOT_FOUND`               | FK `23503`; referência fora do tenant        | 422         | Empresa/obra/GES/função inexistente no escritório                                                                                            |
| `FORBIDDEN`                  | papel `client`                               | 403         | Membro não-equipe tentou operar                                                                                                              |
| `NOT_FOUND`                  | `getById` → `null`                           | 404         | Registro inexistente no escritório (inclui cross-tenant)                                                                                     |
| `NO_TENANT_CONTEXT`          | sem escritório ativo                         | 403         | Sessão sem tenant resolvido                                                                                                                  |
| `INSUFFICIENT_STOCK`         | `InsufficientStockError` (repositório)       | 422         | Saída/entrega maior que o saldo disponível (rollback total)                                                                                  |
| `ALREADY_SIGNED`             | `AlreadySignedError` (repositório)           | 409         | Assinar entrega que já saiu de `pending` (one-shot)                                                                                          |
| `ALREADY_RETURNED`           | `AlreadyReturnedError` (repositório)         | 409         | Devolver item de entrega já devolvido (saldo intacto)                                                                                        |
| `DOCUMENT_VERSION_READ_ONLY` | `DocumentVersionReadOnlyError` (repositório) | 409         | Editar metadados de versão de documento que não é a vigente (#56)                                                                            |
| `TOKEN_INVALID`              | `TokenInvalidError` (rota pública)           | 404         | Token de assinatura ausente/adulterado/inexistente                                                                                           |
| `TOKEN_EXPIRED`              | `TokenExpiredError` (rota pública)           | 410         | Token com HMAC válido porém além do TTL de 72h                                                                                               |
| `IN_USE`                     | `EntityInUseError` (repositório)             | 409         | Excluir item de catálogo com dependentes (pré-check + RESTRICT backstop)                                                                     |
| `QUOTA_EXCEEDED`             | `QuotaExceededError` (cota do plano)         | 402         | Cota mensal do plano `free` esgotada (sugestão IA; assinatura — contador compartilhado por tenant/mês)                                       |
| `BILLING_UNAVAILABLE`        | `BillingUnavailableError`                    | 503         | Provedor de pagamento (Stripe) não configurado neste ambiente — degradação graciosa, nunca crash                                             |
| `EXPORT_UNAVAILABLE`         | `ExportUnavailableError`                     | 503         | Storage indisponível ao montar o pacote de guarda; nenhum pacote é gerado e a tentativa fica registrada                                      |
| `DISCARD_BLOCKED`            | `DiscardBlockedError`                        | 409         | Trava de descarte: sem política de guarda aprovada ou com prazo de guarda correndo (nenhuma rota expõe descarte hoje)                        |
| `PAYMENT_REQUIRED`           | `PaymentRequiredError`                       | 402         | Serviço avulso sem pedido pago para a empresa consultada (NOB-117); pedido de outra empresa não autoriza esta                                |
| `EMISSION_BLOCKED`           | `EmissionBlockedError`                       | 402         | Emissão final/arquivamento do PGR de empresa em período de teste (ativo ou expirado) sem direito pago de PGR; a prévia segue livre (NOB-118) |
| `ESOCIAL_NOT_CONTRACTED`     | `EsocialNotContractedError`                  | 409         | Envio de lote ou retorno do eSocial sem transmissão contratada (sem certificado nem webservice); nada é gravado (revisão F9)                 |
| `AI_SUGGESTION_NOT_ALLOWED`  | `AiSuggestionNotAllowedError`                | 422         | Sugestão por IA para origem que não vai à IA (incidente/acidente, medida de controle, Medicina); sem LLM nem cota (revisão F12R)             |

### Rótulos de estado na REST (legado)

Alguns recursos devolvem, além do estado em inglês, um rótulo pronto em PT-BR: `signatureLabel`
(ordens de serviço: "Pendente"/"Enviada"/"Assinada"; entregas de EPI e ficha de EPI: "Pendente de
assinatura"/"Assinada (…)") e `statusLabel` (controle de formulário e outros cadastros). Esses
rótulos são **legado**, mantidos por **compatibilidade** com quem já consome a API: o contrato não
muda. Desde a F8 · P6 a UI **não** os lê; ela deriva o estado do campo cru (`signatureState`,
`signatureStatus`, `status`) com o vocabulário único de
`src/shared/domains/documents/lifecycle.ts` ("Aguardando assinatura", "Disponível", "Entregue",
"Histórico · arquivado"…). Por isso o rótulo da REST pode diferir do que a tela mostra; para
exibir, use o campo cru e o mesmo vocabulário.

**`lifecycleState` (§16, decisão aprovada; mudança aditiva).** Os rótulos legados **ficam**; ao
lado deles, as respostas abaixo trazem `lifecycleState: { state, reason, label }`, montado por
`toLifecycleState` do `lifecycle.ts`: `state` ∈ `draft|preview|checking|awaiting_approval|
awaiting_signature|signed|available|delivered|superseded|history|unverified`; `reason`
(`archived|cancelled|expired|voided`) só em `history`, senão `null`; `label` = o texto da tela.

| Resposta                                                        | Mapeador                |
| --------------------------------------------------------------- | ----------------------- |
| `GET /epi-deliveries` (cada linha) · `GET /epi-deliveries/{id}` | `epiDeliveryLifecycle`  |
| `GET /employees/{id}/epi-record` (cada linha)                   | `epiDeliveryLifecycle`  |
| `GET /form-controls` (cada linha)                               | `formControlLifecycle`  |
| `GET /service-orders` (cada linha) · `GET /service-orders/{id}` | `serviceOrderLifecycle` |

Nas ordens de serviço o estado vem da **última** solicitação de assinatura (a mesma de
`signatureState`/`signatureLabel`, lida na mesma consulta do detalhe): sem solicitação →
`draft` ("Rascunho"); pendente e no prazo → `awaiting_signature`; assinada → `available`
("Disponível"); link expirado ou cancelado → `draft` (gere outro). `signatureLabel` continua igual.

### Dashboard: pendências unificadas (§17)

`GET /dashboard/summary` (e a Server Action e o relatório "Resumo da organização") lê as
pendências **dos mesmos provedores da tela Pendências** (`GET /pending-items` → `providers[]`),
com o **mesmo plano por papel e área da sessão** e as mesmas consultas (um comando só, na
transação do dashboard). Para o mesmo tenant e o mesmo ator, o número do card é o da tela:

| Campo de `pending`                      | Provedor                                            |
| --------------------------------------- | --------------------------------------------------- |
| `pgrsExpired`                           | `pgr_validity.overdue` (PGR vigente vencido)        |
| `controlsOverdue`                       | `controls_overdue.count`                            |
| `episLowStock`                          | `epi_low_stock.count`                               |
| `trainingsExpired` · `trainingsDueSoon` | `trainings_validity`: `overdue` · `count − overdue` |
| `episCaExpired` · `episCaDueSoon`       | `epi_ca_validity`: `overdue` · `count − overdue`    |
| `episPendingReturn`                     | total de `/epi-returns` (sem provedor, ver abaixo)  |

`episPendingReturn` não é provedor das Pendências de propósito (EPI entregue e não devolvido é
EPI em uso, sem prazo — revisão P9 · P2-1); o card bate com o total da tela de destino,
`/epi-returns` (mesma contagem, com join em `employees`: o colaborador só conta as empresas do
escopo dele), e só é contado para quem vê a Segurança.

**Mudança de tipo (não aditiva).** Cada campo de `pending` passa de `number` a `number | null`:
o tipo **alarga** e pode quebrar cliente estrito que trate o campo como número (soma, comparação,
`toFixed`). Motivo: antes, um colaborador sem a área de Segurança (ex.: só da Saúde) recebia os
números da Segurança do escritório inteiro, fora do acesso dele; devolver `0` seria afirmar
"nada pendente" sem ter lido. Agora `null` = não contado para esta sessão (fora do acesso ou não
verificado). Clientes devem tratar `null` como "sem informação" (a UI mostra "—" ou oculta o
item). Campo novo `pendingUnverified: boolean` (este sim aditivo): as áreas do colaborador não
puderam ser lidas, então as pendências vêm `null` e nada indica "tudo em dia". O colaborador
conta só o que vê (RLS de ator). Os KPIs são os mesmos fatos `registry` da Trilha.

### Corpo JSON malformado (toda rota REST)

O `restHandler` lê o corpo pelo `readJsonBody`: JSON malformado em qualquer `POST`/`PUT`/`PATCH`
de `/api/v1/**` → `422 VALIDATION` ("Corpo JSON inválido."), nunca `500` (§16 F7, Q-07
generalizado; antes, 93 rotas liam `req.json()` cru). Corpo vazio também é `422` nas rotas que
exigem corpo. Exceção de contrato: `POST /pgr/{id}/signature` e `POST /service-orders/{id}/signature`
continuam aceitando ir **sem corpo** (vazio = `{}`, só `ttlSeconds?` é opcional), mas JSON
malformado nelas também é `422` (`readOptionalJsonBody`; antes era ignorado). Rotas multipart
(`formData()`) não passam pelo leitor de JSON. Teste:
`__tests__/integration/shared/api/malformed-json.test.ts`.

## Pré-condições comuns (toda action de CRUD)

Encapsuladas em `officeAction(operation, fn, { audit? })` (`src/shared/server/office-action.ts`):

1. **Gate de papel** (`requireOfficeStaff`): apenas `owner`/`collaborator`; papel `client` →
   `FORBIDDEN`. Vale para leitura e escrita.
2. **Tenant da sessão**: `tenantId` vem de `requireTenantContext()`, **nunca** de input do
   cliente. Todo acesso roda em `withOrg(tenantId, …)` + RLS backstop por `org_id`.
3. **Validação**: escrita faz `schema.parse(input)` (zod) antes do repositório → falha vira
   `VALIDATION` com `fields`.
4. **Auditoria**: escritas emitem evento de fronteira sem PII; leituras não emitem em sucesso.
5. **Revalidação**: mutações chamam `revalidatePath` da(s) rota(s) afetada(s).

## Paginação

`src/shared/pagination.ts`. Entrada `{ page?, pageSize? }` (default `pageSize = 20`, clamp a
`PAGE_SIZE_MAX = 100`, `page >= 1`; inválidos caem nos defaults). Listas retornam
`Paginated<T> = { rows: T[]; total: number }`.

---

## Sessão / Identidade — `actions/me.ts`

| Action     | Entrada | Retorno                                                                                    |
| ---------- | ------- | ------------------------------------------------------------------------------------------ |
| `meAction` | —       | `{ ok: true; userId; orgId }` \| `{ ok: false; error: "UNAUTHORIZED" \| "NO_ACTIVE_ORG" }` |

Resolve o usuário autenticado e a org ativa da sessão (Clerk). Envelope próprio (não
`ActionResult`).

## Empresa — `actions/pgr/companies.ts`

**Validação cadastral (NOB-102):** CNPJ permanece opcional para preservar os
cadastros atuais. Quando informado, aceita os 14 caracteres numéricos ou
alfanuméricos (12 posições A–Z/0–9 e dois DVs numéricos), com máscara opcional;
normaliza letras ASCII para maiúsculas e valida o DV pelo algoritmo da Receita.
Formato/checksum inválido → `422 VALIDATION`, com erro no campo. Duplicidade no
mesmo escritório, inclusive após normalização ou envio concorrente, →
`409 DUPLICATE` e `fields.cnpj`. O mesmo CNPJ pode existir em outro escritório.
JSON malformado em POST/PUT de empresas ou funcionários → `422 VALIDATION`.
Funcionários continuam exigindo empresa do tenant e GES/função coerentes; CPF
mantém a unicidade por escritório já existente. Autofill externo é auxiliar:
falha de consulta não impede preenchimento manual nem confirma cadastro oficial.

**Inscrição da empresa: CNPJ ou CAEPF (NOB-110 F6c1, NR-7 7.5.19.1 a).** Campos novos
`registrationType` (`cnpj` padrão | `caepf`), `caepf` (14 dígitos, máscara opcional) e
`employerCpf` (CPF do empregador pessoa física, com DV; só com `caepf`). Empregador pessoa
física escolhe `caepf` e informa o CAEPF: o ASO e a conferência do PCMSO deixam de exigir CNPJ.
Só o formato do CAEPF é conferido (o DV do CAEPF não tem algoritmo conferido: a conferir).
CAEPF escolhido sem número, formato inválido, `employerCpf` com CNPJ → `422`; CAEPF repetido no
escritório → `409 DUPLICATE` com `fields.caepf` (`uq_companies_org_caepf`); CHECK
`ck_companies_registration` no banco. Voltar para CNPJ apaga o `employerCpf` (minimização) e
mantém o CAEPF guardado. `registrationType` omitido: no POST vale CNPJ; no **PUT a inscrição atual
fica como está** (tipo, CAEPF e CPF do empregador) — cliente que só manda o CNPJ não rebaixa a
empresa com CAEPF. `caepf` ou `employerCpf` sem `registrationType` → `422` (nunca ignorados). CNO fica fora (decisão pendente). Migration `0120_empresa_inscricao_caepf`.

**Cadastros comuns (NOB-99):** PGR e Medicina reutilizam a mesma empresa e os
mesmos funcionários do tenant. `GET /api/v1/companies?module=pgr|medicine` e
`GET /api/v1/employees?module=pgr|medicine` filtram por serviço habilitado sem
duplicar registros. O parâmetro opcional é validado (valor desconhecido → 422).
Sem `module`, as consultas comuns mantêm o comportamento existente. O filtro
não substitui o gate de papel, a validação de referências nem as policies de RLS.
`listCompanyOptionsAction(module?)` oferece o mesmo contrato aos formulários.

| Action                       | Entrada                                          | Retorno (`data`)                              |
| ---------------------------- | ------------------------------------------------ | --------------------------------------------- |
| `listCompaniesAction`        | `{ search?, state?, status?, page?, pageSize? }` | `{ rows: CompanyListItem[]; total }`          |
| `listCompanyOptionsAction`   | —                                                | `CompanyOption[]` (id, razaoSocial, endereço) |
| `getCompanyAction`           | `id`                                             | `Company` (null → `NOT_FOUND`)                |
| `createCompanyAction`        | `CompanyCreateInput`                             | `Company` (CNPJ dup → `DUPLICATE`)            |
| `updateCompanyAction`        | `id, CompanyInput`                               | `Company`                                     |
| `deleteCompanyAction`        | `id`                                             | `{ id }` (cascata pelo banco)                 |
| `getCompanyDependentsAction` | `id`                                             | `{ workUnits, ges, jobRoles, employees }`     |

**`CompanyInput`**: `razaoSocial*`, `riskGrade*` (1–4), `cnpj?` (14 díg. se preenchido),
`nomeFantasia?`, `phone?`, `email?`, `cnae?`, `mainActivity?`, `status` (`active|pending|inactive`,
default `active`), `taxClassification?` (código eSocial S-1000 `classTrib`, texto livre), `logoPath?`,
`zipCode? street? number? complement? district? city? state?`. **`CompanyListItem`** inclui `status` +
contagens derivadas `employeeCount`/`gesCount` (COUNT por tenant, sem coluna). Filtros do GET:
`?search=` (razão social/CNPJ), `?state=` (UF), `?status=`. Certificado digital A1 (.pfx) do card
eSocial fica para fatia futura (credencial — exige armazenamento seguro). Migration
`0034_companies_status_esocial` (enum `company_status` + `status` + `tax_classification`).
**`CompanyListItem`**: `{ id, razaoSocial, cnpj, city, state }`.

## Unidade de Obra — `actions/pgr/work-units.ts`

| Action                        | Entrada                                              | Retorno                                              |
| ----------------------------- | ---------------------------------------------------- | ---------------------------------------------------- |
| `listWorkUnitsAction`         | `{ companyId?, status?, search?, page?, pageSize? }` | `{ rows: WorkUnitListItem[]; total }`                |
| `getWorkUnitAction`           | `id`                                                 | `WorkUnit`                                           |
| `createWorkUnitAction`        | `WorkUnitInput`                                      | `WorkUnit` (empresa fora do tenant → `FK_NOT_FOUND`) |
| `updateWorkUnitAction`        | `id, WorkUnitInput`                                  | `WorkUnit`                                           |
| `deleteWorkUnitAction`        | `id`                                                 | `{ id }`                                             |
| `getWorkUnitDependentsAction` | `id`                                                 | `{ ges }`                                            |

**`WorkUnitInput`**: `companyId*`, `name*`, `description*`, `contractNumber?`, `type?`
(`site|branch|workfront`), `status` (`active|suspended|closed`, default `active`), `startDate?`,
`expectedEndDate?` (datas ISO AAAA-MM-DD), responsável técnico (`managerName?`, `managerRole?`,
`professionalTitle?`, `professionalRegistration?`), endereço (`zipCode?…state?`). **`WorkUnitListItem`**
= `WorkUnit` + `companyName` (join). Filtros do GET: `?companyId=`, `?status=`, `?search=`
(nome/contrato/objeto). Migration `0035_work_units_type_status_dates` (2 enums + 4 colunas).

## Função (Cargo) — `actions/pgr/job-roles.ts`

| Action                       | Entrada                                                        | Retorno                                         |
| ---------------------------- | -------------------------------------------------------------- | ----------------------------------------------- |
| `listJobRolesAction`         | `{ companyId?, gesId?, isActive?, search?, page?, pageSize? }` | `{ rows: JobRoleListItem[]; total }`            |
| `getJobRoleAction`           | `id`                                                           | `JobRole`                                       |
| `createJobRoleAction`        | `JobRoleInput`                                                 | `JobRole` (título dup na empresa → `DUPLICATE`) |
| `updateJobRoleAction`        | `id, JobRoleInput`                                             | `JobRole`                                       |
| `deleteJobRoleAction`        | `id`                                                           | `{ id }`                                        |
| `getJobRoleDependentsAction` | `id`                                                           | `{ gesLinks, employees }`                       |

**`JobRoleInput`**: `companyId*`, `title*`, `cbo?`, `sector?` (texto livre, #193), `workSchedule?`,
`description?`, `isActive` (default `true`), e **GES-inline** `gesId?` + `workerCount?` (default 1) —
cria/atualiza o vínculo `ges_job_roles` de forma **aditiva** (nunca remove; a gestão M:N completa fica
em `/ges`). **`JobRoleListItem`** = `JobRole` + `gesNames` (nomes de GES agregados) + `employeeCount`
(derivados). Filtros do GET: `?companyId=`, `?gesId=` (EXISTS), `?isActive=`, `?search=`. Migration
`0037_job_roles_status_sector` (colunas `sector` + `is_active`).

## GES + vínculos — `actions/pgr/ges.ts`

| Action                         | Entrada                                                  | Retorno                                                  |
| ------------------------------ | -------------------------------------------------------- | -------------------------------------------------------- |
| `listGesAction`                | `{ companyId?, workUnitId?, search?, page?, pageSize? }` | `{ rows: GesListItem[]; total; totalWorkers }`           |
| `getGesAction`                 | `id`                                                     | `{ ges: Ges; exposedWorkers; exposed }`                  |
| `createGesAction`              | `GesInput`                                               | `Ges` (obra fora da empresa/tenant → `FK_NOT_FOUND`)     |
| `updateGesAction`              | `id, GesInput`                                           | `Ges`                                                    |
| `deleteGesAction`              | `id`                                                     | `{ id }` (cascata em vínculos; funcionários → GES nulo)  |
| `getGesDependentsAction`       | `id`                                                     | `{ jobRoleLinks, employees }`                            |
| `listGesRisksAction`           | `gesId, { page?, pageSize? }`                            | `{ rows: GesRiskItem[]; total }`                         |
| `listGesJobRolesAction`        | `gesId`                                                  | `GesJobRoleItem[]`                                       |
| `listAvailableJobRolesAction`  | `gesId`                                                  | `JobRoleOption[]` (funções da empresa não vinculadas)    |
| `addGesJobRoleAction`          | `{ gesId, jobRoleId, workerCount, workSchedule? }`       | `{ gesId }` (≤0 → `VALIDATION`; dup → `DUPLICATE`)       |
| `updateGesJobRoleAction`       | `id, gesId, { workerCount, workSchedule? }`              | `{ id }`                                                 |
| `removeGesJobRoleAction`       | `id, gesId`                                              | `{ id }`                                                 |
| `setGesExposedWorkersAction`   | `id, { informed, reason }`                               | `GesExposedWorkersDto` (ajuste; quem/quando do contexto) |
| `clearGesExposedWorkersAction` | `id`                                                     | `GesExposedWorkersDto` (volta ao calculado)              |

**`GesInput`**: `companyId*`, `workUnitId*`, `name*`, `processDescription? constructionType?
ceilingHeight? floor? roof? lighting? ventilation? otherCharacteristics?`.
**`GesListItem`**: `{ id, name, processDescription, exposedWorkers, computedExposedWorkers, exposedAdjusted,
isPreviousVersion }` — `computedExposedWorkers` é **derivado** (`SUM(worker_count)` das funções vinculadas, 0 sem
vínculos); `exposedWorkers` é o efetivo (o informado no ajuste, se houver, senão o calculado), somente leitura.
**`GesJobRoleItem`**: `{ id, jobRoleId, title, workerCount, workSchedule }`.
**`JobRoleOption`**: `{ jobRoleId, title }`.
**`GesRiskItem`**: `{ id, agentType, hazard, description, riskLevel, result, coverage }` — riscos do
GES por `created_at desc, id desc`; `result`/`riskLevel` vêm da avaliação vigente (`null` se não
avaliado) e `coverage` (`not_assessed|no_measure|incomplete|covered`) é derivada na leitura. GES de
outro escritório → `NOT_FOUND`; serviço PGR desligado na empresa → `FORBIDDEN`. REST:
`GET /api/v1/ges/{id}/risks?page=&pageSize=`.

## Cópia de GES para outra empresa (#231) — `actions/pgr/ges-copy.ts`

Cópia **independente** do GES: editar a cópia não muda a origem e vice-versa. Copia características,
funções (vínculo com `workSchedule` da origem), riscos (grupo, perigo, descrição, fontes, propagação,
tempo de exposição, lesões, código do agente), medidas (nível, aplicável, justificativa, monitoramento,
5W2H, acompanhamento e medição da eficácia), NR-17 (adequações, anotações, método e observações) e EPIs
indicados com a neutralização. **Não copia**: funcionários, medições e conclusão das avaliações de risco,
concentração/intensidade e unidade de medida, responsável, prazo, custo e status das medidas,
responsável/data/campanha da NR-17, máquinas, documentos, vínculos com PGR e histórico.

- **Avaliação de risco**: a cópia leva a avaliação **mais recente** de cada risco (`assessed_at`, depois
  `created_at`, `id`) só com critério, severidade, probabilidade, nível de risco e incerteza. Medição,
  limite, conclusão NR-09 e classificação ficam nulos. A cópia nasce **pendente de validação**
  (`pending_validation = true`); enquanto não for confirmada, ela não conta como avaliação vigente.
- **Avaliação ergonômica**: a cópia leva a avaliação ergonômica como **pendente de validação**, com os
  mesmos campos da origem.
- **Prévia** (`GET`): devolve `pendingAssessmentCount`, o número de riscos com avaliação de risco que
  entram como pendentes na cópia.
- **Versão de GES** (`createGesVersion`) não muda: copia o estado de validação da origem. Pendente continua
  pendente; confirmada continua confirmada.
- **Confirmação**: ver `POST /api/v1/risk-assessments/{id}/confirm` e
  `POST /api/v1/ergonomic-evaluations/{id}/confirm` nas seções de avaliação. Enquanto houver avaliação
  pendente, a Conferência bloqueia a emissão do PGR, com um item por avaliação e link para a confirmação.

- **Funções**: casam pelo nome na empresa de destino (sem diferenciar maiúscula, acento ou espaço
  sobrando). Existente → reaproveitada sem alteração; inexistente → criada com nome, CBO, jornada,
  descrição e setor da origem. Duas funções da origem com o mesmo nome assim comparado viram um vínculo
  só no destino, com a soma das quantidades.
- **Quantidade de trabalhadores** é informada na cópia (`workerCount` inteiro ≥ 0), nunca herdada.
  `0` significa "não levar esta função". Toda função da origem precisa vir no pedido; função faltando,
  sobrando ou repetida → `422 VALIDATION`.
- **EPI**: catálogo do escritório (sem empresa) ou da empresa de destino vai; EPI de outra empresa não
  vai e é contado em `skippedEpis`.
- **Permissão**: serviço PGR desligado na origem ou no destino → `403 FORBIDDEN`. GES de outro escritório
  → `404 NOT_FOUND`. Unidade que não pertence à empresa de destino → `422 VALIDATION` no campo `workUnitId`.
- **Com `pgrId`**: confere que o PGR é do escritório (`404`), da mesma empresa de destino (`422 VALIDATION`
  no campo `pgrId`) e que ainda pode receber vínculo (PGR assinado/publicado → `409 ALREADY_SIGNED`); então
  vincula na mesma transação. Qualquer falha desfaz tudo (nenhum GES, função ou risco fica).
- **REST**: `GET /api/v1/ges/{id}/copy?companyId=` (prévia, `200`) e `POST /api/v1/ges/{id}/copy` (cópia,
  `201`, corpo `{ companyId, workUnitId, name, jobRoles: [{ jobRoleId, workerCount }], pgrId? }`).
- **Actions**: `previewGesCopyAction(sourceId, destinationCompanyId?)` e `copyGesAction(sourceId, input)`.

## Funcionário — `actions/pgr/employees.ts`

| Action                   | Entrada                                                      | Retorno                                                  |
| ------------------------ | ------------------------------------------------------------ | -------------------------------------------------------- |
| `listEmployeesAction`    | `{ companyId?, gesId?, status?, search?, page?, pageSize? }` | `{ rows: EmployeeListItem[]; total }`                    |
| `getEmployeeAction`      | `id`                                                         | `Employee`                                               |
| `createEmployeeAction`   | `EmployeeInput`                                              | `Employee` (CPF dup → `DUPLICATE`)                       |
| `updateEmployeeAction`   | `id, EmployeeInput`                                          | `Employee`                                               |
| `deleteEmployeeAction`   | `id`                                                         | `{ id }`                                                 |
| `listGesFunctionsAction` | `gesId`                                                      | `JobRoleOption[]` (picker: só funções vinculadas ao GES) |

**`EmployeeInput`**: `companyId*`, `fullName*`, `cpf*` (11 díg.), `gesId?`, `jobRoleId?`
(exige `gesId` e vínculo existente no GES), `status?` (`active`|`on_leave`|`dismissed`, default
`active`), `sex?` (`male`|`female`|`not_informed`), `maritalStatus?`
(`single`|`married`|`divorced`|`widowed`|`stable_union`), `birthDate? admissionDate?
dismissalDate? badgeValidUntil?` (datas), `phone? email? rg? badgeNumber? registration?
bloodType? photoPath?`, endereço (`zipCode?…state?`).
**`assignmentEffectiveOn?`** (NOB-110 F6a, só no update e no `PUT`): data da troca de GES, função ou
empresa no histórico de lotação (`AAAA-MM-DD`, não futura → `422`; vazia = hoje em São Paulo). Vai
ao banco por `app.assignment_effective_on`; o gatilho grava o histórico. Funcionário com histórico de
lotação não é excluído (`IN_USE`, mesma guarda dos registros de saúde).
**`EmployeeListItem`**: `{ id, fullName, status, companyName, gesName, jobRoleTitle, serviceOrderCount }`
(`jobRoleTitle` = função por join; `serviceOrderCount` = nº de OS do funcionário, derivado por COUNT,
sem coluna). Zero migration.

## Categoria — `actions/pgr/categories.ts`

Catálogo de categorias de `epi`/`machine`/`supply` (Insumo, #192). Sem `/dependents` (catálogo sem FK
de entrada). REST espelho em `/api/v1/categories` (GET, POST) · `/api/v1/categories/{id}` (GET, PUT, DELETE).

| Action                 | Entrada                                           | Retorno (`data`)                            |
| ---------------------- | ------------------------------------------------- | ------------------------------------------- |
| `listCategoriesAction` | `{ search?, type?, isActive?, page?, pageSize? }` | `{ rows: CategoryListItem[]; total }`       |
| `getCategoryAction`    | `id`                                              | `Category` (null → `NOT_FOUND`)             |
| `createCategoryAction` | `CategoryInput`                                   | `Category` (nome dup no tipo → `DUPLICATE`) |
| `updateCategoryAction` | `id, CategoryInput`                               | `Category`                                  |
| `deleteCategoryAction` | `id`                                              | `{ id }`                                    |

## Médico — `actions/pgr/medicos.ts`

Cadastro de profissionais de saúde — médicos (CRM) e psicólogos (CRP), da equipe ou externos (NOB-121) —
responsáveis por exames/ASO e pelo PCMSO (catálogo do escritório, isolado por tenant). `clinic` ("Empresa" na listagem) é a clínica/empregador do médico — **texto livre**, não a
empresa-cliente do tenant. Registro único por escritório, categoria, UF e texto do número (`uq_medicos_org_registration`, `UNIQUE NULLS NOT DISTINCT (org_id, profession, registration_uf, crm)` desde a 0125, NOB-121 → `DUPLICATE`). Sem `/dependents`.
Exclusão recusada → `IN_USE` (409), o cadastro deve ser inativado: **examinador de exames registrados**
(`health_exams.doctor_id`, inclusive ASO/ASO assinado do exame, ou `aso_examiner_conclusions.examiner_medico_id`
— conferido antes da exclusão; a FK `health_exams.doctor_id` passou de `SET NULL` para `NO ACTION` na 0081 e
segura também exame que a RLS esconde, ex.: empresa sem o módulo de Medicina) ou histórico de coordenação do
PCMSO (FK `RESTRICT`). Antes, excluir o médico apagava em silêncio o examinador dos exames. REST espelho em
`/api/v1/medicos` (GET, POST) · `/api/v1/medicos/{id}` (GET, PUT, DELETE).

| Action                    | Entrada                                           | Retorno (`data`)                            |
| ------------------------- | ------------------------------------------------- | ------------------------------------------- |
| `listMedicosAction`       | `{ search?, status?, clinic?, page?, pageSize? }` | `{ rows: Medico[]; total }`                 |
| `listMedicoOptionsAction` | —                                                 | `MedicoOption[]` (só `active`, id+nome+crm) |
| `listMedicoClinicsAction` | —                                                 | `string[]` (clínicas distintas do tenant)   |
| `getMedicoAction`         | `id`                                              | `Medico` (null → `NOT_FOUND`)               |
| `createMedicoAction`      | `MedicoInput`                                     | `Medico` (CRM dup → `DUPLICATE`)            |
| `updateMedicoAction`      | `id, MedicoInput`                                 | `Medico` (CRM equivalente → `DUPLICATE`)    |
| `deleteMedicoAction`      | `id`                                              | `{ id }`                                    |

**`MedicoInput`**: `{ name*, crm*, registrationUf*, profession, rqe?, affiliation, specialty?, clinic?, phone?, status }`
(`crm` = número do registro no conselho, CRM ou CRP, até 20 caracteres; `registrationUf*` = UF do conselho, sigla
válida, normalizada para maiúsculas — **obrigatória desde a migration 0060**; `profession` = `physician|psychologist`,
default `physician`; `rqe` = RQE em Medicina do Trabalho, só para `physician`; `affiliation` = `internal|external`,
default `internal`; `status` = `active|inactive`, default `active`). Registros antigos ficam com UF nula até a
próxima edição, que passa a exigi-la. Filtro de listagem por **Empresa/clínica** (`?clinic=`, valores de
`listMedicoClinicsAction` = `SELECT DISTINCT clinic` do tenant) — fiel ao mockup "Todas as Empresas";
`clinic` é texto livre (empregador do médico), não a empresa-cliente do tenant. `?status=` continua
suportado no backend/REST.

**Registro duplicado por formatação (NOB-110/NOB-112)**: além do índice bruto, criar (POST/`createMedicoAction`)
ou editar (PUT/`updateMedicoAction`) um profissional com registro **equivalente** a outro do mesmo escritório
→ `DUPLICATE` (409) com `fields.crm`. Equivalente = mesma categoria (`profession`; CRM ≠ CRP) + mesma UF (sem
diferenciar maiúsculas) + mesmo número canônico (`canonicalRegistrationNumber`: tira ponto, hífen, barra e
espaços; zeros à esquerda contam, `012345` ≠ `12345`; número com letras fica fora da conferência). UF diferente,
categoria diferente ou outro escritório **não** são duplicata. Cadastro antigo **sem UF** com o mesmo número e
categoria bloqueia um novo (mensagem pede completar a UF dele). A conferência roda na mesma transação da
gravação com `pg_advisory_xact_lock` por (escritório, categoria, UF, número canônico) — duas gravações
concorrentes: só uma passa. **Sem índice canônico** (duplicatas antigas da homologação fariam a
migration falhar): o legado não é juntado, apagado nem corrigido; editar um cadastro antigo sem mudar o registro
(número canônico, categoria, UF já informada — completar UF nula não conta como mudança) continua permitido.
Texto de registro idêntico na mesma categoria e UF (`uq_medicos_org_registration`; UF nula conta como igual) →
`DUPLICATE` com `fields.crm`; o mesmo texto em outra UF ou outra categoria é outro registro (NOB-121, 0125). **Lacuna aceita:** um
cadastro novo **sem UF** ao lado de outro com UF e o mesmo texto passa no banco (o trigger não confere sem UF, e a
chave trata UF nula como valor próprio). Só acontece por SQL direto: a Action e a REST exigem UF desde a 0060, e a
mesma situação com outra formatação do número já passava antes da 0125. Leitura operacional: `countMedicoRegistrationDuplicateGroups(orgId)` (repositório, só a contagem
de grupos, sem dado pessoal; não exposto em HTTP). **Backstop no banco (migration 0081):** o trigger
`medicos_registration_guard` (BEFORE INSERT OR UPDATE OF `crm`, `profession`, `registration_uf`; SECURITY INVOKER)
aplica a mesma regra a **gravações novas por qualquer caminho**, inclusive INSERT/UPDATE direto por SQL como
`app_runtime`: forma canônica em `public.medico_registration_canonical(text)` (mesma do TS: ponto, hífen, barra e
os espaços do `\s` do JavaScript; teste de paridade), mesma chave de `pg_advisory_xact_lock` da aplicação
(reentrante na mesma transação) e recusa `23505` com constraint `medicos_registration_equivalent` e DETAIL
`same_uf`/`missing_uf` — o repositório traduz para `DUPLICATE` com `fields.crm` e a mensagem correspondente.
Edição que não muda o registro (mesma regra de `registrationIdentityChanged`) não é conferida. **Limites:** as
duplicatas antigas continuam no banco (não há índice canônico); número com letras ou cadastro sem UF não é
conferido (como na aplicação); o owner do banco ainda pode desligar o trigger. O CRM nunca autoriza nada (NOB-158).

**`CategoryInput`**: `type*` (`epi`|`machine`|`supply`), `name*`, `note?`, `isActive` (default `true`).
Unicidade por `UNIQUE(org_id, type, name)` → duplicidade no mesmo escritório+tipo vira `DUPLICATE`; o
mesmo nome é aceito entre tipos distintos. **PUT (REST) exige corpo completo** (sem `.partial()`).
**`CategoryListItem`** = `Category` + `itemCount` (nº de itens `epi_catalog` vinculados, derivado por
COUNT, sem coluna). Filtros do GET: `?search=`, `?type=`, `?isActive=`. Migration
`0036_category_supply_status` (enum `ADD VALUE 'supply'` + coluna `is_active`).

## Coordenador do PCMSO — `actions/medicine/pcmso-coordinators.ts`

Designação do médico responsável pelo PCMSO por empresa e período (MED-02; NR-7 item 7.4.1, alínea c).
Tabela `pcmso_coordinator_assignments` (migration `0060_medical_professional_identity`): FKs compostas
`(company_id, org_id)` e `(medico_id, org_id)`, no máximo **uma designação aberta por empresa** (índice
único parcial → `DUPLICATE`), períodos sem sobreposição. **Histórico imutável**: o `app_runtime` não tem
DELETE e só altera as colunas de encerramento de uma designação **aberta** (policy de UPDATE). Escrita só pelo
`owner`, conferida no app e por policy RLS com `app.current_actor` (padrão 0056). Exige Medicina habilitada
na empresa (`FORBIDDEN`).

Regras (`domains/medicine/pcmso-coordinators.ts`): só médico ativo, com UF do CRM; sem RQE em Medicina do
Trabalho, exige `rqeExceptionReason` (exceção do NR-7 item 7.5.2: inexistência de médico do trabalho na
localidade). Trocar de coordenador encerra a designação aberta na véspera do início da nova, na mesma transação.

**Aberta × vigente (NOB-109):** designação aberta (`ends_on` nulo) não é o mesmo que designação vigente. A data de início pode ser futura (sucessor agendado) e o encerramento pode ser agendado. A conferência e a prévia do PCMSO usam o coordenador **vigente hoje** (`coordinatorInForceOn`, America/Sao_Paulo).

**Permissão = designação vigente hoje (America/Sao_Paulo); sobreposição nega.** Os atos do coordenador (decidir e aprovar o plano de exames, critérios de interpretação, relatório analítico e sua finalização, PCMSO assinado, prontuário e área clínica do afastamento como coordenador) exigem a designação **em vigor hoje** (`starts_on <= hoje` e `ends_on` nulo ou `>= hoje`, fim inclusivo), não a "aberta": encerramento agendado mantém o poder até o fim; sucessor agendado só o tem a partir do início; no dia da troca só a nova vale (a anterior termina na véspera). Duas designações em vigor no mesmo dia (só alcançável fora do app) → ninguém age (`403`/`422`), sem escolher uma. Mesma regra no app (`coordinatorInForceTodayTx`, `repositories/pcmso-coordinator-in-force.ts`) e na RLS (fragmento único `coordinatorAssignmentInForceToday`, `schema/coordinator-in-force.ts`). Vínculo aberto, identidade verificada (NOB-158), profissional ativo, associação viva e módulo seguem exigidos; owner sem identidade médica não substitui o coordenador. Quem era o coordenador na data de um documento (prévia, ASO) é conteúdo do documento, não permissão.

| Action                            | Entrada                                                                                  | Retorno (`data`)             |
| --------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------- |
| `listPcmsoCoordinatorsAction`     | `companyId`                                                                              | `CoordinatorAssignmentRow[]` |
| `designatePcmsoCoordinatorAction` | `companyId, { medicoId*, startsOn*, rqeExceptionReason?, physicalArchiveNote? }`         | `PcmsoCoordinatorAssignment` |
| `closePcmsoCoordinatorAction`     | `companyId, assignmentId, { endsOn*, endReason*, custodianNote?, physicalArchiveNote? }` | `PcmsoCoordinatorAssignment` |

REST: `GET|POST /api/v1/companies/{id}/pcmso-coordinators` · `GET|PUT /api/v1/pcmso-coordinators/{id}`
(PUT só encerra; sem DELETE). Tela: `/companies/{id}/pcmso-coordinator`.

**Transferência de prontuários (NOB-110 F6b, NR-7 7.6.1.2):** a troca abre, na mesma transação, o termo de transferência ao sucessor; o encerramento sem substituto abre o termo sem sucessor. Se o termo falhar, a troca falha (ver "Transferência de prontuários" abaixo).

---

## Vínculo profissional ↔ conta — `actions/medicine/professional-links.ts`

Dá ao profissional cadastrado uma identidade autenticada (NOB-149, critério de permissões da NOB-121). Tabela `medico_user_links` (migration `0061_medico_user_links`):

- FK composta `(medico_id, org_id)` → `medicos` (RESTRICT);
- no máximo **um vínculo aberto por profissional** e **um por conta** no escritório (índices únicos parciais → `DUPLICATE`);
- revogação com motivo, sem DELETE;
- RLS de tenant + policies restritivas: inserção só a partir de convite aceito (NOB-157, abaixo), com `linked_by` = ator; revogação só de vínculo aberto, com `revoked_by` = ator;
- `app_runtime` com UPDATE só nas colunas de revogação.

A conta precisa ser membro do escritório e o profissional precisa estar ativo (`VALIDATION`). Não há FK para `org_memberships`: a saída da conta não apaga o histórico, e a autorização exige a associação viva no uso.

**Autorização por vínculo:** `assertActorIsCompanyCoordinator(tx, ctx, companyId)` (`repositories/medico-user-links.ts`) só aceita a conta da sessão vinculada ao profissional da designação de coordenador da empresa **em vigor hoje** e única (NOB-144/NOB-109), com profissional ativo e associação viva. O papel no escritório (owner, colaborador) não substitui o vínculo. É a base para os atos do coordenador (revisão do plano de exames).

| Action                           | Entrada                          | Retorno (`data`)                                               |
| -------------------------------- | -------------------------------- | -------------------------------------------------------------- |
| `listMedicoUserLinksAction`      | `medicoId`                       | `MedicoUserLink[]`                                             |
| `inviteMedicoUserAction`         | `medicoId, { userId*, reason* }` | `InvitationView` (não cria vínculo)                            |
| `revokeMedicoUserLinkAction`     | `medicoId, linkId, { reason* }`  | `MedicoUserLink`                                               |
| `getMyProfessionalProfileAction` | —                                | `ProfessionalProfile \| null` (inclui as empresas coordenadas) |

REST: `GET /api/v1/medicos/{id}/user-links` · `PUT /api/v1/medicos/{id}/user-links/{linkId}` · `GET /api/v1/me/professional`. Tela: seção "Acesso do profissional" em `/medicos/{id}/edit`.

### Convite e aceite — NOB-157 (anti-autoconcessão clínica)

O vínculo dá acesso clínico (prontuário, atos de examinador e coordenador), e por isso não nasce mais por ato do owner sozinho. Migration `0069_medico_link_invitations`.

1. **Convite** (`medico_link_invitations`): o `owner` convida uma conta do escritório para o profissional, com motivo. Validade de 7 dias. Um convite em aberto por profissional; profissional já vinculado não recebe convite (`422`).
2. **Aceite pela própria conta convidada** (evento `accepted`):
   - só a conta convidada aceita ou recusa, com login próprio; owner e colaborador não aceitam por ela (`403`);
   - o aceite grava a declaração "sou {nome}, {registro}" do cadastro;
   - sem autovínculo, o vínculo nasce aqui, com `linked_by` = a conta e `invitation_id` preenchido.
3. **Autovínculo** (quem convida = conta convidada):
   - o aceite deixa o convite "aguardando aprovação";
   - só **outra** conta `owner` aprova (evento `approved`), e aí o vínculo nasce;
   - quem se convidou não aprova (`403`);
   - o owner legitimamente médico exerce a função depois dessa segunda aprovação.
4. **Fim do convite:** `declined` (conta convidada), `cancelled` (owner) e expiração encerram o convite sem vínculo.
5. **Banco:**
   - eventos só inclusão (um de cada tipo por convite), com a autoria conferida pela RLS;
   - a inserção em `medico_user_links` exige convite aberto, aceito pela própria conta e, no autovínculo, aprovado por outro owner;
   - um convite gera no máximo um vínculo (`uq_medico_user_links_invitation`);
   - o vínculo direto do fluxo antigo é recusado (`42501`), inclusive por SQL com o papel do app;
   - convites e eventos sem UPDATE/DELETE.

**O que a fatia não faz:**

- O aceite é uma declaração autenticada, **não verificação do conselho profissional**: não há integração com o CFM/CRM nem conferência de documento.
- Escritório com um único owner médico fica com o autovínculo pendente até haver segundo aprovador ou verificação externa (decisão de produto na NOB-157).
- Vínculos anteriores à 0069 continuam valendo e aparecem como "anteriores ao convite com aceite" na tela.

| Action                                | Entrada                                                    | Retorno (`data`)                      |
| ------------------------------------- | ---------------------------------------------------------- | ------------------------------------- |
| `listMedicoLinkInvitationsAction`     | `medicoId`                                                 | `InvitationView[]` (com `status`)     |
| `actOnMedicoLinkInvitationAction`     | `medicoId, invitationId, accept\|decline\|approve\|cancel` | `InvitationView`                      |
| `listMyProfessionalInvitationsAction` | —                                                          | convites aguardando o aceite da conta |

REST: `GET|POST /api/v1/medicos/{id}/user-link-invitations` · `POST /api/v1/medicos/{id}/user-link-invitations/{invitationId}/{accept|decline|approve|cancel}` · `GET /api/v1/me/professional-invitations`.

### Verificação independente de identidade — NOB-158, NOB-159, NOB-160

Migration `0071_professional_identity_verifications`. Provisionamento e procedimento: `docs/deploy/identity-verifier.md`.

**Regra central.** O acesso clínico (prontuário, examinador do ASO, coordenador do PCMSO, plano de exames, critérios, relatório analítico, área clínica dos afastamentos) passa a depender da função **`public.actor_clinical_medico_ids(org)`** (SECURITY INVOKER, `search_path` fixo, EXECUTE só para o `app_runtime`). Ela exige ao mesmo tempo:

- vínculo ativo da conta da sessão, profissional ativo (médico) e associação viva ao escritório;
- vínculo criado por convite (NOB-157) **ou** legado reconfirmado pela própria conta (NOB-159);
- **identidade verificada** por operador designado: não revogada, dentro da validade e com CRM/UF conferidos iguais ao cadastro atual.

Todas as policies clínicas e as checagens do servidor (`repositories/clinical-actor.ts`) usam essa função; nenhuma confia só em `medico_user_links`.

**Quem verifica.**

- Operador designado da plataforma, registrado em `identity_verifiers`. A designação não tem caminho pela aplicação: só provisionamento no banco.
- Ele usa uma conexão própria (`IDENTITY_VERIFIER_DATABASE_URL`, papel `identity_verifier`), separada do `app_runtime` e da conta de migrations.
- O banco recusa operador membro do escritório, operador verificando a própria conta, pedido que não seja da própria conta, CRM/UF divergente e checklist incompleto.
- O `app_runtime` não grava verificações nem decisões e não lê a designação.
- Sem conexão ou segredo configurados, a verificação fica indisponível e o acesso continua bloqueado.

**Fluxo.**

1. A própria conta pede a verificação. Isso exige vínculo ativo ou autovínculo aceito.
2. A tela mostra a ela um código de controle (HMAC, janela de 5 min; vale no máximo ~10 min, janela atual ou anterior — NOB-164).
3. O operador confere documentos, registro em fonte oficial e o código ao vivo, presencial ou por vídeo sem gravação.
   - Cada código conferido fica em `identity_challenge_attempts` (migration `0072`), só inclusão, sem o código. Só o operador grava e lê; o `app_runtime` não tem acesso.
   - Limites de códigos errados: 5 por pedido, no total (depois só resta recusar o pedido, e o profissional abre outro); 10 por conta do profissional em 24 h, somando pedidos e operadores; 10 por operador em 1 h. Esgotado, nem o código certo é conferido (`VALIDATION`).
   - Pedido já aprovado ou recusado não aceita conferência.
4. O operador registra método, fonte e referência (sem documento bruto). A validade é de 12 meses (decisão NOB-158): a configuração só pode encurtar, e o banco recusa mais que `verified_at + 12 meses` (`ck_identity_verifications_validity`, migration `0083`, `NOT VALID`: não revalida linhas antigas). A data de vencimento é calculada no banco (`now() + make_interval(months => n)`), com a mesma aritmética de mês do CHECK. **Validade efetiva:** na autorização (`actor_clinical_medico_ids`, usada pelo app e pelas policies clínicas, e na policy do autovínculo da NOB-160), na situação mostrada ao profissional, na renovação e na fila do operador, a verificação vale até o menor entre `expires_at` e `verified_at + 12 meses`. Assim, uma verificação anterior à 0083 com validade original de 24 ou 36 meses deixa de dar acesso 12 meses depois da conferência, sem que as datas gravadas sejam alteradas.
   - Na tela do operador, **CRM conferido** e **UF conferida** começam vazios: o cadastro aparece só como contexto ("Cadastro informa: …") e o operador digita o que encontrou na fonte oficial. Campo vazio → `VALIDATION` pelo schema da aprovação; divergente do cadastro → o banco recusa.
5. Recusa e revogação ficam em `professional_identity_review_events`, só inclusão. A revogação corta o acesso na hora.
6. **Mudança material do cadastro (NOB-162, migration `0139`).** Mudar o número do registro (CRM/CRP), a UF, a categoria profissional ou o nome do médico invalida as verificações vigentes dele: o gatilho `medicos_identity_change_invalidates` (SECURITY DEFINER, só ele grava `kind = 'invalidated'`) registra o evento com o autor da mudança. **Restaurar o valor anterior não reativa** a verificação invalidada: é preciso pedir nova verificação. Mudança só de formatação (pontuação, espaços, caixa, zeros à esquerda do número; espaços e pontuação no nome) não invalida: a comparação usa `identity_registration_key` e `identity_name_key`. A situação mostrada é `invalidated`.
7. **Operador comprometido (NOB-162).** Revogar a designação do operador bloqueia só aprovações novas; as anteriores continuam válidas até a revisão. Outro operador designado revisa (`GET …/identity-verifiers/{userId}/approvals`) e revoga em lote, com motivo e trilha (`POST …/approvals/revoke`), as aprovações ainda ativas do operador revogado. Procedimento: `docs/deploy/identity-verifier.md` §5.2.

**NOB-159.** O vínculo legado (sem convite) só dá acesso com verificação **e** a reconfirmação explícita da própria conta (`medico_link_reconfirmations`). Nenhum vínculo é alterado ou revogado pela migration.

**NOB-160.** No autovínculo do único owner médico, a verificação independente substitui a segunda aprovação. A conta conclui o vínculo (ação `complete`) só depois de verificada. A policy de inclusão do vínculo confere a mesma condição; sem verificação, a falha continua fechada.

| Action                              | Entrada                                                                                                     | Retorno                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `getMyProfessionalIdentityAction`   | —                                                                                                           | situação por cadastro, acesso clínico e código |
| `requestIdentityVerificationAction` | `{ medicoId* }`                                                                                             | pedido                                         |
| `reconfirmLegacyLinkAction`         | `linkId`                                                                                                    | reconfirmação                                  |
| `getVerificationQueueAction`        | — (master + designado)                                                                                      | pedidos em aberto e verificações vigentes      |
| `approveIdentityVerificationAction` | `{ requestId*, method*, crm*, registrationUf*, registrySource*, evidenceRef*, challengeCode*, checklist* }` | verificação                                    |
| `rejectIdentityRequestAction`       | `requestId, { reason* }`                                                                                    | decisão                                        |
| `revokeIdentityVerificationAction`  | `verificationId, { reason* }`                                                                               | decisão                                        |

REST:

- `GET /api/v1/me/professional-identity` · `POST /api/v1/me/professional-identity/requests`;
- `POST /api/v1/me/medico-links/{linkId}/reconfirm`;
- `GET|POST /api/v1/admin/identity-verifications`;
- `POST /api/v1/admin/identity-verifications/requests/{id}/reject` · `POST /api/v1/admin/identity-verifications/{id}/revoke`;
- `GET /api/v1/admin/identity-verifiers/{userId}/approvals` · `POST /api/v1/admin/identity-verifiers/{userId}/approvals/revoke` (NOB-162: revisão e revogação em lote, com motivo e trilha, das aprovações de um operador cuja designação foi revogada; a revogação do operador sozinha bloqueia só novas aprovações);
- a aprovação exige `evidenceRef` (referência de auditoria, decisão C; sem ela ou em branco → `VALIDATION` 422). No banco, `ck_identity_verifications_evidence_ref` (0125, `NOT VALID`) recusa verificação nova sem referência (23514); as anteriores sem referência ficam como estão;
- as rotas `/admin/identity-verifications(…)` exigem o mesmo gate das Server Actions: **master pela sessão Clerk real** (`requireMaster`) **e** designação no banco. A conta do operador vem da sessão de master, nunca do header `x-dev-user`; o bypass dev não substitui a sessão (sem master → `403`);
- com o bypass dev ligado, `GET /me/professional-identity` devolve `challengeCode: null`: a conta vem de headers forjáveis, e o código de controle só aparece na sessão real (`/professional-identity`);
- `POST /api/v1/medicos/{id}/user-link-invitations/{inv}/complete`.

Telas: `/professional-identity` (profissional) e `/admin-global/identity-verifications` (operador).

## Plano de exames — `actions/medicine/exam-plans.ts`

Plano de exames por grupo de exposição (NOB-150, MED-15). Migration `0062_medical_exam_plans`, com três tabelas.

- **`medical_exam_plans`:**
  - versões por empresa; status `draft` → `approved` → `superseded`;
  - um rascunho aberto e um aprovado por empresa (índices parciais → `DUPLICATE`);
  - proveniência em `based_on` (fontes e versões e, desde o lote 3, `riskIds`: o conjunto exato de riscos validados utilizáveis sobre o qual o médico decidiu), mais `rules_version` e `catalog_version`.
- **`medical_exam_plan_items`:**
  - procedimento da Tabela 27 (`CHECK ^[0-9]{4}$`; `9999` exige descrição);
  - origem `suggested` (com `rule_id`) ou `added`;
  - decisão `kept` ou `removed`; retirar e acrescentar exigem justificativa (`CHECK`);
  - periodicidade em texto, definida pelo médico.
  - **cronograma por tipo (migration `0100_clinics_and_exam_plan_types`):** `exam_types text[]` (subconjunto do enum `exam_type`, `CHECK`), `periodicity_months int` (1 a 60, obrigatório quando `periodic` está nos tipos, `CHECK`), `clinic_id` (FK composta `(clinic_id, org_id)` → `clinics`, `RESTRICT`) e `ges_id` (GES de origem do PGR interno, proveniência sem FK). `GRANT UPDATE` estendido às três colunas editáveis; a policy de UPDATE da coordenadora em rascunho é a mesma.
- **`medical_exam_plan_events`:** trilha append-only (`draft_created`, `item_decided`, `item_added`, `approved`, `superseded`, `draft_discarded`).

| Regra                                                      | App                                         | Banco (RLS e grants)                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| A equipe prepara o rascunho a partir da proposta (NOB-147) | `createDraft`                               | insert só com `status='draft'` e `prepared_by` = ator                                                                           |
| Só a coordenadora vinculada decide, acrescenta e aprova    | `assertActorIsCompanyCoordinator` (NOB-149) | `actorCoordinatesCompany`: designação vigente hoje + vínculo aberto + médico ativo + associação viva; `approved_by_user` = ator |
| Aprovado e substituído não mudam                           | `assertDraft`                               | itens só mudam com plano em rascunho; UPDATE só nas colunas de decisão e aprovação                                              |
| Nada é apagado                                             | sem rota DELETE                             | `REVOKE DELETE` nas três tabelas; eventos sem UPDATE                                                                            |

Ao aprovar, o aprovado anterior vira `superseded` na mesma transação. Para mudar um plano aprovado, prepara-se nova versão; nada é atualizado em silêncio.

**Plano preso ao conjunto de riscos validados (lote 3).** Validar ou rejeitar um risco na mesma fonte (mesmo id e versão) muda o conjunto e desatualiza o plano.

- `GET /exam-plans/{id}` devolve `basis`: `current` (mesmas fontes, versões e `riskIds` de hoje), `outdated` ou `legacy` (plano anterior ao controle, sem `riskIds`).
- **Aprovar** (sob a trava da base de riscos) só aceita rascunho `current`; `outdated`/`legacy` → `422 VALIDATION` **antes** de substituir o aprovado vigente, que fica intacto.
- **Preparar rascunho** com um rascunho aberto `outdated`/`legacy` arquiva o antigo como `superseded` **sem aprovação** (evento `draft_discarded`; na tela, "Rascunho descartado") e cria o novo; rascunho aberto `current` continua `DUPLICATE`. Se a base mudar durante a preparação → `422`. A RLS permite à equipe só esse descarte (rascunho → substituído sem nenhum dado de aprovação); o `CHECK ck_exam_plans_approval` passou a admitir substituído sem aprovação.
- Plano **aprovado legado** não é bloqueado só por isso: a conferência confere as fontes e avisa (`exam_plan_legacy_basis`).

**Aprovação presa ao ator e imutável (lote 3).** A policy `exam_plans_coordinator_transition` exige, para `approved`, `approved_by_user` = ator **e** `approved_by_medico_id` = o médico da conta verificada do ator que é o coordenador em vigor hoje da empresa (`actorMedicoCoordinatesCompany`) — aprovar em nome de outro médico → `42501`. O gatilho `medical_exam_plans_transition_guard` (SQL custom da 0081) vê a linha antiga e só admite rascunho → aprovado, aprovado → substituído **sem alterar** `approved_by_user`, `approved_by_medico_id`, `approved_at` e `approval_note`, e nada a partir de substituído; identificação e proveniência (`based_on`, versões) nunca mudam (`42501`).

| Action                                   | Entrada                                                                                                                                   | Retorno (`data`)                                                                               |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `listExamPlansAction`                    | `companyId`                                                                                                                               | `MedicalExamPlan[]` (versões)                                                                  |
| `getExamPlanAction`                      | `planId`                                                                                                                                  | plano + `items` + `events` + `canDecide` + `criticalActivities` + `previousCriticalActivities` |
| `createExamPlanDraftAction`              | `companyId`                                                                                                                               | `MedicalExamPlan` (rascunho)                                                                   |
| `decideExamPlanItemAction`               | `planId, itemId, { decision*, periodicity*, justification?, examTypes?, periodicityMonths?, clinicId? }`                                  | `MedicalExamPlanItem`                                                                          |
| `addExamPlanItemAction`                  | `planId, { exposureGroup*, jobRole?, code*, otherDescription?, periodicity*, justification*, examTypes?, periodicityMonths?, clinicId? }` | `MedicalExamPlanItem`                                                                          |
| `addExamPlanCriticalActivityAction`      | `planId, { exposureGroup*, jobRole?, activityCode* }`                                                                                     | `MedicalExamPlanCriticalActivity`                                                              |
| `removeExamPlanCriticalActivityAction`   | `planId, activityId`                                                                                                                      | `MedicalExamPlanCriticalActivity` (a linha retirada)                                           |
| `copyPreviousCriticalActivitiesAction`   | `planId`                                                                                                                                  | `{ companyId, copied: MedicalExamPlanCriticalActivity[] }`                                     |
| `withdrawPreviousCriticalActivityAction` | `planId, { exposureGroup*, jobRole?, activityCode*, reason* }`                                                                            | `{ exposureGroup, jobRole, activityCode, reason, companyId }`                                  |
| `approveExamPlanAction`                  | `planId, { note? }`                                                                                                                       | `MedicalExamPlan` (aprovado)                                                                   |

REST: `GET|POST /api/v1/companies/{id}/exam-plans` · `GET /api/v1/exam-plans/{id}` · `POST /api/v1/exam-plans/{id}/items` · `PUT /api/v1/exam-plans/{id}/items/{itemId}` · `POST /api/v1/exam-plans/{id}/approval` · `GET|POST /api/v1/exam-plans/{id}/critical-activities` · `DELETE /api/v1/exam-plans/{id}/critical-activities/{activityId}` · `POST /api/v1/exam-plans/{id}/critical-activities/copy-previous` · `POST /api/v1/exam-plans/{id}/critical-activities/withdrawals`. Tela: `/companies/{id}/exam-plan`.

**Atividades críticas (NOB-110, NR-7 7.5.3).** Tabela `medical_exam_plan_critical_activities` (migration `0104_aptidoes_especificas`), por versão do plano, com `exposureGroup` e `jobRole` (vazio = o grupo todo), casados com o GES e a função do trabalhador como os itens do plano. Catálogo fechado em `domains/medicine/specific-aptitudes.ts`: `height_work` (NR-35 35.4.4.1), `confined_space` (NR-33 33.5.19.2), `ionizing_radiation` (NR-7 Anexo V 5.1.1). Só a coordenadora vinculada declara ou retira, e só no rascunho (servidor e policies de INSERT/DELETE; sem UPDATE). Cada versão guarda as suas, mas a exigência não some em silêncio na versão seguinte: ao aprovar um rascunho, toda atividade crítica da versão aprovada em vigor precisa estar no rascunho ou ter sido retirada pela coordenadora com motivo (`critical_activity_withdrawn` nos eventos do plano, `reason` de 10 a 1000 caracteres); senão `422` com a lista das pendentes. A coordenadora pode "Copiar atividades críticas da versão anterior" (`critical_activities_copied`) no rascunho. `GET /exam-plans/{id}` traz `previousCriticalActivities` (no rascunho: `carried`, `withdrawn` com o motivo, ou `pending`). Mesma atividade entre versões = grupo e função (sem distinguir maiúsculas) e código. A atividade guarda `gesId` (GES de origem, quando o grupo do PGR interno é inequívoco) e casa com o trabalhador pelo id do GES; sem `gesId`, pelo nome. Plano aprovado antes desta entrega: nenhuma atividade exigida, nada preenchido nem inferido. `GET /exam-plans/{id}` traz `criticalActivities` e `criticalActivityHints`: dica que não bloqueia quando um risco do grupo menciona altura ou confinado ("verifique se há atividade crítica"). ECG, EEG e glicemia nunca são exigidos pelo sistema.

**Decisão do item é retomada sem perda (NOB-112, lote 02B).** `PUT .../items/{itemId}` grava a decisão inteira: `justification` ausente vira `null`.

**Exame repetido ao acrescentar (NOB-112).** O mesmo procedimento no mesmo grupo de exposição e função (índice único `uq_exam_plan_items_procedure`, inclusive item retirado) é recusado com `DUPLICATE` (409 no `POST .../items`) e a mensagem "Este exame já está no plano para este grupo de exposição e função…"; nada é inserido. Para mudar o item existente, use a decisão (`PUT .../items/{itemId}`). Na tela, o formulário só é limpo após o sucesso confirmado; erro e falha de rede mantêm o que foi digitado.

- A tela abre cada item com a decisão, a periodicidade e a **justificativa já registradas**. Mudar só a periodicidade reenvia a justificativa salva; apagá-la é um ato deliberado.
- Exame **acrescentado** pelo médico (`origin = 'added'`) sem justificativa → `VALIDATION` (`422`) com a mensagem "Exame acrescentado pelo médico exige justificativa…", conferida antes do `CHECK` (antes da correção, a tela só mostrava "Valor fora do permitido."). Nada é alterado.
- Retirada sem justificativa continua → `VALIDATION` no campo `justification`. Item sugerido e mantido: justificativa opcional.

### Plano por tipo de exame e clínica — questionário do médico, P2

- **Tipos de exame por item** (`examTypes`: `admissional`, `periodic`, `change_of_function`, `return_to_work`, `dismissal`; rótulo pt-BR de `change_of_function` = "Mudança de riscos ocupacionais", NR-7 7.5.6/7.5.10 — o enum não muda), **meses do periódico** (`periodicityMonths`, 1 a 60) e **clínica** (`clinicId`, clínica ativa do escritório; vazio = a definir). Nos `PUT`/`POST` de item, campo ausente = não muda; `[]`/`""`/`null` limpam. Periódico sem meses no estado resultante → `422` em `fields.periodicityMonths`; clínica de outro tenant/inexistente ou inativa → `422` em `fields.clinicId`.
- **Padrões do rascunho** (`draftItemsFromProposal`): o **exame clínico** entra como item próprio (`0295`, regra `nr7-7.5.6-exame-clinico`) em todos os tipos, com o periódico sugerido pela NR-7 7.5.8, II (12 meses para exposto; 24 só quando todos os riscos do grupo são "ausência de agente nocivo" 09.01.001) — sugestão que o coordenador confirma; complementares de regra só trazem tipos quando o texto da regra os fixa (audiometria: admissional, periódico 12 meses e demissional; espirometria: admissional e periódico 24 meses); os demais começam **vazios**. O `0295` não é complementar: fica fora das pendências de complementares do ASO, dos critérios de interpretação e da tabela de complementares por GES.
- **Aprovação bloqueada** (`422`) enquanto algum item mantido não tem tipos ou é periódico sem meses (mensagem em pt-BR com exame e grupo). Planos aprovados antes da 0100 (nulos) seguem válidos: o cronograma mostra "a definir" e a conferência do PCMSO avisa `exam_plan_types_missing` (e `exam_plan_clinics_missing` para itens sem clínica; o antigo `clinics` "inexistente" saiu).

## Clínicas — `actions/medicine/clinics.ts`

Cadastro das clínicas/locais que executam os exames do PCMSO (migration `0100`, tabela `clinics`, isolada por tenant com RLS `clinics_isolation`, `GRANT SELECT, INSERT, UPDATE, DELETE` + `set_updated_at`). Campos: `name*`, `cnpj` (opcional, validado, `UNIQUE(org_id, cnpj)` → `DUPLICATE` em `fields.cnpj`), endereço (`zipCode`, `street`, `number`, `complement`, `district`, `city`, `state`; CEP preenchido pelo ViaCEP na tela), `phone`, `email`, `contactName`, `notes`, `status` (`active|inactive`). Excluir clínica indicada em qualquer item de plano de exames (rascunho, aprovado ou substituído) → `IN_USE` (409; FK `fk_exam_plan_items_clinic` `RESTRICT` como backstop); inative o cadastro. Sem portal nem login de clínica (NOB-122 fora do escopo).

| Action                      | Entrada                                                                      | Retorno (`data`)               |
| --------------------------- | ---------------------------------------------------------------------------- | ------------------------------ |
| `listClinicsAction`         | `{ search?, status?, page?, pageSize? }`                                     | `{ rows: Clinic[]; total }`    |
| `listClinicOptionsAction`   | —                                                                            | `ClinicOption[]` (só ativas)   |
| `getClinicAction`           | `id`                                                                         | `Clinic`                       |
| `getClinicDependentsAction` | `id`                                                                         | `{ examPlanItems, examPlans }` |
| `createClinicAction`        | `{ name*, cnpj?, endereço?, phone?, email?, contactName?, notes?, status? }` | `Clinic`                       |
| `updateClinicAction`        | `id, { … }`                                                                  | `Clinic`                       |
| `deleteClinicAction`        | `id`                                                                         | `{ id }`                       |

REST: `GET|POST /api/v1/clinics` · `GET|PUT|DELETE /api/v1/clinics/{id}` · `GET /api/v1/clinics/{id}/dependents`. Telas: `/clinics`, `/clinics/new`, `/clinics/{id}/edit` (menu Medicina do Trabalho → Clínicas).

## Campanhas de saúde — `actions/medicine/health-campaigns.ts`

Plano anual de campanhas e ações de saúde **da empresa** (NOB-108; resposta do médico, P5). O calendário do Ministério da Saúde e as leis federais de campanhas são **sugestão**: nenhuma campanha é obrigação da NR-7. Cada campanha tem cinco campos obrigatórios: **tema**, **período** (`periodStart*`/`periodEnd*`), **público-alvo**, **responsável** (`responsibleName*`; `responsibleUserId` opcional, membro do escritório) e, ao ser realizada, o **registro da realização** (`performedOn` + `executionRecord`). Campos opcionais de planejamento: `objective`, `goal`, `indicator`, `notes`; da realização: `participantsCount`, `evidencePath`. **Sem dado clínico individual** (só registros agregados da ação).

**Catálogo versionado em código** (`domains/medicine/health-campaign-catalog.ts`, `HEALTH_CAMPAIGN_CATALOG_VERSION = "campanhas-ms-2026.12-1"`, fontes conferidas em 10/12/2026): 22 entradas com `code`, tema, descrição, fonte (`ms_calendar`, `federal_law`, `internal_suggestion`, `occupational_action`), referência legal, link oficial, categoria, período sugerido e público sugerido; `mandatory: false` em todas. Período `variable` (vacinação contra influenza) só vale no ano de referência da entrada (2026), como "data variável — confirme o período"; em outro ano aparece como "tema do catálogo, período definido pela empresa". Nos dois casos a sugestão exige início e fim informados. A campanha guarda `catalog_code` + `catalog_version` (ou nenhum dos dois, se for própria).

Tabelas (migration `0102_health_campaigns`):

- `company_health_campaigns` (trigger `trg_company_health_campaigns_status` repete as transições de situação; violação → SQLSTATE `23514`): enum `health_campaign_status` (`planned`, `in_progress`, `done`, `cancelled`); `reference_year` = ano do início; `UNIQUE(org_id, company_id, catalog_code, reference_year)` → `DUPLICATE` (409); `CHECK`s de período, tamanhos, código do catálogo e **`done` só com data e registro da realização**; RLS de isolamento + `RESTRICTIVE` do módulo Medicina da empresa + autoria (`created_by`/`updated_by` = `app.current_actor`) + **DELETE só de `planned`**; `GRANT SELECT, INSERT, UPDATE, DELETE` e trigger `set_updated_at`.
- `company_health_campaign_events`: histórico **só inclusão** (`created`, `updated`, `status_changed`, `deleted`, com situação anterior/nova e snapshot), sem FK para a campanha (o rastro da exclusão fica); `app_runtime` só com SELECT e INSERT.

| Action                                   | Entrada                                                                                                        | Retorno (`data`)                        |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `listHealthCampaignsAction`              | `companyId, { year?, status?, page?, pageSize? }`                                                              | `{ rows, total }` por período           |
| `getHealthCampaignAction`                | `companyId, campaignId`                                                                                        | campanha                                |
| `healthCampaignHistoryAction`            | `companyId, campaignId`                                                                                        | eventos (mais recente primeiro)         |
| `createHealthCampaignAction`             | `companyId, { theme*, periodStart*, periodEnd*, targetAudience*, responsibleName*, catalogCode?, status?, … }` | campanha                                |
| `updateHealthCampaignAction`             | `companyId, campaignId, { …mesmos campos }` (substituição completa)                                            | campanha                                |
| `recordHealthCampaignExecutionAction`    | `companyId, campaignId, { performedOn*, executionRecord*, participantsCount?, evidencePath? }`                 | campanha `done`                         |
| `deleteHealthCampaignAction`             | `companyId, campaignId`                                                                                        | `{ id }`                                |
| `healthCampaignResponsibleOptionsAction` | `companyId`                                                                                                    | `{ userId, label }[]` (equipe elegível) |
| `suggestHealthCampaignsAction`           | `companyId, { year*, responsibleName*, items*: [{ code*, periodStart?, periodEnd? }] }`                        | `{ year, created, skipped }`            |

Regras:

- **Situação** (app `422` em `fields.status` e trigger no banco): `planned` → `in_progress` | `done` | `cancelled`; `in_progress` → `done` | `cancelled` | `planned`; `cancelled` → `planned`; `done` é **final**. Cancelada não vira realizada sem voltar a planejada (ou em andamento).
- **Realizada**: o `PUT` da campanha não muda `performedOn`, `executionRecord`, `participantsCount` nem `evidencePath` (`422`); a correção é pelo `PUT …/execution`, que mantém o registro não vazio. `done` sem data ou sem registro → `422` (app e `CHECK`); data da realização futura → `422`; cancelada não recebe registro (`422`).
- **PUT = substituição completa**, e os opcionais aceitam `null` (o corpo do `GET` serve de corpo do `PUT`). Exceção explícita: `catalogCode` **ausente mantém** o vínculo atual; `catalogCode: null` (ou vazio) **desvincula** (campanha própria); um código vincula com a versão atual do catálogo (mesmo código mantém a versão de origem).
- **`responsibleUserId`** (opcional): só administrador ou colaborador do escritório sem restrição de empresa ou restrito a esta empresa (`422` em `fields.responsibleUserId`); conferido só quando muda; `null` limpa. A tela lista a equipe elegível (mesma lista da tela de equipe).
- **Filtro `year`**: campanhas cujo período cruza o ano (dezembro a janeiro aparece nos dois).
- Excluir campanha que não está `planned` → `422` (cancele em vez de excluir; RLS como backstop); outro tenant → `404`; perfil `client` → `403`; Medicina desligada na empresa → `403` e linhas invisíveis pela RLS.
- Excluir campanha **vinculada a uma ação do cronograma anual do PCMSO** → `409 IN_USE` (NOB-110 F5a; a FK também barra). Cancele a campanha ou exclua a ação (ciclo em rascunho).
- **Sugestão do catálogo**: cria campanhas `planned` com o período sugerido no ano escolhido e ignora (em `skipped`) as que a empresa já tem no ano. REST `201` quando criou alguma; `200` com `created: []` quando nada era novo.

**PCMSO (conteúdo v6).** A conferência (NOB-148) avisa `health_campaigns` (aviso, **nunca bloqueia**) quando a empresa não tem campanha não cancelada no ciclo; o antigo item "inexistente" saiu. O ciclo é o da geração: na geração, o `cycleStart` informado; na tela de conferência, o da prévia mais recente cujo ciclo contém hoje (a empresa não tem data-base cadastrada) ou, sem prévia vigente, 12 meses a partir de hoje. Também avisa `health_actions_text_outdated` ("O texto do bloco Ações de saúde foi editado antes da seção de campanhas — revise") quando o texto vigente do bloco foi gravado em modelo anterior a `pcmso-texto-2026.12-3` e ainda fala em "pendente". A prévia gerada (`PCMSO_CONTENT_SCHEMA_VERSION = 6`) traz `healthCampaigns` com **só as campanhas persistidas da empresa** que se sobrepõem ao ciclo (tema, período, público-alvo, responsável, situação e origem), renderizadas na tela de prévias e no PDF ("Campanhas de saúde do ciclo"); nunca o catálogo inteiro. O bloco de texto `health_actions` remete a essa seção; na composição v6, se o texto vigente é **exatamente** o padrão antigo (`-2`, que dizia "pendente"), entra o padrão atual — texto editado pelo médico nunca é reescrito. Prévias v1–v5 arquivadas renderizam como antes (sem a seção nem o estilo).

REST: `GET|POST /api/v1/companies/{id}/health-campaigns` · `POST /api/v1/companies/{id}/health-campaigns/suggestions` · `GET|PUT|DELETE /api/v1/companies/{id}/health-campaigns/{campaignId}` · `PUT …/{campaignId}/execution` · `GET …/{campaignId}/history` · `GET /api/v1/health-campaign-catalog`. Telas: `/companies/{id}/health-campaigns` (links na tela do PCMSO, na conferência e no painel `/medicine`).

## Cronograma nominal do PCMSO — `actions/medicine/pcmso-schedule.ts`

`buildNominalSchedule` (puro, `domains/medicine/nominal-schedule.ts`) cruza os itens mantidos do plano aprovado com os trabalhadores **ativos** da empresa. Colunas: Função + GES, Exame, Tipo, Periodicidade, Trabalhador, Mês previsto, Clínica/local.

- Casa o GES pelo **id** quando o item tem `ges_id` (PGR interno); senão pelo **nome** normalizado (PGR externo), com `matchedBy: "name"` e aviso. Item com função vale só para a mesma função (nome); sem função, para todo o GES.
- **Periódico:** último exame do trabalhador **na mesma empresa** (MED-07) + meses; sem exame, admissão + meses; sem nenhum, "a definir". Situação: `overdue` (antes de hoje), `in_cycle`, `out_of_cycle`.
- **Admissional** só para quem não tem exame na empresa (mês da admissão). Retorno, mudança de riscos e demissional: **sob demanda**, uma linha por GES/função e exame com a contagem de trabalhadores.
- Item sem tipos (plano legado) → linha "a definir"; trabalhador sem GES ou sem item no plano → linha de aviso.
- **Privacidade:** só nome e exames previstos — nenhum resultado, aptidão ou diagnóstico.

Tela `/companies/{id}/pcmso-schedule` (link na página do PCMSO): cronograma **vivo** (ciclo de 12 meses a partir de hoje), filtros por mês, GES e tipo, ordenação (mês previsto, trabalhador, Função + GES ou tipo; `?sort=` também no REST e no CSV) e "Exportar CSV" (`GET /api/v1/companies/{id}/pcmso-schedule?format=csv`, `restHandler`, só equipe do escritório).

**Conteúdo v5 da prévia do PCMSO.** `PCMSO_CONTENT_SCHEMA_VERSION = 5`: a prévia arquiva `examPlanByType` (uma tabela por tipo de exame com procedimento, periodicidade, clínica e GES/função; itens sem tipos em `toDefine`) e `schedule` (o cronograma nominal **congelado** na data da geração, com o ciclo da prévia; linhas só com as 7 colunas e a situação, sem ids). O PDF da prévia ganha as seções "Exames por tipo de exame ocupacional" e "Cronograma nominal de exames" (fonte menor, cabeçalho repetido a cada página); prévias v1–v4 renderizam sem essas seções. `buildPcmsoPdfHtml(content, { scheduleOnly: true })` imprime só o cronograma (usado nas amostras).

Com `?cycleId=` (REST e tela), o cronograma nominal usa os 12 meses de um ciclo do **cronograma anual de ações** cadastrado (mesma empresa; ciclo de outra empresa → `422`; de outro tenant → `404`). Sem ele, 12 meses a partir de hoje (NOB-110 F5a).

## Cronograma anual de ações do PCMSO — `actions/medicine/pcmso-action-schedule.ts`

Programado × realizado das ações de saúde do PCMSO (NR-7 7.5.1, 7.5.8 a 7.5.11, 7.3.2 l, 7.6.2 e 7.6.5), NOB-110 F5a. Migration **`0114_cronograma_anual_pcmso`**: `pcmso_action_cycles` (ciclo de 12 meses), `pcmso_schedule_actions` (linha 5W1H), `pcmso_schedule_events` (histórico **só inclusão**) e `pcmso_schedule_exam_targets` (metas nominais congeladas, só ids, códigos e datas). RLS `USING` + `WITH CHECK` nas quatro (isolamento, Medicina habilitada, autor = ator da sessão e equipe do escritório); eventos e metas sem `UPDATE`/`DELETE` para o `app_runtime`; gatilhos `SECURITY INVOKER` com `search_path` fixo guardam as regras que dependem do histórico (erro `23514` → `422` com a mensagem do gatilho).

- **Ciclo**: qualquer mês inicial (`startMonth` `AAAA-MM`), 12 meses; sem sobreposição com outro ciclo da empresa (`422`); mesmo mês inicial → `409`. Situações: `draft` (rascunho) → `baselined` (programação aprovada) → `closed` (encerrado). Exclusão só em rascunho (com as ações); aprovado é encerrado, nunca apagado. Escopo restrito a parte da empresa → `422` (o cronograma sairia incompleto).
- **Ações (5W1H)**: categoria, fonte do realizado (`manual`, `nominal_exams`, `on_demand_exams`, `health_campaign`, `pcmso_signature`, `analytical_report_finalization`, `analytical_report_presentation`), O quê, Quem, Como, Onde, Por quê, Quando (meses programados) e observações. Sem mês = "a definir"; exame sob demanda nunca tem mês. Campanha de outra empresa → `422 FK_NOT_FOUND`. Depois da aprovação: textos mudam (com evento `action_updated` e retrato), meses **não** (`422`; use reprogramação); ação nova entra marcada como incluída depois da aprovação.
- **Ações padrão** (`/suggestions`): revisão ou elaboração do PCMSO (mês = 12 meses após a última assinatura, se cair no ciclo), metas nominais de exames (clínico e complementar), sob demanda (retorno, mudança de riscos, demissional), uma ação por campanha não cancelada que cruza o ciclo (vacinação = imunização), relatório analítico (elaboração e apresentação). Nunca inventam mês; idempotente pela chave categoria + fonte + exame + campanha.
- **Aprovação** (`/baseline`, `{ confirm: true }`): congela as metas por trabalhador a partir do cronograma nominal **na abertura do ciclo**: fatos anteriores a min(dia seguinte à aprovação, mês inicial), trabalhadores ativos na aprovação, vencido antes do início = atrasado herdado. Grava o evento `baselined` com a base, o plano, as ações e o resumo de metas (sem nomes) e o sha256 da programação. Ações de metas nominais sem plano de exames aprovado → `422`. A tela escreve a base: "Programação de exames calculada com os registros anteriores a DD/MM/AAAA e os trabalhadores ativos em DD/MM/AAAA."
- **Registros** (`/events`, depois da aprovação): `rescheduled` (`slotMonth` original, `toMonth` dentro do ciclo, `reason`; parte do mês atual do slot; o original **nunca** é reescrito), `performed` (só fonte manual; `performedOn` não futura e `evidenceReference`), `justified` (só depois que o mês atual termina), `cancelled` (mês ou ação inteira), `note`. Anulação (`/void`, `reason`): só da última reprogramação do mês, ou de realização, justificativa, cancelamento ou nota; segunda anulação → `409`. Ciclo encerrado aceita só nota e anulação.
- **Realizado de fatos** (fontes automáticas): metas de exame casadas com exames e procedimentos registrados (não anulados; avulso conta para complementar; aproveitamento não é fato novo); campanha `done`; PCMSO assinado (revisão: nova emissão ou substituição de revisão clínica ou atualização documental); finalização e apresentação do relatório analítico. Realizado sem meta = "realizado não programado", fora do numerador.
- **Visão** (`/view`): grade de 12 meses com duas linhas por ação (programado: `P`, `P*`, `→MM/AA`, número de metas; realizado: `R`, `R!`, `A`, `E`, `C`, número), situação derivada (nunca persistida) e indicadores I1 a I9 **sempre com o denominador escrito** ("x,x % (n ÷ d, sobre …)" ou "não se aplica (…)").
- **Pendências** (`/pending`): atrasos (com e sem justificativa), metas de exame vencidas (nome, Função · GES, exame, mês previsto), retornos com exame pendente e demissionais sem exame (prazo de fato). `?format=csv` (BOM, `;`, proteção contra fórmula). Nomes só aqui e na tela.
- **Exclusões externas**: campanha vinculada a uma ação → `409 IN_USE`; funcionário com meta congelada → `409 IN_USE` (mensagem genérica de histórico de saúde).
- **Privacidade**: nenhum resultado, aptidão ou diagnóstico no cronograma; o retrato da aprovação não traz nomes.
- Erros: outro tenant → `404`; perfil `client` → `403`; Medicina desligada → `403` e linhas invisíveis pela RLS.

REST: `GET|POST /api/v1/companies/{id}/pcmso-action-cycles` · `GET|PUT|DELETE /api/v1/pcmso-action-cycles/{cycleId}` · `GET …/{cycleId}/dependents` · `POST …/{cycleId}/suggestions` · `POST …/{cycleId}/baseline` · `POST …/{cycleId}/close` · `GET …/{cycleId}/view` · `GET …/{cycleId}/pending` · `GET …/{cycleId}/history` · `GET|POST …/{cycleId}/actions` · `GET|PUT|DELETE /api/v1/pcmso-schedule-actions/{actionId}` · `GET|POST …/{actionId}/events` · `POST /api/v1/pcmso-schedule-events/{eventId}/void` · `GET /api/v1/pcmso-action-cycles/{cycleId}/pdf` (F5b, abaixo). Telas: `/companies/{id}/pcmso-action-schedule` (links na página do PCMSO, nas campanhas, no cronograma nominal e no painel `/medicine`).

### Documentos do cronograma anual — NOB-110 (F5b)

Zero migration. Três saídas, todas a partir da mesma visão da F5a (`buildActionScheduleView`) e da infraestrutura de PDF existente (Gotenberg; modelos do PCMSO e do relatório). Nada é enviado ao Ministério da Saúde nem ao eSocial.

- **PDF de acompanhamento** — `GET /api/v1/pcmso-action-cycles/{cycleId}/pdf` (`?asOf=AAAA-MM-DD`; `restHandler`, só equipe do escritório; sem Server Action, binário): `application/pdf`, anexo `cronograma-anual-AAAA-MM.pdf`, `no-store`. A4 paisagem: identificação, plano 5W1H, grade mês a mês com duas linhas por ação (programado e realizado; legenda em texto, nunca só cor), reprogramações com motivo, evidências, indicadores I1 a I9 com o denominador escrito, realizados não programados e pendências **agregadas** por tipo e mês (contagens; nenhum nome, função ou id de trabalhador). Marca "PRÉVIA" em todas as páginas e o aviso "Documento de acompanhamento gerado em DD/MM/AAAA. Não substitui o PCMSO nem o relatório analítico." Rascunho: faixa "programação não aprovada" e I1/I2 "não se aplica". Não é arquivado. Outro tenant → `404`; `client` → `403`; id inválido → `422`; Gotenberg fora → `503`. Link "Baixar PDF de acompanhamento" na tela do ciclo.
- **PCMSO conteúdo v8** (`PCMSO_CONTENT_SCHEMA_VERSION = 8`): `annualActionSchedule` ganha `source`. Com ciclo cadastrado que começa no mês da data-base do PCMSO → `registered_cycle`: só o **programado** (NR-7 7.5.4) mês a mês, com marcas de reprogramação, cancelamento e ação acrescentada, e `plan5w1h` (nova seção "Plano de ações do ciclo (5W1H)"; imunização, ações educativas e inspeções remetem a ela). Ciclo em rascunho: faixa "Programação não aprovada" e metas de exame **provisórias** (as que a aprovação congelaria hoje). Sem ciclo → `derived`: a programação derivada da v7, com aviso. A conferência só **avisa** (`annual_schedule_missing`, `annual_schedule_not_baselined`; "Não impede a prévia"). Prévias v1–v7 arquivadas renderizam como antes (teste com o SHA-256 do conteúdo e do HTML gravados antes da mudança).
- **Relatório analítico conteúdo v6** (`ANALYTICAL_REPORT_SCHEMA_VERSION = 6`): o conteúdo v5 inteiro (mesmos itens e a mesma proteção estatística) + `schedule`, o anexo **programado × realizado** no formato do Anexo IV: um bloco por ciclo que cruza o período, meses recortados ao período, fatos até min(fim do período, data da geração), duas linhas por ação, "Observação de adiamentos" com o motivo e indicadores com o denominador. Sem ciclo → `not_registered`; só rascunho → `not_baselined`; rascunho ao lado de ciclo aprovado → nota. Só agregado: nenhum trabalhador, meta, evento, evidência ou grupo. A tela mostra indicadores e adiamentos; a grade fica no PDF. Relatórios v1–v5 arquivados não mudam (SHA-256 do conteúdo e do HTML das amostras da F4 conferidos em teste).
- **Relatório analítico conteúdo v7** (`ANALYTICAL_REPORT_V7_SCHEMA_VERSION = 7`, §13 resíduos 9 e 12): o conteúdo v6 inteiro (mesma proteção estatística, NOB-154) + `registration` (CNPJ, que aceita o alfanumérico, ou CAEPF só com os dígitos quando é a inscrição escolhida; PDF imprime na identificação e no cabeçalho) + `custodyTransfers`, os termos de transferência de prontuários (NR-7 7.6.1.2) com data no período, **só data e situação** na geração (sem partes, contagens, notas ou ids). Sem termo → `none`. A retificação de uma v6 (ou anterior) gera conteúdo v7, recomposto com os dados atuais. Relatórios v1–v6 arquivados não mudam (SHA-256 do conteúdo, do HTML e do cabeçalho das amostras conferidos em teste).

## PCMSO composto (prévias) — `actions/medicine/pcmso-documents.ts`

Composição do PCMSO (NOB-151) a partir do que já foi validado e aprovado (`domains/medicine/pcmso-composition.ts`):

- empresa (razão social, CNPJ, CNAE, ramo, grau de risco, empregados);
- coordenador (NR-7 7.4.1 c; 7.5.2);
- fontes de risco com versões (7.5.1);
- por grupo de exposição: riscos validados com possíveis agravos (7.5.4 a) e exames **mantidos no plano aprovado pelo coordenador**, com a periodicidade definida por ele (7.5.4 b; NOB-150);
- exame clínico (7.5.6, 7.5.7);
- médicos examinadores;
- ciclo de planejamento de 12 meses a partir da data-base (MED-14), que não é prazo de validade normativo (a NR-7 não fixa validade do PCMSO);
- gatilhos de revisão (7.5.1, 7.5.5), troca de coordenador como atualização administrativa (MED-14) e relatório analítico anual a partir do último relatório (7.6.2, ainda pendente);
- campanhas de saúde da empresa no ciclo (conteúdo v6, NOB-108; ver "Campanhas de saúde");
- **seções pendentes**: etapas que a conferência marca como `not_available`, sem texto inventado.

**PCMSO definitivo (conteúdo v7, NOB-110).** `PCMSO_CONTENT_SCHEMA_VERSION = 7` acrescenta chaves ao conteúdo arquivado, sem mudar as da v6 (o fluxo assinado continua lendo `groups`). Construtores puros em `domains/medicine/pcmso-definitive.ts`; estrutura lida por `repositories/pcmso-structure.ts` (`withOrg` + módulo `medicine`). **Zero migration e nenhum endpoint novo**: os blocos novos usam os endpoints de texto-base (a chave é validada pelo catálogo; o CHECK de `pcmso_text_blocks.block_key` é só formato).

- `identification`: nome fantasia, endereço em uma linha e telefone da empresa (`null` = "sem dado");
- `establishments` (unidades de trabalho), `workSchedules` (jornada do vínculo GES × função, senão a da função; ausente = "sem dado") e `headcount` (previsto na estrutura do PGR × ativos no cadastro, por GES e função; as diferenças são **apontadas, nunca ajustadas**);
- `gesAnnexes`: um quadro por GES (estrutura, riscos e plano, casados pelo nome): unidade, funções, riscos validados por categoria (ordem do PGR-e; o mesmo risco em várias funções vira uma linha com as funções) com agravos, e exames do plano aprovado por tipo de exame com periodicidade. GES sem risco validado traz "Inexistência de riscos ocupacionais específicos"; sem item de plano, nenhum exame é presumido;
- `revisionHistory`: PCMSOs assinados (versão, data, natureza "Emissão" ou o tipo de substituição, motivo, signatário);
- `recordRetention`: piso de guarda de 240 meses (NR-7 7.6.1.1; Lei 13.787/2018, art. 6º), o mesmo da trava de exclusão;
- `annualActionSchedule`: meses do ciclo com os periódicos previstos por mês (atrasados fora da contagem, apontados à parte), campanhas, próximo relatório analítico (último `periodEnd` + 12 meses) e revisão como texto;
- `analyticalReportOwnership`: o relatório analítico é documento da organização, não é enviado ao Ministério da Saúde.

Blocos de texto novos (editáveis, `pcmso-texto-2026.12-4`): `introduction`, `normative_references`, `preventive_actions`, `immunization` (nenhuma vacina listada até o médico descrever), `educational_actions`, `workplace_inspections`, `final_considerations`. Os 12 blocos anteriores não mudaram de texto. Conteúdo revogado do modelo antigo (PPRA, periodicidade semestral universal, exames genéricos por função, comunicação de alterações ao RH) não entra.

Tabela `pcmso_documents` (migration `0063_pcmso_documents`):

- cada geração é uma versão **arquivada e imutável**, com conteúdo JSON e `content_sha256` (JSON com chaves ordenadas);
- RLS: a versão só nasce de um plano `approved` da mesma empresa, com `generated_by` = ator;
- `CHECK status = 'preview'`: sem assinatura médica verificável (MED-12) não há emissão oficial;
- `app_runtime` só com SELECT e INSERT.

A geração exige a conferência (NOB-148) **sem bloqueios**: inclui coordenador, riscos validados e plano aprovado sobre a fonte atual. O coordenador da prévia é o vigente na data da geração, a mesma data usada na conferência (NOB-109). Prévias já arquivadas não são recompostas. A conferência passa a bloquear quando:

- não há plano aprovado (`exam_plan`);
- o plano aprovado foi feito sobre outra fonte de riscos ou sobre outro conjunto de riscos validados — "riscos validados mudaram desde o plano" (`exam_plan_outdated`);
- e avisa quando existe nova versão em rascunho (`exam_plan_draft`) ou quando o plano aprovado é legado, sem o conjunto de riscos (`exam_plan_legacy_basis`: só as fontes são conferidas).

| Action                        | Entrada                      | Retorno (`data`)                       |
| ----------------------------- | ---------------------------- | -------------------------------------- |
| `listPcmsoDocumentsAction`    | `companyId`                  | versões sem conteúdo                   |
| `getPcmsoDocumentAction`      | `id`                         | versão com `content` e `contentSha256` |
| `generatePcmsoDocumentAction` | `companyId, { cycleStart* }` | versão arquivada (`preview`)           |

`cycleStart` é uma data de calendário real (`AAAA-MM-DD`, dia existente no mês; `2026-02-31` → `422 VALIDATION`, não `500`).

REST: `GET|POST /api/v1/companies/{id}/pcmso-documents` · `GET /api/v1/pcmso-documents/{id}`. Tela: `/companies/{id}/pcmso`.

### Texto-base, PDF da prévia e citação do relatório (conteúdo v4) — NOB-109

**Texto-base** (`domains/medicine/pcmso-text-template.ts`, versão `PCMSO_TEXT_TEMPLATE_VERSION`). Catálogo de blocos em ordem, com textos originais do sistema:

- fixos (não editáveis): objetivo (NR-7), responsabilidades da organização e do médico responsável (NR-7), referência aos critérios de interpretação (7.5.4 c), prontuário e sigilo (7.6.1; guarda de no mínimo 20 anos após o desligamento, salvo prazos maiores dos Anexos da NR-7, com os exemplos do Anexo V 4.1 e 5.4 — 7.6.1.1), relatório analítico como documento próprio, apresentado e discutido com SST e CIPA (7.6.2; 7.6.5);
- a guarda é texto genérico: o sistema **não** acrescenta frase por empresa para cancerígenos ou radiação ionizante, porque o catálogo de agentes da Tabela 24 em uso (`NOXIOUS_AGENTS`) não classifica carcinogenicidade nem radiação ionizante, e a detecção não seria confiável;
- editáveis pelo coordenador: abrangência, metodologia e base de riscos do PGR (7.5.1), diretrizes do exame clínico, planejamento das ações de saúde (aponta para a seção de campanhas, ainda pendente), primeiros socorros e encaminhamentos, revisão do programa (a frase "troca do médico responsável é atualização administrativa" é regra do sistema, sem item da NR-7).

Tabela `pcmso_text_blocks` (migration `0099_pcmso_text_blocks`): uma versão imutável por (empresa, bloco), com `body` (até 8.000 caracteres, sempre preenchido), `reverted_to_default` (adoção expressa do texto padrão: `body` guarda o texto padrão adotado e `adopted_default_sha256` o SHA-256 dele; CHECK exige o hash só na adoção), `template_version`, `authored_by_medico_id`, `authored_by_user` e `authored_at`. A vigente é a mais recente.

- Só a conta vinculada ao coordenador com designação em vigor hoje, médico com identidade verificada (`actor_clinical_medico_ids`), registra, em nome desse médico. Owner, equipe, psicólogo e médico não coordenador → `403`. A RLS repete a regra (mesma policy dos critérios de interpretação).
- `app_runtime` só com SELECT e INSERT (sem UPDATE/DELETE).
- Versão sequencial por (empresa, bloco) sob trava transacional (`pg_advisory_xact_lock`): inclusões concorrentes viram N e N+1, sem erro.
- Modelo atualizado depois da adoção (SHA-256 diferente do padrão vigente): o bloco fica `default_adopted_outdated`, o PCMSO mantém o texto **adotado** e a conferência volta a avisar até nova revisão.

| Action                        | Entrada                                                          | Retorno (`data`)                                          |
| ----------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------- |
| `listPcmsoTextBlocksAction`   | `companyId`                                                      | `{ templateVersion, canEdit, blocks }` (texto efetivo)    |
| `pcmsoTextBlockHistoryAction` | `companyId, key`                                                 | `{ key, title, defaultBody, versions }` (mais recente 1º) |
| `definePcmsoTextBlockAction`  | `companyId, { key*, body }` ou `{ key*, revertToDefault: true }` | nova versão (só o coordenador em vigor; `audit`)          |

**Composição v4** (`PCMSO_CONTENT_SCHEMA_VERSION = 4`):

- `textTemplate`: `{ version, blocks[] }`, cada bloco com `key`, `kind`, `title`, `reference`, `body`, `source` (`fixed` · `default` padrão não revisado · `default_adopted` · `default_adopted_outdated` modelo mudou desde a adoção · `edited`), `version`, `authorName` e `authoredAt`;
- `company.logo`: só o caminho do logo cadastrado (leiaute do upload do tenant); o arquivo é lido apenas ao imprimir o PDF;
- `analyticalReport`: cita só o último relatório **finalizado** pelo médico responsável e com a finalização ainda com efeito (`getLatestFinalizedAnalyticalReport`, modelo de eventos da NOB-168: finalizar → corrigir tira o efeito; finalizar de novo devolve), com `finalizedOn`. Sem nenhum, `pending` com nota. Prévias de relatório não finalizadas não são citadas. `getLatestAnalyticalReport` (qualquer prévia) continua igual para os outros usos.

Prévias v1 a v3 arquivadas não são recompostas; a tela e o PDF omitem o que elas não têm.

**Conferência.** Novos avisos (não bloqueiam a prévia): `pcmso_text_defaults` (blocos editáveis ainda no texto padrão, sem revisão do coordenador, ou com "modelo atualizado desde a adoção"; adoção do padrão vigente não conta), `analytical_report_not_finalized` (há relatório elaborado, mas nenhum finalizado) e `analytical_report_newer_not_finalized` (há relatório mais novo não finalizado; o PCMSO segue citando o último finalizado).

**PDF da prévia** (`domains/medicine/pcmso-pdf-template.ts`, `server/medicine/pcmso-pdf-core.ts`). `GET /api/v1/companies/{id}/pcmso-documents/{docId}/pdf`:

- renderizado do conteúdo **arquivado**, depois de conferir o SHA-256 (`422` se não confere), nunca dos dados atuais;
- HTML puro e escapado; capa (empresa, CNPJ, logo válido, coordenador com CRM/UF e RQE, data de emissão = `generatedAt`, ciclo), sumário, seções, tabela GES × função (riscos, exames e periodicidade), citação do relatório ou "pendente", seções pendentes e bloco de assinatura com linha em branco (nunca assinatura simulada);
- faixa e marca d'água "PRÉVIA — sem validade como PCMSO assinado"; rodapé em toda página com a faixa e "Página X de Y" (`footer.html` do Gotenberg; A4, margens no formulário);
- logo lido do storage só na impressão; caminho fora do leiaute do tenant, formato não raster ou falha → PDF sem logo.
- **v7 (PCMSO definitivo):** capa, página de identificação e controle de revisões, sumário, 29 seções numeradas, "Anexos por GES" (nova página, um anexo por GES) e "Validação e assinatura" (linha em branco do médico e linha opcional de ciência da organização). Cabeçalho em toda página (`header.html`: "PCMSO · NR-7", empresa, CNPJ, versão da prévia, data e "Página X de Y"; margem superior 0,8 pol.), rodapé com a faixa de prévia, marcadores do PDF (`generateDocumentOutline`) e sumário com o número da página: segunda passagem com as páginas lidas dos destinos nomeados do PDF da primeira (`integrations/pdf/named-destinations.ts`); se algum destino falta, fica a primeira passagem, sem número. Tabelas quebram entre páginas com o cabeçalho repetido. Prévias v1–v6 renderizam como antes (uma passagem, sem cabeçalho, mesma página).

**Relação com o PCMSO assinado (NOB-166).** O registro do assinado se liga à prévia pelo `preview_sha256` = `content_sha256` do conteúdo arquivado, não pelo hash dos bytes de um PDF. O PDF é regenerado a cada download do mesmo conteúdo arquivado; o HTML é determinístico, mas os bytes do PDF podem variar entre versões do Chromium. A semântica do fluxo assinado não mudou.

Amostras fictícias: `node --conditions=react-server --import tsx scripts/medicine/render-pcmso-samples.ts <pasta> [gotenbergUrl]`.

REST: `GET|POST /api/v1/companies/{id}/pcmso-text-blocks` · `GET /api/v1/companies/{id}/pcmso-text-blocks/{key}` · `GET /api/v1/companies/{id}/pcmso-documents/{docId}/pdf`. Telas: `/companies/{id}/pcmso-text` e o link "Baixar PDF da prévia" em cada versão arquivada de `/companies/{id}/pcmso`.

### PCMSO assinado (versão oficial) — NOB-166

> **Vigência única (lote 4, migration 0082):** por empresa há no máximo **um** PCMSO assinado vigente; nova versão (inclusive de novo ciclo) é sempre substituição. Gatilho `pcmso_signed_current_guard` (AFTER INSERT, mesma trava do app). Conflito → `DUPLICATE` (409). Legado ambíguo → `currentId: null`, aviso `signed_current_ambiguous` e nova versão bloqueada até a regularização.

O médico responsável pelo PCMSO (NR-7 7.4.1 c) responde pelo programa (7.5.4). A NR-7 **não** traz, para o PCMSO, uma exigência de assinatura documental idêntica à do ASO (7.5.19.1 g): o fluxo de assinatura e arquivo vem do requisito aprovado em MED-12. Migration `0075_pcmso_signed_documents`; core `server/medicine/pcmso-signed-core.ts`; regras puras em `domains/medicine/pcmso-signed.ts`.

- **O que vira oficial:** o PDF da **prévia mais recente** da empresa (com o mesmo hash), ligada ao **plano de exames aprovado vigente**, assinado pelo **coordenador designado vigente** (CRM/UF do cadastro).
  - Prévia antiga, de outra empresa ou de plano superado é recusada.
  - Uma versão antiga não é reescrita para parecer atual.
- **Base de riscos (NR-7 7.5.1 e 7.5.5; SEG-21):** a prévia (`content.riskBasis.sources`) e o plano aprovado (`based_on.sources`) precisam ter exatamente as **fontes de riscos vigentes** da empresa (não substituídas), com as mesmas versões. O registro é recusado, falhando fechado, quando:
  - o PGR interno de origem mudou ou ficou indisponível (impressão digital recalculada na transação);
  - os riscos validados mudaram depois da prévia (validação ou rejeição na mesma fonte);
  - os riscos validados mudaram depois da aprovação do plano (`based_on.riskIds` ≠ conjunto vigente; plano legado sem `riskIds` só é conferido pelas fontes);
  - a fonte foi substituída ou removida;
  - não há fonte conferível.
  - Nenhuma classificação clínica automática: qualquer divergência exige nova conferência, novo plano (se for o caso) e nova prévia. Não existe justificativa livre que libere o bloqueio.
  - **Concorrência:** registro de fonte, revisão técnica de risco e registro do PCMSO assinado tomam a mesma trava transacional da base de riscos da empresa (`pg_advisory_xact_lock`).
  - **Banco:** a policy de inclusão confere fontes e versões dos snapshots da prévia e do plano contra as fontes vigentes. Também confere o **resumo da base de riscos** calculado no próprio banco, que precisa ser igual ao gravado na prévia.
    - O resumo vem de `public.medical_risk_basis_digest(org, empresa)`: SECURITY INVOKER, `search_path` fixo, EXECUTE só para o `app_runtime`.
    - Ele cobre as fontes vigentes com versão, a situação de cada risco e o conteúdo atual do PGR interno de origem (data, revisão e riscos com a última avaliação).
    - A prévia grava esse resumo na geração (`pcmso_documents.risk_basis_digest`), e a policy da prévia impede forjá-lo.
    - Mudança de conteúdo do PGR sem nova versão da fonte, ou risco validado depois da prévia, é recusada também por INSERT direto (`42501`).
    - Prévias anteriores à 0075 não têm resumo e precisam ser geradas de novo.
  - Depois de registrado, se a base mudar, o vigente ganha o alerta `risk_basis_changed`.
- **Hash da prévia × hash do PDF:** `previewSha256` identifica o snapshot JSON da prévia que fundamentou o documento. `fileSha256` identifica os bytes do PDF assinado. Os dois são diferentes por natureza, e a diferença não é motivo de recusa.
- **Quem registra:**
  - `coordinator`: o próprio médico responsável, pela conta vinculada e com identidade verificada (`actor_clinical_medico_ids`, NOB-158);
  - `office_received`: a equipe do escritório arquiva o documento que o médico responsável assinou.
  - O owner não vira signatário por escolher um nome. Colaborador e coordenador de outra empresa são barrados.
- **Signatário (NOB-110):** o CRM/UF informado é conferido com o coordenador designado vigente pela forma canônica do número (só separadores `.`, `-`, `/` e espaço são ignorados; zeros à esquerda contam; UF sem diferenciar maiúsculas). É conferência de consistência: no fluxo `coordinator`, quem registra continua decidido pela conta vinculada e verificada. O documento grava o CRM/UF como estão no cadastro; CRM do cadastro com letras é recusado até a correção do cadastro. O alerta de médico responsável trocado usa a mesma conferência (reformatar o CRM não é troca).
- **Prévia nomeia quem assina:** o médico responsável impresso na prévia (`content.coordinator`, CRM/UF) precisa ser o coordenador em vigor hoje, pela mesma forma canônica. Depois de uma troca, a prévia antiga (que nomeia o anterior) é recusada (`422`: "a prévia nomeia outro médico responsável; gere nova prévia"); a policy de inclusão repete a regra (INSERT direto → `42501`). A data mínima da assinatura é o início mais recente entre a designação impressa na prévia e a vigente. Documento já registrado nessa situação ganha o alerta `preview_coordinator_mismatch`.
- **Conferência:** só **documental**:
  - `verificationKind = 'documentary'`, o único valor que o CHECK aceita;
  - `verificationReference`: relatório do validador, código da plataforma ou guarda do original físico.
  - O sistema não valida assinatura criptograficamente. O hash e o cabeçalho do PDF provam integridade, não autoria. A tela diz "conferida documentalmente (sem validação criptográfica)".
- **Datas:** a assinatura não é futura, não é anterior à prévia nem à designação do médico, e fica dentro do ciclo da prévia.
- **Versões (MED-11 e MED-14):**
  - um PCMSO assinado vigente por empresa; o novo substitui o vigente com `changeKind` e motivo;
  - tipos: `administrative` (ex.: troca do médico responsável), `documentary_update`, `clinical_revision` ou `correction`;
  - substituição só dentro da mesma empresa e tenant (FK composta);
  - cada documento é substituído no máximo uma vez;
  - registros concorrentes da mesma empresa são serializados.
- **Alertas** (derivados, sem reescrever nada): base de riscos alterada, prévia mais recente que a assinada, plano aprovado trocado, médico responsável trocado, prévia que nomeia outro médico que o signatário (`preview_coordinator_mismatch`) e ciclo encerrado.
- **Arquivo:**
  - PDF conferido pelo cabeçalho, até 25 MB;
  - SHA-256 no servidor;
  - bucket privado `documents`, caminho `{org}/pcmso-assinados/{empresa}/{id}.pdf`, que nunca sai na API;
  - URL assinada de 60 s;
  - se o registro falha, o arquivo é removido.
- **Só inclusão:** sem UPDATE ou DELETE para o `app_runtime`. O papel `identity_verifier` não tem acesso.

| Action                         | Entrada                                       | Retorno                             |
| ------------------------------ | --------------------------------------------- | ----------------------------------- |
| `listSignedPcmsosAction`       | `companyId`                                   | `{ items, currentId, warnings }`    |
| `registerSignedPcmsoAction`    | `companyId, FormData` (`file` + campos acima) | documento registrado                |
| `getSignedPcmsoDownloadAction` | `id`                                          | `{ url, expiresInSeconds, sha256 }` |

REST: `GET|POST /api/v1/companies/{id}/signed-pcmsos` (POST multipart, `201`) · `GET /api/v1/signed-pcmsos/{id}/download`. Tela: seção "PCMSO assinado (versão oficial)" em `/companies/{id}/pcmso`.

## Critérios de interpretação e condutas — `actions/medicine/interpretation-criteria.ts`

Critérios de interpretação dos achados e planejamento das condutas por exame (NOB-153, NR-7 7.5.4 c), em `domains/medicine/interpretation-criteria.ts` e `server/medicine/interpretation-criteria-core.ts`. Migration `0065_pcmso_interpretation_criteria`.

**Autoria médica.**

- O texto é do médico coordenador. O sistema não gera, não sugere e não completa texto clínico (DT-23, MED-19/20).
- Só a conta vinculada (NOB-149) ao coordenador com designação em vigor hoje (NOB-109) registra, e a versão fica em nome desse médico (`authored_by_medico_id`).
- Equipe, owner, vínculo revogado ou designação encerrada → `403`. A RLS repete a regra.

**Versões (`pcmso_interpretation_criteria`).**

- Cada registro é uma versão por procedimento (código da Tabela 27; o 9999 casa pela descrição).
- `app_runtime` só com SELECT e INSERT. A vigente é a mais recente, e as anteriores ficam no histórico.
- Critério e conduta são obrigatórios, até 5.000 caracteres.

**PCMSO.**

- A conferência deixou de marcar o item `interpretation_criteria` como etapa inexistente. Ele passa a ser aviso, com a lista dos exames do plano aprovado sem critério. Sem plano aprovado, o item não aparece.
- A composição (conteúdo v2) traz a seção `interpretation`: por exame mantido, o critério e a conduta vigentes, com autor e versão, ou "pendente de definição pelo médico coordenador".
- Prévias v1 já arquivadas continuam como estão.

| Action                                | Entrada                                                        | Retorno (`data`)                         |
| ------------------------------------- | -------------------------------------------------------------- | ---------------------------------------- |
| `listInterpretationCriteriaAction`    | `companyId`                                                    | `{ approvedPlanVersion, rows, missing }` |
| `interpretationCriteriaHistoryAction` | `companyId, code`                                              | versões, da mais recente à mais antiga   |
| `defineInterpretationCriteriaAction`  | `companyId, { code*, otherDescription?, criteria*, conduct* }` | nova versão (só o coordenador vinculado) |

REST: `GET|POST /api/v1/companies/{id}/interpretation-criteria` · `GET /api/v1/companies/{id}/interpretation-criteria/{code}`. Tela: `/companies/{id}/interpretation-criteria`.

## Relatório analítico anual — `actions/medicine/analytical-reports.ts`

Relatório analítico anual do PCMSO (NOB-154, NR-7 7.6.2 a 7.6.6), em `domains/medicine/analytical-report.ts` e `server/medicine/analytical-report-core.ts`. Migration `0066_pcmso_analytical_reports`.

**Elaboração (7.6.2).**

- Só a conta vinculada (NOB-149) ao coordenador com designação em vigor hoje (NOB-109) elabora, e a versão fica em nome desse médico.
- Owner, colaborador, cliente e vínculo revogado → `403`. A RLS repete a regra.

**Período.**

- Anual a partir do último relatório: começa no dia seguinte ao fim do anterior, vai até 12 meses e não termina no futuro.
- O primeiro relatório tem início livre.
- Período fora da regra → `422`. O contexto sugere o próximo período.

**Conteúdo, só com dados reais e consolidados** (nenhum nome, CPF, número de CAT ou resultado individual):

- a) exames clínicos com data no período, realizados nesta empresa (origem registrada ou confirmada, MED-07):
  - registros repetidos (funcionário, tipo e data) contam uma vez;
  - por tipo de exame;
  - exames sem origem comprovada ficam fora e são informados à parte;
- b) exames complementares do período por procedimento (código e descrição da Tabela 27);
- c) resultados anormais (conteúdo **v2**, `ANALYTICAL_REPORT_SCHEMA_VERSION = 2`): status **parcial** (`partial`), por procedimento, contando `altered` e `normal` pela interpretação registrada pelo médico (`health_exam_procedures.result_interpretation`), com `withoutInterpretation` (resultado disponível sem interpretação) e `resultPending` à parte: **não** são contados como normais nem como alterados. Só agregado por procedimento, sem dado individual. **Supressão de célula pequena** (`suppressSmallCell`, `SMALL_CELL_NOTE` em `items.c.suppression`): `altered` e `normal` de 1 a 2 saem como `"<3"` (zero fica `0`), por procedimento e nos totais; procedimento com menos de 3 realizados no período tem `altered` e `normal` sempre `"<3"`. É decisão de produto (LGPD; recomendação ANAMT-RQ-18), não exigência da NR-7; aplicada no conteúdo v2 sem nova versão de esquema (`altered`/`normal` passam a `number | "<3"`). Relatórios v1 arquivados seguem com "informação insuficiente" e a nota de antes **Supressão complementar (conteúdo v3, `ANALYTICAL_REPORT_SCHEMA_VERSION = 3`, NOB-110 revisão integrada A4):** sem ela, `altered` saía por subtração (10 realizados, 8 normais, 0 e 0 → alterados = 2). Agora (`protectResultTable`): procedimento com menos de 3 realizados tem as **quatro** células `"<3"`; enquanto a soma da linha (= `performed`, publicado na alínea b) determinar uma célula suprimida, a menor célula ainda publicada da linha sai `"*"` (qualquer valor; sem nenhuma, o próprio `"<3"` vira `"*"`); nos totais, coluna com alguma célula suprimida nos procedimentos sai `"*"` (ou `"<3"` com menos de 3 realizados no total). As quatro colunas passam a `number | "<3" | "*"`; teste unitário de força bruta prova que nenhuma célula suprimida é dedutível pelas somas de linhas e colunas. Relatórios v2 arquivados não mudam. **Supressão sem depender dos valores (conteúdo v4, `ANALYTICAL_REPORT_SCHEMA_VERSION = 4`, NOB-110, auditoria C-06):** na v3, a escolha da "menor célula publicada" revelava a ordem entre as células pela posição do `"*"` (10 realizados, 2 alterados, 4 normais, 4 sem interpretação → `"<3"`, `"*"`, 4, 0 só sai com alterados = 2). Na v4, procedimento com 3 ou mais realizados e `altered` ou `normal` de 1 a 2 tem **os dois** (`altered` e `normal`) como `"*"`, sempre o mesmo conjunto; `"<3"` fica só para procedimento com menos de 3 realizados (as quatro células); totais como na v3. O verificador de força bruta agora conhece o algoritmo e agrupa as entradas possíveis pela saída publicada: nenhuma célula suprimida tem valor único. Relatórios v3 arquivados não mudam;
- d) doenças relacionadas ao trabalho: o sistema não registra diagnósticos, então o item sai como **informação insuficiente** (7.6.4), nunca zero, e nada é inferido;
- e) CAT com número registrado no módulo de incidentes, não canceladas, com emissão no período, por tipo (típico, trajeto, doença ocupacional):
  - CAT sem data de emissão são informadas à parte;
  - a plataforma não emite CAT nem integra com o eSocial, e zero não comprova ausência;
- f) comparação com o relatório anterior do sistema, só de indicadores equivalentes (CAT só se os dois relatórios a tiverem):
  - com relatório anterior, a **discussão das variações é obrigatória e escrita pelo coordenador**;
  - sem anterior, o item registra que não há comparação.

**Demais itens da NR-7.**

- 7.6.3: desde a NOB-110 F6b, a troca do coordenador registra o termo de transferência de prontuários (seção "Transferência de prontuários"); o relatório ainda não lê o termo e continua declarando a transferência como não registrada nele (pré-preenchimento pendente).
- 7.6.4: campo de insuficiência preenchido pelo coordenador.
- 7.6.5: a apresentação a SST e CIPA fica como pendência explícita.
- 7.6.6: relatório simplificado (só a e b) apenas para GR 1–2 com até 25 empregados ou GR 3–4 com até 10, contados no cadastro na data da geração. Fora disso → `422`.
- 7.7.4: porte e dispensa de PCMSO não são cadastrados, então a dispensa sai como "não verificável", nunca presumida.

**Arquivo.**

- `pcmso_analytical_reports`: versão imutável com `content_sha256`, `CHECK status = 'preview'` e referência ao relatório anterior (FK composta).
- `app_runtime` só com SELECT e INSERT.

**PCMSO.**

- A conferência deixou de marcar `analytical_report` como etapa inexistente. Sem relatório elaborado, vira aviso, com link para a tela.
- A composição (conteúdo v3) referencia o último relatório (versão, período e SHA-256) ou registra a pendência.
- Documentos já arquivados não mudam.

| Action                             | Entrada                                                                                          | Retorno (`data`)                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `listAnalyticalReportsAction`      | `companyId`                                                                                      | versões sem conteúdo                                                 |
| `getAnalyticalReportAction`        | `id`                                                                                             | versão com `content` e `contentSha256`                               |
| `getAnalyticalReportContextAction` | `companyId, { periodStart, periodEnd }?`                                                         | `{ previous, suggestedPeriod, period, issues, eligibility, totals }` |
| `generateAnalyticalReportAction`   | `companyId, { periodStart*, periodEnd*, simplified?, variationDiscussion?, insufficiencyNote? }` | versão arquivada (só o coordenador vinculado)                        |

REST:

- `GET|POST /api/v1/companies/{id}/analytical-reports`;
- `GET /api/v1/companies/{id}/analytical-reports/context`;
- `GET /api/v1/analytical-reports/{id}`.

### Conteúdo v5, visualização protegida, retificação e PDF — NOB-110 (F4)

Relatório definitivo (NR-7 7.6.2 a 7.6.6), conteúdo **v5** (`domains/medicine/analytical-report-v5.ts`, proteção em `analytical-report-protection.ts`, legado em `analytical-report-legacy-view.ts`). Migration `0113_relatorio_analitico_v5`: `supersedes_report_id` + `revision_reason` (par obrigatório, 10–2000 caracteres, uma retificação por versão), `schema_version` gerada do `content` e o gatilho `pcmso_analytical_report_revision_guard` (retificação só da versão mais recente, mesmo período, mesmo anterior; senão `23514`). Arquivos v1–v4 e seus hashes não mudam.

- **Entrada da elaboração (v5):** `{ periodStart*, periodEnd*, simplified?, dimension? (ges | job_role | work_unit; padrão ges), variationDiscussion?, insufficiencyNote?, workRelatedDiseaseNote?, transferredRecords? { status, note? }, forecastEstimates? [{ examType, estimate, note? }] }`. Simplificado só se elegível (7.6.6, com datas de admissão); discussão obrigatória com relatório anterior; declaração dos prontuários obrigatória quando houve troca de coordenador no período e recusada quando não houve; acesso restrito a parte da empresa → `422`.
- **Contagem:** aptidão não é resultado; aproveitamento de exame (NR-7 7.5.17) não é nova realização; exame anulado não conta; ausência de dado é "informação insuficiente", nunca zero; todo percentual com numerador ÷ denominador escritos; previsão só pelo cronograma nominal (sob demanda sem número, salvo estimativa do médico, rotulada).
- **Efetivo:** cada número com fonte e data (cadastro na geração, início e fim do período, médio, previsto no PGR). Divergências pela mesma regra do PCMSO definitivo (`pcmsoHeadcount`), com fonte e data, sem ajustar números.
- **Proteção estatística:** `"<3"` (procedimento com menos de 3 realizados) e `"*"` (célula protegida); recorte publicado só com 5 realizados, 5 trabalhadores e efetivo 5 por grupo, os demais somam em "Demais grupos"; propagação entre grupo, procedimento e total; retificação só muda alterados/normais em 0 ou em pelo menos 3.

| Action                          | Entrada                                                                 | Retorno (`data`)                                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `getAnalyticalReportViewAction` | `id`                                                                    | `{ report, schemaVersion, content (protegido), legacyNotice, isLatest, supersededBy, presentation, finalizedAt }` |
| `reviseAnalyticalReportAction`  | `companyId, reportId, { revisionReason*, … mesma entrada sem período }` | nova versão arquivada (só o coordenador vinculado; só a versão mais recente)                                      |

REST:

- `GET /api/v1/analytical-reports/{id}/view` — visualização protegida (v2/v3 com a proteção atual e `legacyNotice`). É o que a tela e o PDF usam.
- `POST /api/v1/analytical-reports/{id}/revisions` — retificação (`201`); motivo curto, versão que não é a mais recente → `422`; quem não é o coordenador → `403`.
- `GET /api/v1/analytical-reports/{id}/pdf` — `application/pdf` (anexo, `no-store`): confere o SHA-256 do conteúdo **arquivado** antes (divergente → `422`, nada é gerado) e imprime a visualização protegida, com faixa "PRÉVIA — sem assinatura digital", situação de finalização e substituição. Gotenberg fora → `503`.
- `GET /api/v1/analytical-reports/{id}` — continua devolvendo o **original arquivado** (`content` como gravado, inclusive v2/v3 com a regra de proteção antiga), agora com `archiveNotice` explicando que a leitura de tela/PDF é a `/view`. **D8 (padrão conservador da revisão F4, decisão final do Carlos):** o original v2/v3 (proteção anterior à C-06) só é entregue à conta do médico coordenador; o restante da equipe recebe `403` e usa a `/view`. Originais v4/v5 seguem legíveis pela equipe (já protegidos). Cliente (`client`) → `403` em todas as rotas.

Sem envio ao Ministério da Saúde ou ao eSocial; sem ata, lista de presença ou assinatura simulada (D13: assinatura digital pendente).

### Finalização, apresentação e discussão — NOB-168

NR-7 7.6.5: o relatório analítico deve ser apresentado e discutido com os responsáveis por segurança e saúde no trabalho da organização, incluindo a CIPA, quando existente. Migration `0077_pcmso_report_presentation`; tabela `pcmso_analytical_report_events`, só de inclusão; core `server/medicine/analytical-report-presentation-core.ts`; regras em `domains/medicine/analytical-report-presentation.ts`.

- **Versão finalizada:** a NOB-154 só gera prévias. O evento `finalized` é feito pelo médico responsável que elaborou a versão, com conta vinculada e verificada e ainda designado. Só uma versão finalizada é apresentada; prévia sozinha não.
- **Apresentação (`presented`):** ato já realizado, com data não futura e não anterior à versão, modalidade, participantes por função (nome opcional, sem dado pessoal além disso), situação da CIPA e referência da ata.
  - Agendar, gerar ou baixar o arquivo não conta.
- **Discussão (`discussed`):** síntese agregada e medidas e encaminhamentos propostos, com responsável e prazo só quando definidos. Ficam como **propostos**, não executados. Exige apresentação vigente.
- **CIPA:**
  - `participated` exige o representante da CIPA entre os participantes;
  - `not_constituted` exige a referência da verificação (cadastro vazio não prova nada);
  - `exists_not_participated` e `unknown` impedem declarar a exigência atendida (`cipaRequirementMet = false`).
  - SESMT não é obrigatório.
- **Situação derivada:** sem relatório, não finalizada, apresentação pendente, discussão pendente, apresentação e discussão registradas. Nova versão não herda a apresentação anterior (aviso `previousVersionPresented`).
- **Correção (`voided`):** com motivo; o registro corrigido perde efeito e fica no histórico. A finalização só é corrigida pelo médico autor.
- **Cronologia (datas civis, America/Sao_Paulo):** cada apresentação guarda a finalização em que se apoia e cada discussão guarda a apresentação (`basis_id`). A apresentação não pode ser anterior ao dia da finalização e a discussão não pode ser anterior à apresentação, mesmo que o registro seja inserido depois. Corrigida a finalização (ou a apresentação), os atos que dependiam dela perdem efeito e não são reaproveitados por uma nova finalização; continuam no histórico.
- **Banco:**
  - a policy de inclusão exige ator como autor, versão exata (hash) da empresa, versão vigente (exceto correção), finalização só pelo médico autor verificado e demais registros só pela equipe do escritório;
  - o trigger `pcmso_report_event_guard` (SECURITY INVOKER, `search_path` fixo) exige que o ato de base (`basis_id`) seja a finalização vigente (apresentar) ou uma apresentação vigente com finalização vigente (discutir), data não anterior ao ato de base, nenhuma finalização dupla e correção válida;
  - sem UPDATE ou DELETE para o `app_runtime`.
- **Privacidade:** nenhum dado clínico individual; o relatório já é agregado. Não há anexos nesta fatia: a ata entra como referência textual.

| Action                         | Entrada                              | Retorno                        |
| ------------------------------ | ------------------------------------ | ------------------------------ |
| `listReportPresentationAction` | `companyId`                          | `{ current, summary, events }` |
| `registerReportEventAction`    | `companyId, reportId, { kind, ... }` | evento registrado              |
| `voidReportEventAction`        | `companyId, eventId, { reason* }`    | evento de correção             |

REST:

- `GET /api/v1/companies/{id}/analytical-report-events`;
- `POST /api/v1/analytical-reports/{id}/events` (`201`);
- `POST /api/v1/analytical-report-events/{id}/void` (`201`).

Tela: seção "Apresentação e discussão (NR-7 7.6.5)" em `/companies/{id}/analytical-report`.

Tela: `/companies/{id}/analytical-report`.

## Gestão de Saúde Ocupacional (ASO) — `actions/pgr/health-exams.ts`

Exames ocupacionais/ASO por funcionário (fatia 027). Cada exame liga-se a um **funcionário**
(`ON DELETE RESTRICT` desde a 0108, NOB-110 F2a; antes `CASCADE`) e, opcionalmente, ao **médico responsável** (FK → `medicos`,
`ON DELETE NO ACTION` desde a 0081, antes `SET NULL` — excluir o médico examinador é recusado com `IN_USE`;
o exame mantém quem examinou). O status de **validade**
(vigente/a vencer/vencido) é **derivado na leitura** de `valid_until` (nullable), via
`classifyDocumentValidity`; o badge da tela combina validade + **aptidão** (apto / apto c/ restrição /
inapto — `examBadge`). Sem `/dependents`. **`GET`** aceita `?search=` (nome do funcionário **ou**
rótulo do tipo de exame — ex.: "periód" casa exames `periodic`), `?examType=`, `?employeeId=` e
`?companyId=` (empresa **atual** do funcionário — `employees.company_id`). Desde a NOB-152 o exame
guarda também a empresa onde foi realizado (`health_exams.company_id`, MED-07), usada pelo ASO. Os filtros são **somados** ao tenant da
sessão: ID de outro tenant → lista vazia; ID malformado → `VALIDATION` (`422`), nunca lista vazia.
Janela de "a vencer": `EXAM_DUE_WINDOW_DAYS = 30` (`domains/pgr/health-exams.ts`). REST espelho em
`/api/v1/health-exams` (GET, POST) · `/api/v1/health-exams/{id}` (GET, PUT, DELETE → sempre `409`).
O `GET /{id}` traz `admissionalTiming` (NOB-110 F6a; NR-7 7.5.8 I) só no exame admissional:
`before`, `same_day`, `after` (com dias) ou `admission_unknown`. É aviso: a conferência do ASO
mostra `admissional_after_admission` (fora do conteúdo e do hash do documento) e nada bloqueia. No
cronograma nominal, só um exame **admissional** na empresa tira a linha do admissional.

### Guarda do prontuário e anulação do exame — NOB-110 F2a (migration `0108_medicina_guarda_anulacao`)

O exame é prontuário (NR-7 7.6.1 e 7.6.1.1: guarda mínima de 20 anos após o desligamento). Desde a
0108 nenhum registro de saúde se perde por cascata nem por exclusão:

- **Sem exclusão física.** `app_runtime` não tem `DELETE` em `health_exams` (SQL direto → `42501`);
  `deleteHealthExamAction` saiu e `DELETE /api/v1/health-exams/{id}` responde `409 IN_USE` com a
  orientação de anular (`404` se o exame não é visível). Complementar com resultado disponível ou
  interpretação registrada também não é excluído (gatilho `health_exam_procedures_result_guard`,
  `23503`, constraint `health_exam_procedures_in_use`, qualquer papel); o pendente continua removível.
- **FKs `RESTRICT`.** `health_exams → employees/companies`, `health_exam_procedures`,
  aptidões específicas e seus eventos `→ health_exams`, as 7 tabelas de ASO, afastamentos e
  `accidents.company_id → companies` deixaram de ser `CASCADE`. Excluir **empresa** ou
  **funcionário** com registro de saúde → `409 IN_USE` ("altere a situação para inativa/desligado"),
  pelo app, pelo REST e por SQL direto (`23503`). Sem registro de saúde a exclusão segue permitida.
  `accidents.employee_id` continua `SET NULL` (pendência).
- **Anulação auditada.** `annulHealthExamAction(id, { reason })` / `POST …/annulment` grava um
  evento em `health_record_lifecycle_events` (só inclusão: o runtime não tem UPDATE/DELETE; ator =
  usuário da sessão com vínculo no escritório, conferido na RLS) e o gatilho
  `health_record_lifecycle_apply` (`SECURITY DEFINER`, só o tenant da sessão) marca
  `annulled_at/annulled_by/annulment_reason` no exame. O exame anulado continua no banco e no
  histórico, sai das listas, do cronograma, do painel, do relatório analítico, dos retornos de
  afastamento, do programa de fadiga e das fontes de aproveitamento; não aceita edição, prévia, ASO,
  complementar, aptidão ou conclusão (`23514`, constraint `health_exam_annulled`); a conferência do
  ASO mostra o bloqueio `exam_annulled`. Os campos de anulação só mudam pelo evento (`23514`,
  `health_exam_annulment_via_event`).
- **Reativação** (`reinstateHealthExamAction` / `POST …/reinstatement`): só owner, com motivo;
  vira outro evento. **Histórico**: `listHealthExamLifecycleAction` / `GET …/lifecycle-events`.
- **Recusas da anulação** (`409 IN_USE`, também no gatilho, `23514` `health_exam_annul_blocked`):
  ASO assinado, entrega registrada, liberação externa, S-2220 que passou de rascunho, retorno de
  afastamento vinculado (desvincule antes) ou origem de aproveitamento com aceite vigente (revogue
  antes). O ASO assinado tem fluxo próprio de substituição.
- **Escritório excluído no Clerk** (`organization.deleted`): o gatilho `orgs_health_records_guard`
  recusa apagar o `orgs` que ainda tem exame, afastamento, condição crônica, registro de fadiga ou
  acidente (`23503`, HINT `orgs_health_records_retained`). O webhook responde `200 retained` (sem
  repetição infinita do Clerk) e registra `org.delete_blocked_retention` só com o `org_id`, sem dado
  clínico. **Procedimento manual:** (1) confirmar no log o `org_id`; (2) rodar
  `scripts/medicine/diagnostico-guarda.sql` (somente leitura, contagens) no banco do ambiente; (3)
  exportar e entregar a guarda ao responsável (empresa ou médico do PCMSO), com termo; (4) só depois
  do prazo de guarda, e com autorização registrada, o dono do banco remove os registros e o `orgs`.
  Nenhum passo é automático.

**Médico responsável na edição:** o `PUT` (e a Action) recusa **apagar** o médico (`doctorId`
ausente) de exame que já tem prévia de ASO, ASO assinado ou confirmação do examinador → `422
VALIDATION`; trocar por outro médico continua permitido. A tela de edição lista só médicos ativos e
acrescenta o médico gravado no exame quando ele não está na lista (rótulo "· CRM (inativo)"), para
que salvar não apague o examinador.

**Validações de entrada (Lote 02A, NOB-112; mesmas regras na Action e no REST, `422 VALIDATION`):**
`validUntil` (opcional) não pode ser anterior a `performedAt` (igual é permitido; datas comparadas
como calendário, sem fuso) → `fields.validUntil = "Vencimento anterior à realização."`; `examType`
fora do enum é recusado (no corpo e no filtro `?examType=`, que antes era ignorado);
`certificatePath` ≤ 500 caracteres (após `trim`; limite só da aplicação, colunas inalteradas); corpo
JSON malformado → `422`. No `PUT`, `employeeId` precisa ser o funcionário atual do exame: troca →
`422 VALIDATION` (o exame não muda de funcionário). Nenhuma validade é calculada: o vencimento continua
informado.

| Action                          | Entrada                                                                               | Retorno (`data`)                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `listHealthExamsAction`         | `{ search?, examType?, employeeId?, companyId?, includeAnnulled?, page?, pageSize? }` | `{ rows: HealthExamListItem[]; total }` (ID malformado → `VALIDATION`) |
| `getHealthExamAction`           | `id`                                                                                  | `HealthExam` (null → `NOT_FOUND`)                                      |
| `createHealthExamAction`        | `HealthExamInput`                                                                     | `HealthExam` (FK inválida → `FK_NOT_FOUND`)                            |
| `updateHealthExamAction`        | `id, HealthExamInput`                                                                 | `HealthExam`                                                           |
| `annulHealthExamAction`         | `id, { reason }`                                                                      | evento `{ id, action: "annulled", reason, actorUserId, occurredAt }`   |
| `reinstateHealthExamAction`     | `id, { reason }` (só owner)                                                           | evento `{ action: "reinstated", … }`                                   |
| `listHealthExamLifecycleAction` | `id`                                                                                  | eventos do exame, do mais antigo ao mais novo                          |

**`HealthExamInput`**: `{ employeeId*, doctorId?, examType*, performedAt* (não-futura), validUntil?,
aptitude*, certificatePath? }`. `examType` = `admissional|periodic|change_of_function|
return_to_work|dismissal`; `aptitude` = `fit|fit_with_restrictions|unfit`.

**Observações clínicas (NOB-155).** Saíram do cadastro de exames e ficam no prontuário segregado:

- `notes` preenchido no corpo → `422 VALIDATION` (`fields.notes`), sem ecoar o texto; vazio ou `null` é ignorado.
- Nenhuma leitura do exame (Action, REST, listas, painel, ASO) devolve `notes`.
- Exame ou funcionário com prontuário ou comunicação de restrição não é excluído → `409 IN_USE`.

## Afastamentos — `actions/medicine/absences.ts`

Afastamentos e alertas de exame de retorno (NOB-139, MED-23), em `domains/medicine/absences.ts`, `server/medicine/absence-core.ts` e `repositories/employee-absences.ts`. Migration `0070_medical_employee_absences`. Seção "Afastamentos" na ficha do funcionário (`/employees/{id}`), visível com Medicina habilitada.

**Registro administrativo** (`employee_absences`): nunca guarda CID, diagnóstico ou atestado.

- **Campos:** causa (`illness` | `accident` | `other`), relação com o trabalho só se informada (`occupational` | `non_occupational` | `not_determined`; o sistema não decide nexo), início, último dia quando conhecido (`endsOn`) e retorno confirmado (`returnedOn`).
- **Empresa:** a do vínculo atual do funcionário, definida no servidor.
- **Validações (`422`):** fim anterior ao início; período que se sobrepõe a outro afastamento não cancelado do funcionário (fim desconhecido conta como em aberto; checagem serializada por funcionário); retorno no futuro ou antes do início.
- **Mudanças:**
  - o afastamento aberto aceita a previsão do fim (`PUT`), a confirmação do retorno (o último dia passa a ser a véspera) e o cancelamento com motivo;
  - com retorno confirmado ou cancelado, não muda mais;
  - sem DELETE: cada mudança fica em `employee_absence_events`, só inclusão;
  - o `app_runtime` só tem UPDATE nas colunas de previsão, retorno e cancelamento, e as policies conferem o autor.

**Avaliação (derivada na leitura; é sugestão, não decisão):**

- **Exame de retorno (NR-7 7.5.9, reaproveita `suggestReturnToWorkExam`):**
  - 29 dias: não exigido;
  - 30 dias ou mais: sugerido antes de reassumir as funções;
  - em andamento sem fim: "acompanhar" até somar 30 dias, sem presumir data final;
  - "outro motivo": a regra não se aplica automaticamente;
  - o retorno só conta como realizado com a data confirmada;
  - o exame de retorno conta como registrado quando há exame `return_to_work` a partir do início;
  - o agendamento não é controlado aqui;
  - nenhum ASO é emitido ou alterado, e a aptidão e o retorno gradativo (7.5.9.1) são do médico.
- **NR-7 7.5.19.5 c (sinalização informativa):**
  - só para doença ou acidente informado como relacionado ao trabalho e com mais de 15 dias;
  - o sistema não decide nexo ou incapacidade, não emite CAT e não registra o encaminhamento como feito;
  - fora desse contexto, não sinaliza.

**Vínculo do exame de retorno** (NOB-139, migration `0103_chronic_conditions_and_return_exam`):

- **Norma:** NR-7 7.5.9 (matriz normativa da finalização, item R5): o exame clínico de retorno é feito antes de reassumir as funções quando a ausência for de 30 dias ou mais por doença ou acidente, ocupacional ou não. O modelo tem a causa, então "outro motivo" não entra na regra.
- **Coluna:** `employee_absences.return_exam_id` → `health_exams(id, org_id)` (FK composta). Apagar o exame desfaz o vínculo (`ON DELETE SET NULL (return_exam_id)`), a pendência volta e o trigger `employee_absences_unlink_history` grava `return_exam_unlinked` no histórico (motivo fixo, ator da sessão ou `system:health_exam_deleted`).
- **Exame vinculado alterado:** se o tipo deixa de ser `return_to_work` ou a data sai da janela, o vínculo continua gravado, mas a situação derivada deixa de contar como `linked` (volta a `missing` ou `not_required`, com o motivo "deixou de cumprir a regra do vínculo").
- **Correção da data do retorno** (`POST /absences/{id}/return-correction`, `{ returnedOn*, reason* }` com mínimo de 10 caracteres): para data digitada errada. Só sem exame vinculado (desfaça antes; senão `422`), sem sobrepor outro afastamento e nunca no futuro. O histórico grava `return_corrected` com o valor anterior, o novo e o motivo. Com retorno confirmado, o trigger só aceita esta correção (data do retorno e o fim que a acompanha) e o vínculo do exame.
- **Regra fechada (`422`):** só com retorno confirmado; mesmo funcionário; tipo `return_to_work`; feito entre `max(início, retorno − 15 dias)` e o dia do retorno; um exame fecha um afastamento só. A janela de 15 dias é **decisão de produto**, não da norma (a norma só diz "antes de reassumir"): evita vincular um exame antigo. O trigger `employee_absences_closed_guard` repete a regra no banco e, com retorno confirmado, só deixa mudar o vínculo.
- **Situação derivada (`returnExamLink.status`):**
  - `linked`: exame vinculado que ainda cumpre a regra;
  - `not_required`: cancelado, outro motivo ou menos de 30 dias (em andamento abaixo de 30, até chegar a 30);
  - `return_exam_required`: exigido e o retorno ainda não foi confirmado;
  - `missing`: exigido, retorno confirmado e nenhum exame vinculado (ou o vinculado deixou de cumprir a regra).
- **Pendentes:** `return_exam_required` + `missing` (`?returnExam=pending`; caixa "Só pendentes" na ficha).
- **Nunca bloqueia** o registro do retorno: é aviso e pendência. O RH vê só o id e a data do exame, nunca aptidão ou conteúdo clínico (mesma visibilidade do afastamento).

**Área clínica** (`employee_absence_clinical_notes`):

- Atestado e CID; só a conta vinculada ao coordenador do PCMSO com designação em vigor hoje (NOB-109) lê e grava (servidor e RLS).
- O CID exige a autorização do trabalhador registrada (referência do termo); o formato CID-10 é conferido também no banco.
- Só inclusão. Funcionário com área clínica de afastamento não é excluído (`409`).
- Cada leitura e gravação vai para `absence_clinical_access_events`, sem conteúdo.
- Owner, colaborador, RH e outros médicos → `403`; cliente → `403`; outro tenant → `404`.

| Action                           | Entrada                                                     | Retorno (`data`)                        |
| -------------------------------- | ----------------------------------------------------------- | --------------------------------------- |
| `listAbsencesAction`             | `employeeId`                                                | afastamentos com `assessment`           |
| `getAbsenceAction`               | `id`                                                        | afastamento, `assessment` e `events`    |
| `createAbsenceAction`            | `employeeId, { cause*, workRelation?, startsOn*, endsOn? }` | afastamento                             |
| `updateAbsenceEndAction`         | `id, { endsOn \| null }`                                    | afastamento                             |
| `confirmAbsenceReturnAction`     | `id, { returnedOn* }`                                       | afastamento                             |
| `cancelAbsenceAction`            | `id, { reason* }`                                           | afastamento                             |
| `linkAbsenceReturnExamAction`    | `id, { healthExamId: uuid \| null }`                        | afastamento com `returnExamLink`        |
| `correctAbsenceReturnAction`     | `id, { returnedOn*, reason* }`                              | afastamento (histórico anterior → novo) |
| `readAbsenceClinicalNotesAction` | `id`                                                        | registros clínicos (leitura auditada)   |
| `addAbsenceClinicalNoteAction`   | `id, { content?, cid?, workerAuthorization? }`              | registro clínico                        |

REST:

- `GET|POST /api/v1/employees/{id}/absences`;
- `GET|PUT /api/v1/absences/{id}`;
- `POST /api/v1/absences/{id}/return` · `POST /api/v1/absences/{id}/cancel`;
- `PUT /api/v1/absences/{id}/return-exam` · `POST /api/v1/absences/{id}/return-correction`;
- `GET|POST /api/v1/absences/{id}/clinical-notes`.

Tela clínica: `/absences/{id}/clinical`.

### Prazo do retorno, cadeia e vínculo com atraso — NOB-110 (F6a, migration `0116_medicina_retorno_prazo`)

- **Prazo (`returnExamLink.dueOn`, D6.6):** quando o exame de retorno é exigido, o prazo é o dia seguinte ao último dia de ausência (com retorno confirmado, o próprio dia do retorno); sem data de fim, `null`. O cronograma anual (F5) usa esse prazo.
- **Cadeia de afastamentos contíguos (D6.2):** o seguinte começa no dia seguinte ao último dia do anterior, mesmo funcionário, mesma causa (doença ou acidente), nenhum cancelado e **sem retorno confirmado no anterior**. A duração (30 dias do exame de retorno e 15 dias da sinalização do INSS) conta desde o início do primeiro; a pendência fica no último (`assessment.chain`, `chainContinuesIn`; os anteriores ficam `not_required` com o motivo da cadeia). "Outro motivo" nunca encadeia.
- **Vínculo cumprido com atraso (D6.3):** `PUT /absences/{id}/return-exam` com `{ healthExamId, late: { reason } }` (motivo de 10 a 1.000 caracteres, sem dado clínico) aceita exame de retorno feito **depois** do retorno confirmado. A situação fica `linked_late` ("cumprido com atraso"), não some. `late` sem exame, com exame feito na janela, ou com exame feito no início do afastamento seguinte do funcionário ou depois → `422` (o trigger repete o limite). Revincular o mesmo exame com atraso regrava o motivo. Colunas `return_exam_link_basis` (`window` | `late`) e `return_exam_late_reason`; o trigger `employee_absences_closed_guard` (substituído na 0116) repete a regra e limpa base e motivo quando o vínculo é desfeito. `returnExamLink.lateCandidates` lista os exames elegíveis.
- O histórico do afastamento grava o motivo do atraso no evento `return_exam_linked`.

## Histórico de lotação e mudança de riscos — `actions/medicine/assignment-changes.ts`

NOB-110 (F6a, lacuna 5; NR-7 7.5.10), em `domains/medicine/risk-change.ts`, `server/medicine/assignment-change-core.ts` e `repositories/employee-assignment-changes.ts`. Migration `0115_medicina_mudanca_lotacao`.

| Action                              | Entrada                               | Retorno                                                                 |
| ----------------------------------- | ------------------------------------- | ----------------------------------------------------------------------- |
| `listAssignmentChangesAction`       | `employeeId`                          | mudanças (mais recente primeiro) com `riskChange` e `canAssess`         |
| `previewAssignmentRiskChangeAction` | `employeeId, { gesId?, jobRoleId? }`  | `{ medicine, outcome, examRequired, message, previousRisks, newRisks }` |
| `recordRiskChangeAssessmentAction`  | `changeId, { kind*, justification* }` | `RiskChangeView` da mudança (só o coordenador em vigor)                 |

- **Histórico (`employee_assignment_changes`, só inclusão):** escrito **só pelo gatilho** `employees_assignment_history` (AFTER UPDATE de `ges_id`, `job_role_id` ou `company_id`), com a data de `app.assignment_effective_on` (sem valor = hoje; formato inválido → `22007`; futura → `23514`), e **só quando a empresa antiga ou a nova tem o módulo de Medicina ativo** na hora da troca (`company_modules`, mesma fonte da policy de módulo). Empresa só PGR não ganha histórico nem guarda: exclusão de funcionário, GES, função e empresa seguem como antes. INSERT direto do `app_runtime` → `42501`; UPDATE e DELETE sem GRANT. Importação e seed que mudam a lotação também geram histórico (data = hoje).
- **Origem (`origin`):** `employee_update` (cadastro), `ges_deleted` ou `job_role_deleted` (a exclusão do GES ou da função faz `SET NULL` no funcionário). A troca por exclusão fica "a avaliar" (exposição desconhecida) e a tela explica a origem. Funcionário com histórico não é excluído (`IN_USE`); a exclusão de empresa com Medicina e histórico de lotação também devolve `IN_USE` (`409`).
- **Comparação do sistema (`assignment_change_risk_assessments`, `kind = system_comparison`):** gravada na mesma transação da troca, só com ator e com Medicina na empresa nova. Compara os riscos **validados** da base de riscos da Medicina (fontes vigentes) no GES/função antigo e novo. Conservador: base desatualizada, risco pendente, sem GES ou sem risco validado em um dos lados, ou risco do GES com função que não corresponde à função de nenhum dos lados → `unknown` ("a avaliar"); troca de empresa → `company_change` (não é mudança de riscos; o admissional segue pelo cronograma). Guarda a lista de riscos comparados (tipo e descrição do PGR) e as fontes usadas.
- **Avaliação do coordenador (D5.5):** `medical_required` ou `medical_waiver`, justificativa de 20 a 2.000 caracteres; só o coordenador do PCMSO em vigor, com conta vinculada e identidade verificada (owner e colaborador → `403`). A mais recente prevalece sobre a do sistema. A justificativa **não** volta nas listas.
- **Situação derivada (`riskChange.status`):** `not_required`, `to_assess`, `required` (até a data), `overdue` (depois), `done` (exame `change_of_function` não anulado entre a data − 30 dias e a data, na empresa nova), `done_late` (depois da data e antes da mudança seguinte), `waived`. Prazo = data da mudança. Empresa sem Medicina: histórico sem situação (`riskChange: null`).
- **Pendências:** `to_assess`, `required` e `overdue` entram no cronograma anual (F5, sob demanda, `change_of_function`) e em `/pending-items` (`riskChangeExamsPending`, nome, situação e prazo; `overdue` = prazo anterior a hoje, inclusive "a avaliar"). A situação é derivada sempre com todas as mudanças do trabalhador, na ficha e nas pendências. Nada clínico.
- **RLS:** isolamento por tenant, escopo da empresa do ator e, nas avaliações, módulo `medicine`; INSERT da avaliação exige o autor da sessão (sistema: equipe; médico: coordenador em vigor). FKs compostas `RESTRICT` (funcionário e empresa com histórico não são excluídos: `IN_USE`).

REST:

- `GET /api/v1/employees/{id}/assignment-changes`;
- `POST /api/v1/employees/{id}/assignment-change-preview` (`200`; GES de outra empresa ou função fora do GES → `422`);
- `POST /api/v1/assignment-changes/{id}/assessments` (`201`).

## Comunicação Medicina → PGR (NR-7 7.5.5, 7.5.19.4, 7.5.19.5 d) — `actions/medicine/pgr-communications.ts`

NOB-110 (F6b, lacuna 9), em `domains/medicine/pgr-communication.ts`, `server/medicine/pgr-communication-core.ts` e `repositories/medical-pgr-communications.ts`. Migration `0117_medicina_comunicacao_pgr`. A direção PGR → PCMSO já existia (gatilhos de revisão); esta é a volta: o médico informa os responsáveis pelo PGR.

| Action                              | Entrada                                                                             | Retorno                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `listPgrCommunicationsAction`       | `companyId`                                                                         | `{ items, canCreate, medicine, pgr }`; cada item com `availableEvents` |
| `getPgrCommunicationAction`         | `id`                                                                                | comunicação com eventos e `availableEvents` da conta                   |
| `listPgrCommunicationScopesAction`  | `companyId`                                                                         | GES, funções e unidades da empresa com a contagem de ativos            |
| `createPgrCommunicationAction`      | `companyId, { basis*, scopeKind*, scopeId*, subject*, description*, destination* }` | comunicação criada (só o coordenador em vigor)                         |
| `recordPgrCommunicationEventAction` | `id, { kind*, note?, actionPlanId?, deliveredOn? }`                                 | comunicação com a situação nova                                        |

- **Quem comunica (D9.1):** só a conta do coordenador do PCMSO **em vigor** da empresa, com vínculo e identidade verificados (`coordinatorAssignmentInForceToday` + `actor_clinical_medico_ids`); examinador, owner e colaborador → `403` (o banco repete: `42501`). Nunca automático, nem por resultado alterado (D9.6): no prontuário do exame, o coordenador tem só o atalho "Comunicar ao PGR", sem nada preenchido a partir do exame.
- **Conteúdo (D9.2, R6):** `basis` ∈ `inventory_inconsistency` (7.5.5), `excessive_exposure` (7.5.19.4), `disease_reassessment` (7.5.19.5 d), `other`; um grupo (`scopeKind` `ges`, `job_role` ou `work_unit`, da mesma empresa; de outra → `422`), **nunca trabalhador** (sem `employee_id`); assunto 5 a 200 e descrição 20 a 4.000 caracteres, **sem CPF** (Zod e CHECK do banco → `422`). Nomes não são barrados por regra (limitação declarada): a tela pede risco e grupo, sem dado individual. O nome do grupo é gravado como foto (`scopeLabel`).
- **Grupo pequeno (D9.3):** menos de 3 trabalhadores ativos no grupo → `smallGroupWarning` ("pode identificar o trabalhador"), sem bloqueio, no formulário e na leitura.
- **Destino (D9.4):** `internal_pgr` exige o serviço de PGR da empresa (senão `422`); `external_pgr` registra o envio feito fora do sistema (data, meio e destinatário). **Nenhum envio real** (e-mail, eSocial).
- **Eventos (só inclusão) e situação derivada:** `sent` → `acknowledged` → `responded` → `closed` (PGR no sistema; ciência, resposta e encerramento pela equipe do PGR com acesso à área de Segurança da empresa, **nunca o próprio autor**); `sent` → `delivered` → `closed` (PGR externo; envio e encerramento pela equipe com o serviço de Medicina); `cancelled` só pelo autor, antes de ciência, resposta ou envio. Resposta e envio exigem nota (10 a 2.000, sem CPF); envio exige `deliveredOn` (não futura, não anterior à comunicação). Transição fora da tabela → `422`; papel errado → `403`. O gatilho de guarda do banco repete a tabela, com trava por comunicação.
- **Plano de ação (D9.5):** `originType = medical_communication` (TEXT, sem migration em `action_plans`). O snapshot da origem mostra só o assunto e o grupo, nunca a descrição. A resposta pode citar o plano (`actionPlanId` com esta comunicação de origem; outro → `422 FK_NOT_FOUND`). A origem nova **não** entra na auditoria de riscos nem na sugestão por IA.
- **Pendências:** comunicações em aberto (`sent`, `acknowledged`, `responded`, `delivered`) em `/pending-items` (`medicalCommunicationsOpen`: empresa, situação e assunto).
- **RLS (R10):** isolamento por tenant (`USING` e `WITH CHECK`); módulo restritivo com **`OR` explícito** (Medicina **ou** PGR da empresa, numa única policy); escopo da conta por empresa; INSERT da comunicação pelo coordenador em vigor, com Medicina na empresa; INSERT de evento pelo papel do evento. Sem nenhum dos dois serviços, nada aparece. GRANT só `SELECT, INSERT`; sem UPDATE e DELETE. FK composta `RESTRICT` para a empresa: empresa com comunicação não é excluída (`IN_USE`). Funções `INVOKER` com `search_path` fixo. Nada do texto vai a log, auditoria ou IA.

REST:

- `GET /api/v1/companies/{id}/pgr-communications`;
- `POST /api/v1/companies/{id}/pgr-communications` (`201`);
- `GET /api/v1/pgr-communications/{id}`;
- `POST /api/v1/pgr-communications/{id}/events` (`201`).

Sem `PUT`/`DELETE`.

## Indicação de CAT pelo médico (NR-7 7.5.19.5 a–c, 7.5.19.6) — `actions/medicine/cat-notices.ts`

NOB-110 (F6b, lacuna 10), em `domains/medicine/cat-notice.ts`, `server/medicine/cat-notice-core.ts` e `repositories/medical-cat-notices.ts`. Migration `0118_medicina_indicacao_cat`. O médico avisa a organização de que cabe a CAT; o sistema **não emite** a CAT, não gera o S-2210 e não envia nada ao INSS, ao eSocial ou por e-mail.

- **Quem indica**: com `healthExamId`, o examinador do exame ou o coordenador do PCMSO em vigor da empresa do exame (mesma regra do prontuário); sem exame, só o coordenador em vigor da empresa atual do trabalhador. Sempre pela conta vinculada com identidade verificada. Outra conta → `403` (app e RLS).
- **Conteúdo mínimo** (R7): trabalhador, natureza (`occupational_disease`\|`work_accident`), data do evento (não futura), indicação de afastamento e de encaminhamento à Previdência Social, nota opcional. **Sem CID e sem diagnóstico**: CID ou CPF na nota → `422` (zod e `CHECK` no banco). Exame e afastamento ligados são do mesmo trabalhador e da mesma empresa (gatilho e FK composta).
- **Desfecho** (um por indicação, só inclusão): `cat_registered` com `accidentId` (acidente de Incidentes da mesma empresa e do mesmo trabalhador; o número e a data da CAT ficam no acidente) e `not_issued` com motivo (≥ 10 caracteres) pela equipe do escritório, nunca pelo médico autor; `cancelled` só pelo autor. Segundo desfecho → `422`.
- **Leitura**: equipe com Medicina na empresa da indicação (D10.3); `GET /companies/{id}/cat-notices` de empresa sem Medicina → `403`. A lista do trabalhador segue a empresa da indicação: quem mudou para empresa sem Medicina continua com a indicação e o desfecho alcançáveis. A **nota livre** (`note`) só é devolvida aos clínicos — o médico autor, o examinador do exame ligado e o coordenador em vigor, pela conta vinculada; para a demais equipe vem `null` (vê a indicação, a data e o desfecho). Outro tenant → `404`. `client` → `403`.
- **Guarda**: sem UPDATE/DELETE para o `app_runtime`; excluir o trabalhador ou a empresa com indicação → `409 IN_USE`; excluir o acidente ligado → `409 IN_USE`.
- **Pendências**: indicações sem desfecho entram em `/pending-items` ("CAT indicada pelo médico"), com nome, natureza e data; sem nada clínico.

REST:

- `GET /api/v1/employees/{id}/cat-notices`;
- `POST /api/v1/employees/{id}/cat-notices` (`201`);
- `GET /api/v1/companies/{id}/cat-notices`;
- `GET /api/v1/cat-notices/{id}`;
- `POST /api/v1/cat-notices/{id}/events` (`201`).

## Transferência de prontuários (NR-7 7.6.1.2) — `actions/medicine/custody-transfers.ts`

NOB-110 (F6b, lacuna 3), em `domains/medicine/custody-transfer.ts`, `server/medicine/custody-transfer-core.ts` e `repositories/medical-record-custody.ts`. Migration `0119_medicina_transferencia_prontuarios`. Substituído o médico responsável pelo PCMSO, os prontuários são formalmente transferidos ao sucessor. **Nada é copiado nem movido**: o acesso clínico já segue o coordenador em vigor; o termo registra a passagem.

- **Abertura**: `designateCoordinator` (troca) e `closeCoordinatorAssignment` (encerramento sem substituto) abrem o termo **na mesma transação** (R9); falha do termo desfaz a troca. Designação encerrada antes da F6b: termo manual pelo owner (`POST /companies/{id}/custody-transfers`); o sucessor é a primeira designação que começa depois do fim, se houver. Um termo por designação.
- **Encerramento antes da nova designação** (inclusive encerramento com data futura, ou encerrar e designar no mesmo dia): o termo nasce sem sucessor; ao designar o novo coordenador, se o termo ainda não tem evento, o sucessor é ligado na mesma transação pelo evento `successor_designated` (só inclusão; o termo volta a "aguardando o aceite"). Se a guarda pela organização já foi registrada, a designação não mexe no termo; o owner liga o sucessor pelo termo manual (`POST` com a mesma `fromAssignmentId`). Termo com sucessor ou cancelado → `409`.
- **Inventário**: trabalhadores e exames **pela empresa do exame** (`health_exams.company_id`), inclusive de quem mudou para empresa sem Medicina, pela função `custody_transfer_inventory` (só leitura, `SECURITY DEFINER` com `search_path` fixo, só no tenant da sessão, só para o owner, devolve só ids e contagens). Exame legado sem empresa de origem entra se o trabalhador está hoje na empresa do termo; legado de quem já saiu não é atribuído (sem origem comprovada, mesma regra do acesso clínico). `counts: { employees, exams }`, lista nominal com a quantidade de exames e o SHA-256 da lista ordenada. Notas clínicas e condições crônicas não são contadas (sigilo; o sucessor confere ao aceitar). Acervo físico em texto (D3.5).
- **Guardião sem sucessor**: `custodianNote` é opcional no encerramento. A guarda é declarada pelo evento `custody_by_organization`, com nota obrigatória (local e responsável); até lá o termo fica "sem sucessor: aguardando a declaração de guarda" e entra em `/pending-items`. Exigir o guardião no encerramento travaria o caso comum em que o sucessor é designado logo depois.
- **Quem vê**: contagens e situação para a equipe com Medicina na empresa; lista nominal (`items`) só para o owner e os médicos anterior e sucessor pela conta vinculada (D3.4; RLS); para os demais `items` é `null`.
- **Eventos** (só inclusão, transições conferidas no banco): com sucessor, `accepted`, `accepted_with_reservations` e `not_received` pela conta clínica do sucessor; depois de `not_received`, ainda aceite ou ressalva. Sem sucessor, `custody_by_organization` (local e responsável). `cancelled` pelo owner. Nota obrigatória (≥ 10 caracteres, sem CPF) exceto no aceite simples. Sem prazo que bloqueie (D3.3).
- **Guarda**: sem UPDATE/DELETE para o `app_runtime`; empresa com termo → `409 IN_USE`.
- **Pendências**: termos aguardando aceite, guarda ou com prontuários não recebidos entram em `/pending-items`.
- **Fora desta entrega**: PDF do termo e o pré-preenchimento da declaração 7.6.3 do relatório analítico (F4).

REST:

- `GET /api/v1/companies/{id}/custody-transfers`;
- `POST /api/v1/companies/{id}/custody-transfers` (`201`, owner);
- `GET /api/v1/custody-transfers/{id}`;
- `POST /api/v1/custody-transfers/{id}/events` (`201`).
- `GET /api/v1/custody-transfers/{id}/pdf` — `application/pdf` (anexo `termo-transferencia-prontuarios-{data}-{id8}.pdf`, `no-store`): partes, data, contagens com o SHA-256 do inventário e situação com o registro de eventos (rótulo e data). Nunca a lista nominal, as notas dos eventos ou dado clínico. Mesmo acesso do GET (cliente `403`, outro tenant `404`); não é arquivado; Gotenberg fora → `503`. Sem Server Action (binário).

## Dispensa do PCMSO (NR-01 1.8.6) — `actions/medicine/pcmso-exemption.ts`

NOB-110 (F6c1, lacuna 1), em `domains/medicine/pcmso-exemption.ts`, `server/medicine/pcmso-exemption-core.ts` e `repositories/pcmso-exemption.ts`. Migration `0121_pcmso_dispensa_nr01` (tabela `company_pcmso_exemption_declarations`, só inclusão). MEI, ME e EPP de GR 1 ou 2, com a declaração das informações digitais (NR-01 1.6.1) e sem exposição a agentes físicos, químicos, biológicos e riscos ergonômicos, ficam dispensadas de **elaborar** o PCMSO. **Não** ficam dispensadas dos exames nem do ASO (NR-01 1.8.7.1).

- **Na dúvida, obrigada.** As 4 condições são conferidas com os dados de hoje: porte e declaração digital (declarados), GR do cadastro da empresa, exposição pelo inventário do PCMSO (cada GES com riscos validados de fonte conferível sem esses agentes, ou com inexistência de riscos declarada). Risco pendente, fonte ausente ou desatualizada, GES sem inventário, tipo de agente não classificado ou mecânico (a conferir), ou empresa sem Medicina → condição não confirmada. Psicossocial e acidente não impedem.
- **Quem declara:** só o owner (ato do empregador; servidor e policy RLS com autoria = ator). Colaborador e cliente → `403`.
- **Registro:** porte, evidência, data e referência da declaração digital, GR no ato (o gatilho recusa GR diferente do cadastro, `23514`), retrato do inventário por GES, autor e data. Vigência de 12 meses calculada pelo banco a partir do dia da gravação (America/Sao_Paulo).
- **Situação derivada na leitura:** `none`, `in_force`, `conditions_changed` (uma condição falhou depois), `expired`, `revoked`. Só `in_force` dispensa. Revogar só encerra declaração vigente (app e gatilho).
- **Efeitos (só daqui em diante, só avisos):** aviso `pcmso_exemption` na conferência do PCMSO (nunca tira nem cria bloqueio); aviso `pcmso_exempt` na conferência do ASO quando não há coordenador. Nada é apagado nem escondido: exames, ASOs, pendências e PCMSO seguem; o PCMSO pode ser mantido voluntariamente. O relatório analítico continua com "não cadastrado" em porte e declaração (pendente).
- **Guarda:** sem UPDATE/DELETE para o `app_runtime`; FK composta `RESTRICT` para a empresa; leitura com Medicina **ou** PGR habilitado; escopo de ator.

| Action                            | Entrada                                                                                        | Retorno                                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `getPcmsoExemptionAction`         | `companyId`                                                                                    | `{ status, label, exempt, conditions, current, history, riskGrade, reference, examsNote }` |
| `listPcmsoExemptionHistoryAction` | `companyId`                                                                                    | eventos, mais recente primeiro                                                             |
| `declarePcmsoExemptionAction`     | `companyId, { companySize, sizeEvidence, digitalDeclarationOn, digitalDeclarationReference? }` | evento `declared` (auditada)                                                               |
| `revokePcmsoExemptionAction`      | `companyId, { reason }`                                                                        | evento `revoked` (auditada)                                                                |

REST:

- `GET /api/v1/companies/{id}/pcmso-exemption`;
- `POST /api/v1/companies/{id}/pcmso-exemption` (`201`, owner; `422` com a lista das condições);
- `POST /api/v1/companies/{id}/pcmso-exemption/revocations` (`201`, owner);
- `GET /api/v1/companies/{id}/pcmso-exemption/history`.

Tela: seção "Dispensa do PCMSO" em `/companies/[id]/pcmso-readiness` (condições, situação, histórico; declarar e revogar só para o owner).

## Avaliação psicossocial por GES do PGR — `actions/pgr/psychosocial-evaluation.ts`

Todo GES vinculado a um PGR precisa de avaliação psicossocial. Ela está feita quando o GES tem ao menos um risco `agentType = "psychosocial"` no inventário **ou** quando existe o registro "não identificado" deste PGR para este GES. Sem uma coisa nem outra, a Conferência do PGR mostra a pendência bloqueante `psychosocial_evaluation_missing`. Migration `pgr_ges_psychosocial_evaluations` (`UNIQUE(org_id, pgr_id, ges_id)`, FK `pgr` e `ges` em CASCADE, `campaign_id` em `psychosocial_campaigns` com SET NULL).

- **Quem registra:** o registro é sempre gravado pela Server Action ou pelo REST abaixo, com a pessoa que preenche a justificativa, a forma de escuta, quem confirmou e a data. **Nenhum fluxo de IA grava esse registro** (sugestão de riscos, preenchimento de textos do PGR ou "Analisar agora"); aceitar sugestões sem fator psicossocial deixa a pendência aberta.
- **`recordedBy`** vem sempre da sessão, nunca do corpo da requisição.
- **Regras do servidor:** GES fora do PGR → `404 NOT_FOUND`; campanha de outra unidade de trabalho do GES → `422` no campo `campaignId`; `confirmedOn` futura → `422`; PGR assinado ou publicado → `409 ALREADY_SIGNED` (mesma trava de `pgr_ges`).
- **GES tirado do PGR:** o registro é apagado junto com o vínculo; se o GES voltar ao PGR, a avaliação precisa ser feita de novo.
- **Campanha apagada depois:** o registro continua valendo e o documento mostra "Campanha psicossocial (campanha removida)".
- **GES com risco psicossocial no inventário:** o PUT recusa o registro "não identificado" (`422`), porque contradiria o inventário. Um registro antigo que ficou contraditório aparece na tela só para excluir.
- **Forma de escuta:** a exigência de registrar a forma de escuta é regra do sistema. Nenhum texto afirma que a norma obriga uma forma específica.
- **Documento:** PDF e DOCX mostram por GES "Fatores psicossociais: identificados no inventário" ou "não identificados — escuta: …; confirmado por … em dd/mm/aaaa. Justificativa: …".

| Action                               | Entrada                                                                                                          | Retorno                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `getPsychosocialEvaluationAction`    | `pgrId, gesId`                                                                                                   | registro ou `null`                                                      |
| `getPsychosocialScreenAction`        | `pgrId, gesId`                                                                                                   | `{ gesName, risks, record, status, campaigns, locked, recordedByName }` |
| `savePsychosocialEvaluationAction`   | `pgrId, gesId, { justification, listeningMethod, listeningDescription?, campaignId?, confirmedBy, confirmedOn }` | registro gravado (`recordedBy` da sessão)                               |
| `removePsychosocialEvaluationAction` | `pgrId, gesId`                                                                                                   | `{ gesId }`                                                             |

REST:

- `GET /api/v1/pgr/{id}/ges/{gesId}/psychosocial-evaluation` (`200`; `422` para id que não é UUID; `404` GES de outro PGR);
- `PUT /api/v1/pgr/{id}/ges/{gesId}/psychosocial-evaluation` (`200` tanto na criação quanto na substituição; `422` com o campo, ex. `campaignId` vazio para `campaign`, ou quando o GES já tem risco psicossocial no inventário; `404` GES de outro PGR; `409 ALREADY_SIGNED` PGR travado);
- `DELETE /api/v1/pgr/{id}/ges/{gesId}/psychosocial-evaluation` (`204`; `422` para id que não é UUID; `404` GES de outro PGR; `409 ALREADY_SIGNED` PGR travado — a trava vale também para o DELETE).

## Dispensa do PGR (NR-01 1.8.4) — `actions/pgr/pgr-exemption.ts`

Registro da empresa no mesmo molde da dispensa do PCMSO (`domains/pgr/pgr-exemption.ts`, com o que é comum em `domains/exemption/`). Tabela `company_pgr_exemption_declarations`, **só de inclusão**. Texto normativo: "1.8.4 As microempresas e empresas de pequeno porte, graus de risco 1 e 2, que no levantamento preliminar de perigos não identificarem exposições ocupacionais a agentes físicos, químicos e biológicos, em conformidade com a NR-9, e declararem as informações digitais na forma do subitem 1.6.1, ficam dispensadas da elaboração do PGR." A dispensa não afasta as demais NRs (1.8.5).

- **Condições (derivadas na leitura):** porte ME ou EPP (declarado; MEI rejeitado com `422`), grau de risco 1 ou 2 (`companies.risk_grade`, ao vivo), declaração das informações digitais (declarada) e nenhuma exposição a agentes **físicos, químicos ou biológicos** nos GES da empresa. Riscos psicossociais, ergonômicos e de acidente não impedem a dispensa.
- **Quem declara e revoga:** só o owner (servidor e policy RLS). Colaborador e cliente → `403 FORBIDDEN`.
- **Efeito (só aviso):** com dispensa vigente, a Conferência do PGR mostra o aviso `pgr_exemption_declared` (`warning`): "A empresa declarou dispensa do PGR (NR-01 1.8.4). O PGR pode ser mantido e a avaliação psicossocial de cada GES continua obrigatória." Não bloqueia nada, não remove a pendência psicossocial e não esconde o PGR.
- **Fora da consolidada:** a dispensa não entra no objeto consolidado nem no `pgrSnapshotHash`.

| Action                          | Entrada                                                                                        | Retorno                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `getPgrExemptionAction`         | `companyId`                                                                                    | `{ status, label, conditions, current, history, riskGrade, reference }` |
| `listPgrExemptionHistoryAction` | `companyId`                                                                                    | eventos, mais recente primeiro                                          |
| `declarePgrExemptionAction`     | `companyId, { companySize, sizeEvidence, digitalDeclarationOn, digitalDeclarationReference? }` | evento `declared` (auditado)                                            |
| `revokePgrExemptionAction`      | `companyId, { reason }`                                                                        | evento `revoked` (auditado)                                             |

REST:

- `GET /api/v1/companies/{id}/pgr-exemption` (`200`; `422` para id que não é UUID);
- `POST /api/v1/companies/{id}/pgr-exemption` (`201`, owner; `422` com a lista das condições não atendidas, ou porte MEI/inválido);
- `POST /api/v1/companies/{id}/pgr-exemption/revocations` (`201`, owner; `422` com `reason` curto);
- `GET /api/v1/companies/{id}/pgr-exemption/history` (`200`; `422` para id que não é UUID).

Tela: seção "Dispensa do PGR (NR-01 1.8.4)" na página da empresa (`/companies/[id]`, componente `pgr-exemption/exemption-section`), com as condições, a situação e o histórico; declarar e revogar só para o owner.

## Imunização ocupacional (NR-7 7.3.2 l) — `actions/medicine/immunization.ts`

NOB-110 (F6c2, lacuna 8), em `domains/medicine/immunization.ts`, `server/medicine/immunization-core.ts` e `repositories/occupational-immunization.ts`. Migration `0122_imunizacao_ocupacional` (tabelas `occupational_immunization_requirements` e `occupational_immunization_records`; `UNIQUE uq_ges_identity` em `ges` para a FK composta). **O sistema não tem lista de vacinas nem relação vacina × risco** (D8.1, a confirmar com o Dr. Alcides): quem define é o coordenador do PCMSO em vigor, por GES.

- **Requisito** (por GES): vacina (texto), esquema digitado pelo coordenador (`requiredDoses` 1–10, obrigatório; `boosterMonths` opcional, 1–240), **referência normativa obrigatória** (`basisReference`, 10–1000 caracteres, sem CPF) e risco ligado opcional em texto. Nada é sugerido. Só o coordenador em vigor cria, altera o esquema ou retira (app, policy RLS e gatilho); vacina, GES, empresa e autoria não mudam (`23514`); requisito retirado não muda mais (`422`). Um requisito ativo por vacina e GES (nome normalizado; repetido → `409`). Sem DELETE.
- **Registro** (só inclusão): `dose` (`doseLabel` `1`..`10`\|`single`\|`booster`, data não futura, comprovação `card_presented`\|`applied_by_company`\|`declared`) ou `not_administered` com **só a categoria** (`declined`\|`medical_reason`; sem motivo livre, sem CID). A vacina tem de ser um requisito ativo do GES atual do trabalhador. Quem registra: equipe do escritório com Medicina na empresa (owner, colaborador com escopo de Medicina) e clínicos pela conta vinculada; `client` nunca. Correção por **anulação** (`POST /immunization-records/{id}/voids`, motivo ≥ 10 caracteres sem CID/CPF; uma anulação por registro → `409`; anular anulação → `422`). Sem UPDATE/DELETE para o `app_runtime`.
- **Situação derivada na leitura** (D8.4), por requisito ativo: `up_to_date` (esquema completo e reforço dentro do prazo; no dia do vencimento ainda vale), `incomplete` / `no_record` (pendente), `to_review` (pendente "a conferir": dose única junto com doses numeradas, ou dose única em esquema de mais de uma dose), `booster_due` (atrasada, vencimento antes de hoje), `not_administered` (último evento efetivo é a não aplicação; bucket próprio, fora das pendências). Contam só os rótulos distintos de 1 até `requiredDoses` (os rótulos não se somam); a dose única só fecha o esquema de dose única. **Sem dado ou na dúvida, nunca é "em dia".**
- **Quem vê**: registros e situação nominal para a equipe com Medicina na empresa atual do trabalhador; a tela da empresa e `/pending-items` mostram só contagens por GES, **sem nomes** (RH vê a situação). Outro tenant → `404`; `client` → `403`; empresa sem Medicina → `403`.
- **Guarda**: o requisito é configuração do programa e **cai com o GES** (FK `CASCADE`); a guarda de saúde são os registros. Excluir o trabalhador ou a empresa com registro → `409 IN_USE` (FK `RESTRICT`, mensagem cita os registros de imunização). Excluir GES ou unidade de obra cujos trabalhadores lotados têm registro de uma vacina requisito do GES → `409 IN_USE` (conferido antes da exclusão); sem registro, o GES, a unidade e a empresa saem e o requisito cai junto. Outra FK `RESTRICT` na exclusão de GES ou unidade também vira `409 IN_USE` (antes `422`). `/ges/{id}/dependents` devolve `immunizationRequirements`, `immunizationRecords` e `healthRecordsMayBeHidden`; `/work-units/{id}/dependents` devolve `ges`, `immunizationRecords` e `healthRecordsMayBeHidden` (`1` quando a Medicina está desligada na empresa: a RLS esconde os registros, e a tela avisa que podem existir registros de saúde não visíveis). A troca de GES/empresa do trabalhador pelo RH não é bloqueada. Todo registro de imunização (dose, recusa ou anulação) conta como último registro de saúde do trabalhador (`health_record_last_activity`, pela data do registro; §13, 0124), para o piso de guarda do prontuário.
- **Pendências**: GES com trabalhadores pendentes ou atrasados entram em `/pending-items` ("Imunização pendente", contagens; atrasado conta como vencido).
- Sem bloco novo nem versão nova do PCMSO; nada clínico em log, auditoria ou IA.

| Action                                | Entrada                                                                                                                                 | Saída                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `listImmunizationRequirementsAction`  | `companyId`                                                                                                                             | `{ items, gesOptions, canManage }`                   |
| `getImmunizationRequirementAction`    | `id`                                                                                                                                    | requisito                                            |
| `createImmunizationRequirementAction` | `companyId, { gesId, vaccineName, requiredDoses, boosterMonths?, basisReference, linkedRiskDescription? }`                              | requisito (auditado)                                 |
| `updateImmunizationRequirementAction` | `id, { requiredDoses, boosterMonths?, basisReference, linkedRiskDescription?, status }`                                                 | requisito (auditado)                                 |
| `getEmployeeImmunizationAction`       | `employeeId`                                                                                                                            | `{ situations, records, vaccineOptions, canRecord }` |
| `recordImmunizationAction`            | `employeeId, { kind: dose, vaccineName, doseLabel, administeredOn, evidenceType }` ou `{ kind: not_administered, vaccineName, reason }` | registro (auditado)                                  |
| `voidImmunizationRecordAction`        | `recordId, { reason }`                                                                                                                  | anulação (auditada)                                  |
| `immunizationPendenciesAction`        | `companyId`                                                                                                                             | contagens por GES, sem nomes                         |

REST:

- `GET /api/v1/companies/{id}/immunization-requirements`;
- `POST /api/v1/companies/{id}/immunization-requirements` (`201`, coordenador em vigor; outro → `403`);
- `GET /api/v1/immunization-requirements/{id}`;
- `PUT /api/v1/immunization-requirements/{id}` (coordenador em vigor; `status: retired` retira);
- `GET /api/v1/employees/{id}/immunization-records`;
- `POST /api/v1/employees/{id}/immunization-records` (`201`);
- `POST /api/v1/immunization-records/{id}/voids` (`201`);
- `GET /api/v1/companies/{id}/immunization-pendencies`.

Telas: `/companies/[id]/immunization` (requisitos, situação por GES; criar e alterar só para o coordenador) e a seção "Imunização ocupacional" na ficha do trabalhador.

## Anexo I da NR-7 (Quadros 1 e 2) — `actions/medicine/annex-i.ts`

NOB-110 (F6c2, lacuna 7, **só estrutura**), em `domains/medicine/nr7-annex-i.ts`, `domains/medicine/nr7-annex-i/annex-i-file.ts` e `server/medicine/annex-i-core.ts`. **Sem migration** (a `0123` depende da curadoria D7.1). Referência da norma, só leitura, atrás de `requireOfficeStaff`.

- **Fonte**: `src/shared/domains/medicine/nr7-annex-i/annex-i.json`, gerado por `scripts/medicine/import-nr7-annex-i.ts` a partir do PDF oficial baixado à mão (o PDF não é versionado). O arquivo guarda `source`, `url`, `sha256` do PDF e `importedOn`. Versão atual: PDF `nr-07-atualizada-2022-1.pdf` (gov.br), SHA-256 `f27b63bbe7cc1532810911d9fa5a56409ec955ab41e0d8eb66cd7869be938b63`.
- **Situação atual (17/12/2026): catálogo transcrito, nenhuma linha disponível.** O SHA-256 do PDF foi conferido, e os Quadros 1 e 2 (págs. 8–13) foram extraídos por posição (`scripts/medicine/nr7-annex-i-extract.py`, PyMuPDF) e conferidos por um segundo método. São 62 linhas (56 do Quadro 1 e 6 do Quadro 2), com o texto como impresso. Destas, 57 passam na validação estrutural e 5 têm `structuralIssues` (número CAS com dígito verificador inválido ou sem hífen, como impresso; "1." na coluna CAS; código "PNE" fora da legenda). Nenhum valor foi corrigido nem aproximado. As 3 transcrições controladas estão marcadas em `transcription`/`transcriptionNotes`. Todas as linhas continuam `unverified` até a conferência clínica registrada. Registro completo: `docs/planning/medicina-ocupacional/execucao-2026-12-12/11-CURADORIA-NR7-ANEXO-I.md`.
- **Regra de conferência**: toda linha nasce `unverified` (selo "não conferido") e só vira `verified` com conferência registrada no arquivo (`verifiedBy`, `verifiedOn`). Uma linha só fica `selectable: true` quando é `verified` **e** não tem `structuralIssues`; qualquer automação clínica futura deve ler apenas linhas nessa condição.
- **Valores só como texto** (`referenceValueText`, verbatim): nunca comparados com resultado. Nada é sugerido ao plano de exames, nenhum mapeamento para as Tabelas 24/27 do eSocial, nenhuma tolerância de ±45 dias.

REST (sem POST/PUT/DELETE):

- `GET /api/v1/medicine/annex-i` (`?quadro=1|2`, `?q=` agente/CAS/indicador, `page`/`pageSize`; quadro inválido → `422`; `client` → `403`); a resposta traz `source` (URL, SHA-256, situação, problemas); Cada linha também traz, como acréscimo, `casAsPrinted`, `sourcePages`, `transcription`, `transcriptionNotes` e `structuralIssues`.
- `GET /api/v1/medicine/annex-i/{id}` (ex.: `q1-001`; inexistente → `404`).

Tela: `/medicine/annex-i` (aba ao lado da Tabela 27 em `/medicine/procedures`).

## Prontuário segregado — `actions/medicine/clinical-record.ts`

Prontuário clínico do exame (NOB-155, DT-21, MED-10/17), em `domains/medicine/clinical-record.ts`, `server/medicine/clinical-record-core.ts` e `repositories/clinical-records.ts`. Migration `0067_health_exam_clinical_records`.

**Quem acessa.**

- Só a conta vinculada (NOB-149) ao médico ativo que é:
  - o examinador do exame; ou
  - o coordenador com designação em vigor hoje (NOB-109) da empresa onde o exame foi realizado (MED-07). Exame sem origem comprovada → só o examinador.
- Owner, colaborador, médico sem relação com o exame, vínculo revogado, designação encerrada, profissional inativo e conta fora do escritório → `403`. Cliente → `403`; outro tenant → `404`.
- As policies da 0067 repetem a regra no banco, para o papel `app_runtime`, com o ator da sessão.

**Observações clínicas** (`health_exam_clinical_notes`).

- Só inclusão, sem UPDATE nem DELETE: uma correção entra como nova observação.
- A autoria (médico e conta) vem do servidor.
- As antigas `health_exams.notes` foram migradas como `legacy_exam_notes`:
  - na mesma transação, com conferência de integridade;
  - com a data da última alteração do exame e sem autoria médica presumida.
- O campo antigo ficou vazio, e o CHECK `ck_health_exams_notes_retired` impede gravar nele, inclusive pelo `app_runtime`. A remoção física da coluna fica para uma migration posterior.

**Comunicação de restrição ao RH** (`health_exam_work_restrictions`).

- É o único texto do médico que o RH lê: a restrição funcional ao trabalho, sem diagnóstico.
- Texto com código CID ou com a palavra "CID" → `422`.
- Fica fora do ASO.
- Só inclusão; a vigente é a mais recente. `withdrawal` registra que as restrições deixaram de valer.

**CID.** O sistema não coleta nem guarda CID, então nada clínico vai para o ASO ou para o RH.

**Auditoria** (`clinical_record_access_events`).

- Cada leitura e cada gravação registra o exame, o médico, a base (examinador ou coordenador), a ação, a conta e a data, nunca o conteúdo.
- Só inclusão, e só em nome da própria conta autorizada.
- Leem a trilha o owner e a própria conta.
- Negativas vão para o log de eventos do tenant, sem conteúdo.

| Action                           | Entrada                           | Retorno (`data`)                                                                            |
| -------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------- |
| `getClinicalAccessAction`        | `examId`                          | `{ allowed, basis }` (não registra acesso)                                                  |
| `readClinicalRecordAction`       | `examId`                          | `{ basis, notes[] }` (leitura auditada)                                                     |
| `addClinicalNoteAction`          | `examId, { content* }`            | observação criada                                                                           |
| `listWorkRestrictionsAction`     | `examId`                          | comunicações, da vigente à mais antiga                                                      |
| `recordWorkRestrictionAction`    | `examId, { kind*, restriction? }` | comunicação criada (só o médico vinculado)                                                  |
| `listClinicalAccessEventsAction` | `examId`                          | trilha sem conteúdo (só owner)                                                              |
| `getClinicalRecordStatusAction`  | `examId`                          | `{ examinerRecord, firstRecordedAt, examinerAssigned }` (equipe; sem conteúdo; NOB-110 F2b) |

REST:

- `GET|POST /api/v1/health-exams/{id}/clinical-notes`;
- `GET|POST /api/v1/health-exams/{id}/work-restrictions` (`kind`: `restriction`, `gradual_return` — retorno gradativo, NR-7 7.5.9.1, NOB-110 F6a — ou `withdrawal`);
- `GET /api/v1/health-exams/{id}/clinical-access-events`;
- `GET /api/v1/health-exams/{id}/clinical-record-status` (NOB-110 F2b).

**Registro clínico do atendimento e o ASO (NOB-110 F2b).** A nota do examinador atual é pré-requisito da confirmação de apto/inapto e do ASO assinado do fluxo A (regra na seção "ASO assinado"). A equipe do escritório vê só se ela existe e a data da primeira (`clinical-record-status`), sem abrir o prontuário e sem entrar na trilha. `readClinicalRecordAction` e o `GET .../clinical-notes` trazem também `examinerRecordAt`.

Telas:

- `/health-exams/{id}/clinical-record` (médico vinculado; o examinador sem nota própria vê "Registre o atendimento: o ASO não é assinado sem ele.");
- `/health-exams/{id}/aso` mostra a pendência do registro clínico com atalho para o prontuário, desabilita o envio do fluxo A sem ele e traz o selo de cada ASO assinado;
- `/health-exams/{id}/edit` mostra ao RH só a restrição vigente e, ao owner, a trilha de acesso.

### Condições crônicas — `actions/medicine/chronic-conditions.ts` (NOB-143)

Condições crônicas do trabalhador no prontuário segregado, em `domains/medicine/chronic-conditions.ts`, `server/medicine/chronic-conditions-core.ts` e `repositories/chronic-conditions.ts`. Migration `0103_chronic_conditions_and_return_exam` (`employee_chronic_conditions` + `employee_chronic_condition_events`).

- **Dado de saúde sensível (LGPD art. 11):** nunca vai ao ASO, ao PCMSO, ao relatório analítico, a exportação, à IA ou a log.
- **Quem acessa (mínimo privilégio, NOB-110 F2c, migration `0111_cronicas_acesso_minimo`):** pelo prontuário do exame (a conta precisa abrir o prontuário daquele exame) e, para as condições, a conta vinculada com identidade verificada (`actor_clinical_medico_ids`) que é:
  - **coordenador do PCMSO** com designação em vigor hoje da empresa, com o trabalhador coerente com a empresa (está nela ou tem exame nela, C-14) — sem prazo; ou
  - **examinador de exame NÃO anulado** do trabalhador naquela empresa realizado nos últimos **30 dias** (data de São Paulo; o dia 30 entra, o 31 não; D4.1). Ler e gravar têm o mesmo escopo (D4.2). O acesso é do trabalhador na empresa, não de um exame: o exame mais recente do mesmo médico reabre; o de outro médico não.

  Fora da janela, só com exame anulado (0108), ex-coordenador, coordenador de outra empresa, owner, colaborador, médico sem relação e cliente → `403` (o examinador fora da janela recebe a mensagem "Acesso às condições crônicas encerrado em dd/mm/aaaa … O coordenador do PCMSO em vigor mantém o acesso.", sem lista nem contagem); outro tenant → `404`; Medicina desligada → `404`. MED-07: a condição é da empresa onde foi registrada. No banco, a função `chronic_access_medico_ids(org, empresa, trabalhador)` (SECURITY INVOKER, `search_path` fixo, `EXECUTE` só para o `app_runtime`; sem tenant ou outro tenant → conjunto vazio) é usada pelas policies `employee_chronic_conditions_clinician` (`USING` e `WITH CHECK`), `_insert` e `_update`: o RH vê zero linhas e o examinador fora da janela também; inclusão e alteração forjadas são recusadas. A janela é `chronic_examiner_window_days()` (30), trocável por migration; o app espelha o número só para exibir o prazo (`CHRONIC_EXAMINER_WINDOW_DAYS`, teste de contrato). Legado: nada é gravado; examinadores de exames antigos perdem o acesso na implantação, o coordenador em vigor mantém; linha legada incoerente (trabalhador de outra empresa sem exame nela) não aparece para ninguém.

- **Campos:** descrição escrita pelo médico; CID-10 opcional, só o formato (sem catálogo); data do diagnóstico (não futura); situação `active` | `controlled` | `resolved`; observações.
- **Periodicidade:** `followUpPeriodicityMonths` (1 a 60, limite técnico) é **sugestão** até o médico confirmar (`periodicity-confirmation`, com o valor que está vendo). Mudar o valor desfaz a confirmação (trigger). O sistema não decide periodicidade, aptidão nem diagnóstico, e não mexe na periodicidade do exame ocupacional. **Sem periodicidade automática** (NOB-110 F2c, D4.4): condição crônica não força o periódico de 12 meses nem outro intervalo (NR-7 7.5.8 II a 1: "a critério do médico responsável"); a regra de sugestão do periódico recebe só a exposição. O cronograma nominal **não** mostra o acompanhamento e não muda com condição crônica ativa nem com periodicidade confirmada (o cronograma é visível ao escritório).
- **Histórico:** sem DELETE; cada mudança grava um retrato em `employee_chronic_condition_events` (só inclusão, mesma RLS). Funcionário ou empresa com condição registrada não são excluídos (`409`).
- **Funcionário amarrado à org e à empresa (NOB-110, auditoria M-03/C-14, migration 0107):** FK composta `(employee_id, org_id)` → `employees(id, org_id)` (`fk_employee_chronic_conditions_employee_org`; idem `fk_fatigue_checkins_employee_org` nos check-ins de fadiga; alvo `uq_employees_id_org`), no lugar da FK só por `employee_id`, que aceitava funcionário de outra org e deixava a linha barrar a exclusão dele lá. O gatilho `employee_chronic_conditions_employee_guard` recusa (`23514`, constraint `employee_chronic_conditions_employee_company`) condição de trabalhador que não está na empresa nem tem exame nela, inclusive pelo ramo do coordenador e pelo owner. Base com linha legada incoerente: a 0107 não apaga nem altera nada; conta as violações, cria a FK composta `NOT VALID` (vale para linhas novas), mantém a FK simples e avisa por `NOTICE`; a consulta de diagnóstico está no comentário da migration e o `VALIDATE CONSTRAINT` é passo manual, depois de tratar as linhas.
- **Auditoria:** leituras e gravações entram em `clinical_record_access_events` (`chronic_read`, `chronic_recorded`), sem conteúdo. O owner **não** vê essas ações (RLS da trilha e filtro no servidor): a trilha dele não distingue condição crônica de observação comum; só a própria conta do médico vê as suas.
- **Decisões (NOB-110 F2c):** a janela de 30 dias (D4.1) e o mesmo escopo para ler e gravar (D4.2) são o padrão do desenho, pendentes de confirmação do Dr. Alcides; a fadiga não acompanha a janela nesta fase (D4.3, Carlos: os check-ins seguem com o examinador de qualquer exame do trabalhador na empresa ou o coordenador em vigor).
- **Auditoria das leituras:** a trilha registra a base do acesso às condições (`examiner` ou `coordinator`).

| Action                            | Entrada                                                                                           | Retorno (`data`)                                                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `listChronicConditionsAction`     | `examId`                                                                                          | `{ basis, accessUntil, conditions[] }` (leitura auditada; `accessUntil` = último dia do examinador, `null` para o coordenador) |
| `getChronicConditionAction`       | `examId, conditionId`                                                                             | condição com `events`                                                                                                          |
| `createChronicConditionAction`    | `examId, { description*, icd10Code?, diagnosedOn?, status?, notes?, followUpPeriodicityMonths? }` | condição                                                                                                                       |
| `updateChronicConditionAction`    | `examId, conditionId, { description*, ... }` (substitui os campos)                                | condição                                                                                                                       |
| `confirmChronicPeriodicityAction` | `examId, conditionId, { followUpPeriodicityMonths* }`                                             | condição com a periodicidade em vigor                                                                                          |

REST:

- `GET|POST /api/v1/health-exams/{id}/chronic-conditions`;
- `GET|PUT /api/v1/health-exams/{id}/chronic-conditions/{conditionId}`;
- `POST /api/v1/health-exams/{id}/chronic-conditions/{conditionId}/periodicity-confirmation`.

Mesmas rotas, sem rota nova (NOB-110 F2c): `GET` da lista devolve `{ basis, accessUntil, conditions }`; examinador fora da janela ou só com exame anulado → `403 FORBIDDEN` em todas; outro tenant → `404`.

Tela: seção "Condições crônicas" em `/health-exams/{id}/clinical-record`. O examinador na janela vê "Seu acesso às condições crônicas termina em dd/mm/aaaa"; fora da janela, só o aviso de acesso encerrado (sem lista, contagem nem formulário); o coordenador não vê prazo; a equipe não clínica vê só o "Acesso restrito" do prontuário.

### Programa de fadiga — `actions/medicine/fatigue-program.ts` (NOB-142)

Check-in de sono e jornada (MED-23, Dr. Alcides), em `domains/medicine/fatigue-program.ts`, `server/medicine/fatigue-program-core.ts` e `repositories/fatigue-program.ts`. Migration `0105_fatigue_program` (`fatigue_programs`, `fatigue_questionnaire_versions`, `fatigue_questions`, `fatigue_checkins`, `fatigue_checkin_answers` + função `fatigue_program_aggregate_cells`).

- **Só estrutura, sem critério clínico.** O modelo de fadiga do médico ainda não veio (pendência M5). O sistema não traz escala validada (Karolinska, Epworth, Samn-Perelli: licença a conferir, ANAMT-RQ-34, e a escolha é do médico), não traz pergunta pronta, não calcula escore, limiar, risco nem rótulo de "fatigado", não interpreta e não envia nada a IA.
- **Programa (um por empresa):** `enabled`, `objective`, público-alvo (`scope` `company` | `ges` + `targetGesIds`), período (`periodStart`, `periodEnd` opcional), `minGroupSize` (padrão 5, CHECK ≥ 3) e responsável (o coordenador que gravou). Só o coordenador do PCMSO com designação em vigor hoje e identidade verificada grava (servidor + RLS); o escritório lê existência e situação. Sem DELETE: desligar encerra novos check-ins e guarda o histórico.
- **Questionário versionado:** rascunho → publicada. Tipos `scale_0_10`, `yes_no`, `hours` (0–24, até 2 casas) e `free_text`; texto em pt-BR do coordenador e `sourceNote` opcional (instrumento e licença, se o médico adotar um). Um rascunho por programa; publicada é **imutável** (app, policies e gatilho `fatigue_questionnaire_versions_guard`/`fatigue_questions_guard`). O check-in usa a versão publicada vigente (a de maior número) e referencia a versão. **Concorrência:** substituir, descartar e publicar travam a linha da versão (`FOR UPDATE`, no repositório e no gatilho das perguntas); publicar trava também o programa (`FOR NO KEY UPDATE`); o gatilho do check-in trava versão e programa em `FOR SHARE` (função `fatigue_checkin_lock`, `SECURITY DEFINER` só para a trava) — publicar, desligar ou reconfigurar o programa e registrar check-in entram em fila, e o check-in nunca fica numa versão que deixou de ser a vigente.
- **Check-ins (dado de saúde, LGPD art. 11):** registrados e lidos só pela equipe de saúde, com o predicado `fatigueClinicianFor` (o antigo das condições crônicas; sem a janela de 30 dias da NOB-110 F2c, D4.3): examinador de um exame do trabalhador nesta empresa ou coordenador em vigor, conta vinculada e verificada. Owner, colaborador, cliente e médico sem relação → `403`; direto no banco, zero linhas. Só inclusão (sem UPDATE/DELETE); correção = novo check-in com `supersedesId` (uma correção por registro; o substituído sai dos agregados do mês se a correção entrar no prazo). `recorded_at` é sempre a hora real do registro (o gatilho grava `now()`). Jornada e turno entram como respostas, sem coluna própria. O GES do trabalhador no dia é fixado pelo gatilho (grupo dos agregados). Nada vai ao ASO, ao PCMSO, a exportação ou à IA.
- **Canal:** `channel` `health_team` | `worker_portal`. O portal do trabalhador (NOB-122/123) não existe e depende do modelo de acesso externo (J2, doc 10): `worker_portal` é recusado no app (`422`, "Portal do trabalhador indisponível (NOB-122/123).") e no banco (gatilho com a mesma mensagem + CHECK `ck_fatigue_checkins_worker_portal_disabled`, a remover com a entrega do portal). Não há rota pública nem token.
- **Agregados (escritório) — decisão de produto (LGPD art. 11 e ANAMT-RQ-18): só meses fechados.** O escritório vê um mês do calendário por vez, e só depois que o mês termina e o **prazo de registro** passa (fim do mês + 5 dias, horário de São Paulo; `FATIGUE_LATE_GRACE_DAYS`). Mês aberto (ou ainda no prazo) nunca aparece. Cada mês é calculado sozinho e **congelado**: entram só check-ins com `checkin_date` no mês e no período do programa, registrados (`recorded_at`) até o fim do prazo; **registros fora do prazo não entram** — check-in ou correção lançados depois não mudam um mês fechado, e duas leituras do mesmo mês dão os mesmos números (sem dedução por diferença entre leituras). Mudar o período ou o grupo mínimo do programa (só o coordenador) recalcula.
- **Um valor por trabalhador:** em cada mês vale o último check-in do trabalhador (maior `checkin_date`, não substituído dentro do prazo); `workers` (o n) é o número de trabalhadores. Por empresa e por GES (e "sem GES"), por pergunta: `scale_0_10`/`hours`: média, mediana e faixas fixas (escala 0–2, 3–4, 5–6, 7–8, 9–10; horas 0–4, 4–6, 6–8, 8–10, 10–12, 12–24, limite inferior inclusivo); `yes_no`: contagem de sim e não. Perguntas de todas as versões publicadas que tiveram resposta no mês (rótulo `v{n}`). Texto livre nunca. Só números, sem texto de interpretação.
- **Regra de supressão:** (1) **grupo mínimo:** célula (grupo × pergunta) com menos trabalhadores que `minGroupSize` sai como `insufficient` ("grupo insuficiente"), sem números; (2) **homogeneidade:** célula em que todos deram a mesma resposta (sim/não ou escala toda igual) sai como `homogeneous`, só com o n ("respostas homogêneas — oculto"); as faixas somem quando uma faixa concentra todas as respostas (no detalhamento, somem em todas as células da pergunta); (3) **complementar:** se alguma célula do detalhamento de uma pergunta é insuficiente ou homogênea, todo o detalhamento dessa pergunta sai como `withheld` — o total da empresa menos os grupos visíveis revelaria o suprimido; o total da empresa continua (ou é suprimido pelas regras 1 e 2); (4) **GES suprimido não é nomeado:** os grupos insuficientes do detalhamento viram uma única linha "Outros grupos (insuficiente)" (`group: "others"`, sem `gesId`), só quando são dois ou mais; com um só, a linha não aparece.
- **Onde a regra vive:** a função `SECURITY DEFINER` `fatigue_program_aggregate_cells(program, month)` calcula média (`avg`), mediana (`percentile_cont(0.5)`) e faixas **no banco** e devolve só células agregadas (sem valores individuais nem identificação); confere tenant da sessão, módulo Medicina e **papel de escritório** (`org_memberships`: `owner`/`org:admin`/`collaborator`/`org:member`; cliente ou ator sem vínculo → zero linhas) e recusa mês aberto (zero linhas). O app reaplica as mesmas restrições como segunda barreira (`restrictFatigueCells`, só restringe).
- **Agregado publicado (NOB-110, auditoria C-05, migration 0107):** a primeira leitura de um mês fechado pelo escritório **publica** o mês: a função grava em `fatigue_aggregate_publications` um instantâneo imutável com a janela efetiva (mês ∩ período), o prazo de registro, o grupo mínimo, a versão das regras de supressão (`rules_version` 1), a coorte (quantidade e resumo SHA-256 dos check-ins que entraram, **sem identidade** e fora do GRANT do `app_runtime`) e as células já suprimidas. Toda leitura posterior do mês (app, REST e SQL direto da função) devolve o instantâneo, **nunca o recálculo**; o app reaplica a supressão com o grupo mínimo do instantâneo. Depois da publicação, o app e o banco recusam (`422`) mudança retroativa: o período do programa não pode alterar a janela de mês publicado (gatilho `fatigue_programs_published_guard`, constraint `fatigue_programs_published_window`), e não entra check-in nem correção com data em mês publicado, nem correção de check-in de mês publicado (gatilho do check-in, constraint `fatigue_checkins_published_month`). UPDATE/DELETE de check-ins e respostas continuam sem GRANT para o `app_runtime`; o instantâneo não aceita UPDATE nem do owner (gatilho `fatigue_aggregate_publications_immutable`). Mudar o grupo mínimo do programa vale só para meses ainda não publicados (o publicado guarda o dele). Nova publicação do mesmo mês é **nova versão**, só quando a versão das regras muda, sobre a mesma janela, o mesmo grupo mínimo e a mesma coorte (coorte diferente → recusa). Com isso, o owner não deduz um check-in individual pela diferença entre duas leituras (reprodução R-04, teste `fatigue-aggregate-publication-c05`). As funções de cálculo (`fatigue_aggregate_cohort`, `fatigue_aggregate_compute`) são internas (sem EXECUTE para o `app_runtime`).
- **PCMSO:** não listado nesta entrega (exigiria nova versão do conteúdo do PCMSO para todas as empresas).

| Action                           | Entrada                                                                                                 | Retorno (`data`)                                                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getFatigueProgramAction`        | `companyId`                                                                                             | `{ program \| null, canConfigure, ges[] }`                                                                                                                                       |
| `saveFatigueProgramAction`       | `companyId, { enabled?, objective*, scope*, targetGesIds?, periodStart*, periodEnd?, minGroupSize? }`   | programa (só coordenador)                                                                                                                                                        |
| `listFatigueVersionsAction`      | `companyId`                                                                                             | versões com perguntas (mais recente primeiro)                                                                                                                                    |
| `getFatigueVersionAction`        | `companyId, versionId`                                                                                  | versão com perguntas                                                                                                                                                             |
| `createFatigueDraftAction`       | `companyId, { questions*: [{ kind*, text*, sourceNote? }] }`                                            | rascunho (só coordenador)                                                                                                                                                        |
| `replaceFatigueDraftAction`      | `companyId, versionId, { questions* }`                                                                  | rascunho (publicada → `VALIDATION`)                                                                                                                                              |
| `deleteFatigueDraftAction`       | `companyId, versionId`                                                                                  | `null` (publicada → `VALIDATION`)                                                                                                                                                |
| `publishFatigueVersionAction`    | `companyId, versionId`                                                                                  | versão publicada (imutável daí em diante)                                                                                                                                        |
| `listFatigueCheckinsAction`      | `companyId, { employeeId? }`                                                                            | `{ basis, checkins[] }` (só equipe de saúde)                                                                                                                                     |
| `getFatigueCheckinAction`        | `companyId, checkinId`                                                                                  | check-in com respostas (só equipe de saúde)                                                                                                                                      |
| `getFatigueCheckinContextAction` | `companyId`                                                                                             | programa, versão vigente e trabalhadores atendíveis                                                                                                                              |
| `createFatigueCheckinAction`     | `companyId, { employeeId*, checkinDate*, channel?, supersedesId?, answers*: [{ questionId*, value }] }` | check-in (`worker_portal` → `VALIDATION`)                                                                                                                                        |
| `getFatigueAggregatesAction`     | `companyId, month?`                                                                                     | `{ program, months, month, minGroupSize, graceDays, publication, questions[] }` (`publication`: `{ version, publishedAt, windowStart, windowEnd, rulesVersion }` do instantâneo) |

REST:

- `GET|PUT /api/v1/companies/{id}/fatigue-program`;
- `GET|POST /api/v1/companies/{id}/fatigue-program/versions`;
- `GET|PUT|DELETE /api/v1/companies/{id}/fatigue-program/versions/{versionId}`;
- `POST /api/v1/companies/{id}/fatigue-program/versions/{versionId}/publish`;
- `GET|POST /api/v1/companies/{id}/fatigue-program/checkins` (`?employeeId=`);
- `GET /api/v1/companies/{id}/fatigue-program/checkins/{checkinId}`;
- `GET /api/v1/companies/{id}/fatigue-program/aggregates` (`?month=AAAA-MM`; padrão: o mês fechado mais recente; mês aberto, no prazo ou fora do período → `422`). A primeira leitura publica o mês (instantâneo imutável, C-05); as seguintes devolvem o instantâneo.

Telas: `/companies/{id}/fatigue-program` (situação, configuração e questionário do coordenador, agregados) e `/companies/{id}/fatigue-program/checkins` (área clínica). Link no painel `/medicine` (empresa selecionada).

### Aptidões específicas no ASO — `actions/medicine/aso.ts` (NOB-110)

Aptidão para atividade específica consignada no ASO (NR-7 7.5.19.2), em `domains/medicine/specific-aptitudes.ts`, `server/medicine/specific-aptitudes-core.ts` e `repositories/health-exam-specific-aptitudes.ts`. Migration `0104_aptidoes_especificas` (`health_exam_specific_aptitudes`, `UNIQUE(org_id, health_exam_id, activity_code)`).

- **Quem registra:** só o médico examinador do exame (`doctor_id`), pela conta vinculada com identidade verificada (`actor_clinical_medico_ids`, profissão médico). Owner, equipe, coordenador e outro médico → `403`; no banco, policies de INSERT/UPDATE/DELETE e o gatilho `health_exam_specific_aptitudes_examiner_guard` (`42501`). A atividade de uma linha não muda (só o resultado, a observação e a autoria). Outro tenant → `404`.
- **Campos:** `activityCode` do catálogo fechado; `result` `fit` (apto) | `unfit` (inapto); `notes` opcional (até 500, sem diagnóstico; nunca vai ao ASO); `recordedBy`, `recordedByMedicoId`, `recordedAt`. A autoria (`recorded_by` = conta da sessão) e a hora (`recorded_at` = relógio do banco) são fixadas pelo gatilho; o cliente não as escolhe. Conta para o ASO só o que o examinador ATUAL registrou depois da última troca de examinador: trocado o examinador (inclusive de volta, A → B → A), as anteriores deixam de valer até ele registrar de novo (`byCurrentExaminer: false`).
- **Histórico:** `health_exam_specific_aptitude_events`, só de inclusão, gravado por gatilho (`SECURITY DEFINER`): `recorded`, `changed` (antes e depois), `withdrawn` e `examiner_changed` (troca de `doctor_id` em exame com aptidões), com médico, conta e hora. O `app_runtime` só lê (sem INSERT/UPDATE/DELETE). A exclusão do exame leva as aptidões e o histórico (cascata), sem evento.
- **Exigência:** atividade crítica do plano aprovado para o GES/função do trabalhador sem aptidão registrada bloqueia a prévia e a confirmação do examinador (`422`, "Aptidão para trabalho em altura não registrada (NR-35 35.4.4.1)."). Aptidão voluntária (fora do plano) é aceita e vai ao ASO. A aptidão geral nunca é derivada: "inapto para altura" com "apto" geral não é bloqueado.
- **ASO:** conteúdo v5 (`ASO_CONTENT_SCHEMA_VERSION`) com `specificAptitudes` (atividade, apto/inapto, referência). A seção "Aptidões específicas (NR-7 7.5.19.2)" aparece no PDF e na prévia só quando há registro; prévias v1–v4 seguem byte a byte iguais. Mudança depois do ASO assinado marca o assinado como desatualizado (`asoStableFacts`); o documento assinado não é reescrito. As aptidões assinadas são comparadas com as que valem hoje mesmo quando a conferência bloqueia a prévia (aptidão retirada, troca de examinador): diferentes → "não vigente / alterado após assinatura" (`outdated: true`, `outdatedComparable: true`), nunca "não comparável".
- **Fluxo B (clínica externa):** campos opcionais `docAptitude_height_work`, `docAptitude_confined_space`, `docAptitude_ionizing_radiation` (`fit` | `unfit`), como impressos no documento (gravados em `aso_signed_documents.doc_specific_aptitudes`). Atividade exigida pelo plano que não consta no documento, ou que diverge da aptidão registrada no exame, é divergência de cadastro: o registro é recusado (`422`). Plano aprovado com atividade crítica e trabalhador sem GES: não há como saber se a aptidão é exigida → `422` ("trabalhador sem GES"). **Conferência só do app:** a exigência da aptidão depende do plano aprovado (e do casamento GES/função), por isso é apurada no app (antes do upload e de novo com o exame travado) e não entra em `aso_external_conference_problem` — mesmo precedente do complementar previsto não registrado, que também é só do app.

| Action                             | Entrada                                                       | Retorno (`data`)                        |
| ---------------------------------- | ------------------------------------------------------------- | --------------------------------------- |
| `getSpecificAptitudesAction`       | `examId`                                                      | `{ aptitudes[], requiredActivities[] }` |
| `canRecordSpecificAptitudesAction` | `examId`                                                      | `boolean` (só orienta a tela)           |
| `putSpecificAptitudesAction`       | `examId, { aptitudes: [{ activityCode*, result*, notes? }] }` | aptidões gravadas (conjunto completo)   |

REST: `GET|PUT /api/v1/health-exams/{id}/specific-aptitudes`. Tela: seção "Aptidões para atividades específicas" em `/health-exams/{id}/aso`.

## ASO — conferência e prévias — `actions/medicine/aso.ts`

Primeira entrega do ASO (NOB-152, filha da NOB-110), em `domains/medicine/aso.ts` e `server/medicine/aso-core.ts`. Migration `0064_aso_previews`.

**Conteúdo v6 (NOB-110 F6c1).** `company` passa a `{ razaoSocial, registrationType, registration, logo }` (CNPJ ou CAEPF, o escolhido no cadastro); o PDF imprime "CAEPF" ou "CNPJ" conforme o tipo. Prévias v1–v5 arquivadas são lidas pela versão gravada: mesmo hash e mesma renderização (testes de hash fixos). A comparação com o assinado usa o fato estável `[razão social, tipo, número]`, igual entre v5 e v6 para CNPJ. O carimbo dos fatos do exame (`asoExamFactsStamp`) e o carimbo v2 do S-2220 não mudam para empresa com CNPJ. A conferência (`company_document`) bloqueia só sem o número do tipo escolhido. Empresa dispensada do PCMSO (NR-01 1.8.6) e sem coordenador: aviso `pcmso_exempt` (NR-7 7.7.3) **só da conferência**, fora do conteúdo e do hash; o aviso `coordinator_missing` segue igual.

**Empresa do exame (MED-07).**

- `health_exams.company_id` guarda a empresa onde o exame foi realizado, com `company_origin`:
  - `registered`: gravada pelo servidor na criação, a partir do vínculo do funcionário. O cliente nunca informa. Um INSERT sem a coluna é preenchido pelo trigger `health_exams_set_company`;
  - `confirmed`: exame antigo confirmado pelo responsável (`owner`), com justificativa (10 a 1.000 caracteres). Ficam registrados autor, data e motivo;
  - nula: exame anterior à 0064. **Sem backfill**, porque a empresa atual do funcionário pode não ser a do exame (transferência). A origem não comprovada bloqueia o ASO (`exam_company_unverified`), os exames complementares e a prévia (também pela RLS).
- Depois de registrada, a empresa não muda: o trigger recusa com `23514`.
- A transferência do funcionário não leva o exame junto. Exame de outra empresa bloqueia o ASO da empresa atual (`exam_other_company`).

**Exames complementares realizados (`health_exam_procedures`).**

- Cada registro tem o código da Tabela 27 e a data, que não pode ser futura. O código 9999 exige descrição.
- O resultado clínico não é registrado. Só a **situação** do resultado (`result_status`: `available`, padrão, ou `pending`), desde a NOB-110 (0097).
- Herdam a empresa do exame. `app_runtime` tem SELECT, INSERT e DELETE; de UPDATE, só a coluna `result_status`.

**Conferência (NR-7 7.5.19.1).** Cada bloqueio ou aviso aponta para um item de a a g:

- a) razão social e CNPJ (o CAEPF ainda não é aceito);
- b) nome, CPF e função;
- c) riscos validados de fonte vigente, do GES e da função. Os casos são distintos:
  - riscos pendentes bloqueiam (`risks_pending`);
  - sem fonte utilizável bloqueia (`risk_source`);
  - sem risco validado para o grupo bloqueia (`risks_absence_not_declared`). A ausência de cadastro não comprova ausência de risco; a declaração de inexistência (DT-12) ainda não existe;
- d) exame clínico e complementares com data. Desde a NOB-110 os previstos **bloqueiam** (ver "Pendências do ASO" abaixo), e o exame clínico precisa ser presencial;
- e) apto ou inapto. Sem examinador, bloqueia (MED-01).
  - "Apto" e "inapto" registrados valem como estão.
  - "Apto com restrição" **não é convertido**: bloqueia (`aptitude_confirmation_required`) até o médico examinador do exame confirmar apto ou inapto pela conta vinculada a ele (NOB-149). Ver `aso_examiner_conclusions` abaixo.
  - O registro original do exame não muda, e a descrição da restrição fica fora do ASO (MED-10, DT-21);
- f) médico responsável pelo PCMSO vigente na data do exame. Gera aviso se não houver;
- g) examinador médico com CRM e UF. Há sempre o aviso de assinatura indisponível (MED-12).

**Prévias (`aso_documents`).**

- Cada versão é imutável, com `content_sha256`.
- `CHECK status = 'preview'`. A RLS exige exame com examinador e `generated_by` = ator.
- `app_runtime` só com SELECT e INSERT.
- O conteúdo nunca inclui `notes` nem `certificatePath`.
- Excluir exame ou funcionário com prévia, ASO assinado ou dispensa médica de complementar (NOB-110) → `409 IN_USE` (o histórico é preservado).

**Confirmação do examinador (`aso_examiner_conclusions`).**

- Só inclusão: `app_runtime` com SELECT e INSERT.
- Só a conta vinculada ao médico examinador do exame confirma: vínculo aberto, médico ativo, CRM e membro do escritório. O papel no escritório (owner, colaborador, coordenador) não substitui o vínculo → `403`. A RLS repete a regra.
- Só vale para exame registrado como "apto com restrição" (`CHECK recorded_aptitude`); outros → `422`.
- A confirmação vigente é a mais recente do examinador atual sobre o registro atual. Trocar o examinador ou a aptidão a invalida.

| Action                               | Entrada                                                                                | Retorno (`data`)                                          |
| ------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `getAsoReadinessAction`              | `examId`                                                                               | `{ items, checklist }`                                    |
| `listExamProceduresAction`           | `examId`                                                                               | procedimentos realizados                                  |
| `addExamProcedureAction`             | `examId, { code*, otherDescription?, performedAt* }`                                   | procedimento (`DUPLICATE` se repetido)                    |
| `removeExamProcedureAction`          | `examId, procedureId`                                                                  | —                                                         |
| `listAsoDocumentsAction`             | `examId`                                                                               | versões sem conteúdo                                      |
| `getAsoDocumentAction`               | `id`                                                                                   | versão com `content` e `contentSha256`                    |
| `generateAsoDocumentAction`          | `examId`                                                                               | versão arquivada (`preview`); com bloqueio → `VALIDATION` |
| `confirmExamCompanyOriginAction`     | `examId, { justification* }`                                                           | `{ id, companyId, companyOrigin: "confirmed" }` (owner)   |
| `listExaminerConclusionsAction`      | `examId`                                                                               | confirmações, da mais recente à mais antiga               |
| `confirmExaminerConclusionAction`    | `examId, { conclusion* }` (`fit` \| `unfit`)                                           | confirmação (só o examinador vinculado)                   |
| `setExamProcedureResultStatusAction` | `examId, procedureId, { resultStatus?, resultInterpretation? }`                        | procedimento com a nova situação/interpretação            |
| `listProcedureWaiversAction`         | `examId`                                                                               | dispensas e revogações, com autor e `revokedById`         |
| `recordProcedureWaiverAction`        | `examId, { code*, otherDescription?, reasonCategory*, normativeRef*, justification* }` | dispensa normativa (só o coordenador em vigor)            |
| `revokeProcedureWaiverAction`        | `examId, waiverId, { justification* }`                                                 | revogação (examinador ou coordenador em vigor)            |
| `canActAsPcmsoCoordinatorAction`     | `examId`                                                                               | `boolean` (só orienta a tela)                             |
| `canInterpretProcedureResultsAction` | `examId`                                                                               | `boolean` (examinador ou coordenador; só orienta a tela)  |
| `listProcedureReusesAction`          | `examId`                                                                               | aceites e revogações de aproveitamento, com `revokedById` |
| `recordProcedureReuseAction`         | `examId, { sourceProcedureId*, justification* }`                                       | aceite (só o coordenador em vigor)                        |
| `revokeProcedureReuseAction`         | `examId, reuseId, { justification* }`                                                  | revogação (só o coordenador em vigor)                     |

REST:

- `GET|POST /api/v1/health-exams/{id}/procedures` · `DELETE /api/v1/health-exams/{id}/procedures/{procedureId}`;
- `GET /api/v1/health-exams/{id}/aso-readiness`;
- `POST /api/v1/health-exams/{id}/company-origin` (`200`, owner);
- `GET|POST /api/v1/health-exams/{id}/examiner-conclusions` (`201`, examinador vinculado);
- `GET|POST /api/v1/health-exams/{id}/aso-documents` · `GET /api/v1/aso-documents/{id}`;
- `PUT /api/v1/health-exams/{id}/procedures/{procedureId}` (situação e interpretação do resultado, NOB-110/NOB-163);
- `GET|POST /api/v1/health-exams/{id}/procedure-waivers` · `POST /api/v1/health-exams/{id}/procedure-waivers/{waiverId}/revoke` (`201`, NOB-110);
- `GET|POST /api/v1/health-exams/{id}/procedure-reuses` · `POST /api/v1/health-exams/{id}/procedure-reuses/{reuseId}/revoke` (`201`, NOB-110);
- `GET /api/v1/health-exams/{id}/aso-documents/{docId}/pdf` (PDF da prévia arquivada, NOB-110).
- `GET /api/v1/health-exams/{id}/aso-documents/{docId}/signing-pdf` (versão para assinatura: mesmo conteúdo, sem "PRÉVIA"; só o examinador verificado; NOB-110, P1-01).

Tela: `/health-exams/{id}/aso`.

**Pendências do ASO (NOB-110, migration `0097_aso_pendencias_e_documento`).** Questionário 2026, P3: o
complementar previsto no plano aprovado **bloqueia** (antes era aviso) a prévia, a confirmação do
examinador e o fluxo A do ASO assinado. A mensagem diz o item exato e onde corrigir.

- exigência por **tipo de exame** (revisão clínica, migration `0101_medicina_correcoes_clinicas`): o item do plano só é exigido se `exam_types` inclui o tipo deste exame. Item legado sem tipos (plano anterior ao cronograma) é exigido em todo exame, com o aviso `plan_item_types_undefined_<código>` ao coordenador;
- `planned_not_done_<código>`: exigido neste tipo de exame e não realizado;
- `planned_result_pending_<código>`: realizado com resultado pendente (sempre bloqueia; vence a dispensa);
- `result_pending_<código>` (auditoria 12/12, C-02, migration `0107`): **qualquer** complementar registrado no exame com resultado pendente — fora do plano aprovado ou sem plano aprovado — ou aproveitado com aceite vigente e resultado pendente no exame de origem. **Decisão de produto**, alinhada à resposta do médico do PCMSO ("o ASO fica pendente até o exame ser realizado"); não é apresentada como obrigação normativa universal. Bloqueia a prévia, a confirmação do examinador, o registro do ASO assinado (fluxos A e B), a disponibilização ao trabalhador (`422`) e o S-2220 (`aso.result_pending`); o pedido de via física continua sendo registrado. Não há dispensa genérica: o registro feito por engano sai pela exclusão (antes da assinatura); dispensa só pela exceção normativa da lista fechada. O item d nunca lista como realizado um complementar com resultado pendente. Backstop no banco para o `app_runtime`: gatilhos `aso_documents_examiner_prerequisites`, `aso_examiner_conclusions_prerequisites` e `aso_signed_examiner_prerequisites` (`23514`, constraint `aso_examiner_prerequisites` → `422`) e a policy de entrega (`aso_exam_has_pending_result`, também no fluxo A);
- `planned_up_to_date_<código>` (aviso): no **periódico**, resultado disponível anterior do mesmo procedimento, na mesma empresa, dentro de `periodicity_months` do plano — "em dia (realizado em dd/mm/aaaa)", com o próximo vencimento. Não entra no item d do ASO;
- precedência: realizado > resultado pendente > aproveitado (aceito) > em dia > dispensado > não realizado;
- exceções:
  - **aproveitamento** (`aso_procedure_reuses`, só inclusão): **nunca automático**. No admissional, o complementar anterior do mesmo trabalhador, **na mesma empresa** (MED-07, decisão do produto, não da NR-7), mesmo código e descrição, com resultado disponível, nos 90 dias anteriores (NR-7 7.5.17) é só candidato ("disponível para aproveitamento — requer aceite do médico responsável"). Atende ao previsto depois do aceite explícito do coordenador do PCMSO em vigor, com justificativa ≥ 15 caracteres, referenciando a linha de `health_exam_procedures` de origem (`source_procedure_id`, sem FK; a validade é refeita na leitura). Examinador, owner, equipe e psicólogo não aceitam (servidor e RLS). Um aceite vigente por procedimento (gatilho); revogar é nova linha. Entra no ASO com a data original;
  - **dispensa médica** (`aso_procedure_waivers`): **só o coordenador do PCMSO em vigor**, pela conta vinculada com identidade verificada e profissão médico, e **só por exceção prevista na NR-7** (`reasonCategory: normative_exception` + `normativeRef` da lista fechada `NORMATIVE_EXCEPTIONS` em `domains/medicine/aso.ts`; hoje só `nr7_anexo2_4_1_1_audiometria` — NR-7 Anexo II, 4.1.1, audiometria `0281` no demissional com outra, do mesmo trabalhador na mesma empresa e com resultado disponível, realizada até 120 dias antes do desligamento, ou da data do exame quando não há desligamento anterior a ela). **NR-7 7.5.15 (Quadro 1) não está na lista:** sem um mapeamento curado Quadro 1 → Tabela 27 ela seria uma dispensa aberta (a 04-MATRIZ §73 registra que o Quadro 2 não tem essa dispensa). O mapeamento está **pendente**; na prática, a 7.5.15 já é coberta pelos tipos de exame do plano (o coordenador não marca "admissional" etc. num item do Quadro 1). O examinador segue o PCMSO e não dispensa (NR-7 7.5.4 d). Resultado pendente nunca é dispensado. Conferido no servidor, na RLS (base coordenador) e no gatilho `aso_procedure_waivers_normative_guard` (categoria, referência, tipo de exame, procedimento, janela de 120 dias da audiometria anterior e resultado pendente). Justificativa de 15 a 1.000 caracteres. Só inclusão; revogar é um novo registro (`revokes_id`, único), que volta a bloquear (revoga o examinador ou o coordenador, regra anterior). **Dispensa anterior à revisão clínica** (examinador, `not_required_on_occasion` ou sem `normative_ref`) fica no histórico como "dispensa anterior à revisão clínica — sem efeito" e não atende ao previsto. Ato clínico: exame ou funcionário com dispensa ou aproveitamento não é excluído (`IN_USE`). A justificativa não entra no ASO;
- **interpretação do resultado** (`health_exam_procedures.result_interpretation`, `normal` | `altered` | `null` = "não informado"): só com resultado disponível (`CHECK`). Dado clínico: **só o médico examinador do exame (`doctor_id`) ou o coordenador do PCMSO em vigor**, pela conta vinculada com identidade verificada (`actor_clinical_medico_ids`, profissão médico), registra ou muda a interpretação (no `POST` de procedimento e no `PUT`). Owner, equipe e psicólogo → `403` (servidor e gatilho `health_exam_procedures_interpretation_guard`, `42501`). A equipe registra o complementar sem interpretação e pode marcar o resultado como pendente (o que limpa a interpretação). Nunca no ASO nem no PDF;
- `clinical_exam_modality` (`in_person` | `remote`) é obrigatória na entrada do exame. Remoto bloqueia (`clinical_exam_remote`, CFM Res. 2.323/2022 art. 6º I e nota técnica ANAMT 2026). Exame legado sem modalidade (NULL) bloqueia (`clinical_exam_modality_missing`) até a equipe informar na edição.

**Conteúdo v4 e PDF da prévia.** `ASO_CONTENT_SCHEMA_VERSION = 4` acrescenta a referência do logo
da empresa (só o `path`; os bytes não entram no conteúdo nem no hash, que não dependem do storage), o RQE do examinador, a modalidade do exame clínico e os riscos por
grupo (psicossociais junto com ergonômicos: "Ergonômicos e psicossociais"). Sem dado clínico. As
prévias v1–v3 continuam abrindo e gerando PDF como foram arquivadas. O PDF
(`domains/medicine/aso-pdf-template.ts`) é montado do conteúdo **arquivado** (hash conferido), com a
marca "PRÉVIA — sem validade como ASO assinado", cabeçalho com razão social, CNPJ e logo (lido do
storage ao imprimir, só com caminho no leiaute do upload do tenant, `<org>/logos/<uuid>.png|jpg`, e
imagem PNG/JPEG/WebP; falhou, sai sem logo), seções a)–g) e rodapé `ASO_FOOTER_LAYOUT`: à esquerda o coordenador
(nome, CRM/UF, RQE) e a linha de assinatura do trabalhador; à direita a data do exame, o examinador
(nome, CRM/UF, RQE) e a linha de assinatura. Decisão editorial reversível (questionário 2026, P1);
nunca imprime assinatura.

Ficam fora (NOB-110):

- aprovação médica do leiaute final (MED-08; o PDF da NOB-110 é prévia);
- assinatura no PDF (o sistema não assina; MED-12);
- entrega digital pelo portal do trabalhador (NOB-122).

### ASO assinado (documento oficial) — NOB-163

> **Vigência única (lote 4, migration 0082):** por exame há no máximo **um** ASO assinado vigente (o que nenhum outro substitui). O banco impõe a regra também para SQL direto da role da aplicação e sob concorrência: gatilho `aso_signed_current_guard` (AFTER INSERT, depois da RLS, com `pg_advisory_xact_lock` do exame). Nova raiz com vigente existente → `DUPLICATE` (409) "Já existe um documento assinado vigente…"; use a substituição. Legado com mais de uma vigente (anterior à 0082) → nenhuma é escolhida: listagem sem vigente, substituição e entrega → `DUPLICATE` (409) pedindo regularização autorizada. Quem não pode gravar continua recebendo `FORBIDDEN` antes do conflito.

O ASO oficial é o PDF **assinado pelo médico examinador** (NR-7 7.5.19.1 g). O sistema **não assina** e não presume assinatura: registra o documento, o método e a conferência. Migration `0073_aso_signed_documents`; core `server/medicine/aso-signed-core.ts`; regras puras em `domains/medicine/aso-signed.ts`.

- **Fluxo A (`examiner`):**
  - só a conta do médico examinador do exame, com identidade verificada (`actor_clinical_medico_ids`, NOB-158);
  - CRM/UF do signatário iguais ao cadastro do examinador — conferência de **consistência**, que nunca autoriza sozinha (quem registra vem do `doctorId` do exame + conta vinculada e verificada);
  - prévia (`previewDocumentId`) do mesmo exame, com a mesma conclusão;
  - a prévia precisa ser a **mais recente** do exame **e** ainda a composição atual: o `content_sha256` dela tem de ser igual ao SHA-256 de `composeAso` sobre os dados de hoje (mesma montagem de `generateDocument`), sem bloqueio na conferência (espelho da regra do PCMSO assinado). Prévia antiga, exame editado depois da prévia (aptidão, data, tipo, examinador, exames complementares) ou conferência com bloqueio → `VALIDATION` "A prévia escolhida não corresponde mais ao exame (ou não é a mais recente). Gere uma nova prévia e assine-a." A conferência roda **antes do upload** (nada vai ao storage) e de novo no registro, com o exame travado (`FOR UPDATE`). A tela oferece só a prévia mais recente; as anteriores ficam em "Versões arquivadas".
  - **corrida no registro (auditoria C-01, Q-01):** o núcleo lê o carimbo dos fatos (exame, complementares, aproveitamentos, dispensas e revogações, conclusão, aptidões específicas, plano aplicável, profissão do examinador, última prévia) antes de montar a composição e enviar o arquivo; a gravação trava o escopo numa ordem fixa (trava consultiva da base médica da empresa → `FOR UPDATE` nos exames do trabalhador na empresa → `FOR SHARE` no trabalhador), relê o carimbo na mesma transação e recusa com `VALIDATION` ("Os dados do exame mudaram durante a operação…") se algo mudou. O upload fica fora da transação; registro recusado remove o arquivo enviado (falha na remoção vai para o log, sem dado clínico);
  - **backstop no banco (auditoria C-09, migration `0107`):** para o `app_runtime`, os gatilhos `aso_documents_examiner_prerequisites`, `aso_examiner_conclusions_prerequisites` e `aso_signed_examiner_prerequisites` recusam (`23514`, constraint `aso_examiner_prerequisites` → `422`) prévia, confirmação do examinador e ASO assinado pelo examinador sem médico examinador com profissão médico, sem exame clínico presencial (legado sem modalidade também) ou com resultado pendente registrado; no ASO assinado, também prévia que não é a última, conclusão diferente da prévia e conclusão que não é a do profissional competente (aptidão registrada apto/inapto ou, no "apto com restrição", a confirmação mais recente do examinador atual). A autoria (conta vinculada, identidade verificada, profissão médico) segue na policy por `actor_clinical_medico_ids`. A integridade do conteúdo da prévia frente aos dados de hoje (`content_sha256` × `composeAso`) continua só no app (o banco não recompõe o ASO);
- **Registro clínico do atendimento (NOB-110 F2b, migration `0110`; NR-7 7.6.1, CEM art. 87):**
  - todo ASO do fluxo A (inclusive a substituição) e toda confirmação de apto/inapto exigem o registro do atendimento no prontuário do exame feito pelo **próprio examinador atual**: ao menos uma nota `clinician` com `authored_by_medico_id = health_exams.doctor_id`. Nota da coordenação e observação legada não contam; o conteúdo nunca é lido nem medido (sigilo);
  - sem o registro → `VALIDATION` (`422`), conferido com o exame travado, depois da autorização (outro médico continua recebendo `403`) e dos pré-requisitos clínicos. Troca de examinador: a nota do anterior não vale para o novo;
  - a **prévia** não é bloqueada: a conferência traz só o aviso `examiner_clinical_record_missing` (item g). O aviso fica **fora** do conteúdo da prévia (o ASO não fala do prontuário), então registrar o atendimento depois não desatualiza a prévia já gerada;
  - backstop no banco para o `app_runtime`: gatilhos `aso_signed_examiner_record` e `aso_examiner_conclusions_record_guard` (função `aso_examiner_record_guard`, `23514`, constraints `aso_signed_examiner_record` / `aso_conclusion_examiner_record` → `422`). Coerentes com o C-09: autorização primeiro (linha que a policy recusaria recebe `42501` da RLS) e disparo depois do gatilho de pré-requisitos. A existência vem de `health_exam_examiner_note_at(org, exame)` (`SECURITY DEFINER`, `search_path` fixo, só a data da primeira nota, `42501` fora do tenant da sessão);
  - `GET .../signed-asos` traz `clinicalRecordStatus`, derivado na leitura: `present` (nota até o registro do ASO; empate conta), `late` ("posterior à assinatura", nota escrita depois, com a data real), `missing` ("ausente (legado)", ASO anterior à 0110 sem nota) e `not_applicable` (fluxo B: o prontuário fica na clínica). Nada é gravado para o legado e o acesso histórico continua; o sistema não cria nota, texto nem autoria;
  - a existência da nota **não** entra no carimbo dos fatos (C-01) nem na impressão digital intrínseca (v2): é monotônica (notas só de inclusão, FK `RESTRICT`) e é conferida de novo sob a trava; incluí-la faria uma nota posterior desatualizar um ASO assinado que não depende dela. Não há v3;
  - exame anulado (0108): registro do ASO e confirmação → `422` (antes, só o gatilho do banco recusava, com erro genérico); a situação e o prontuário continuam acessíveis.
- **Formato do CRM (NOB-110):**
  - `signerRegistration` aceita dígitos com ponto, hífen, barra ou espaço (até 10 dígitos); letras são recusadas (a UF vai em `signerUf`, sem diferenciar maiúsculas);
  - a conferência com o cadastro usa a forma canônica (`canonicalRegistrationNumber` em `domains/pgr/medicos.ts`): tira só os separadores e mantém os dígitos como estão — `12.345` = `12345`, mas `012345` ≠ `12345`;
  - no fluxo A, o documento grava o CRM/UF **como estão no cadastro** do examinador (o que a prévia imprime e o que a RLS confere por igualdade exata). O cadastro nunca é reescrito;
  - cadastro com letras ou outros caracteres no CRM (ex.: `12345-MA`, `CRM 12.345/MA`) não é adivinhado: o registro é recusado (`VALIDATION`) até o escritório corrigir o cadastro — o que, pela NOB-158, exige nova verificação de identidade;
  - a verificação de identidade (NOB-158) continua comparando o CRM conferido com o cadastro por igualdade exata.
- **Fluxo B (`external_clinic`):** a equipe do escritório (owner ou colaborador) arquiva o ASO assinado entregue pela clínica, com o signatário como consta no documento. Sem prévia.
- **Conferência de 6 campos do ASO externo (NOB-163, questionário P4; migration `0098_aso_externo_conferencia`; regras puras em `domains/medicine/aso-external-conference.ts`):**
  - o fluxo B exige, **como impressos no documento**, `docWorkerName`, `docWorkerCpf`, `docCompanyCnpj`, `docExamType` e `docExamDate` (o examinador são os campos `signer*`). A tela mostra os valores do exame ao lado só para comparação, sem preencher o documento;
  - `externalAsoDivergences` compara: nome do trabalhador (sem acentos, maiúsculas e espaços extras), CPF (só dígitos) e CNPJ (sem máscara e em maiúsculas, **com as letras do CNPJ alfanumérico** — §13, 0124: comparar só os dígitos confundia empresas e recusava o alfanumérico; `docCompanyCnpj` aceita 12 letras/números + 2 dígitos, e o CHECK e `aso_external_conference_problem` seguem a mesma regra; CNPJ da empresa do exame — ou o CAEPF, quando é a inscrição escolhida no cadastro, NOB-110 F6c1: `docCompanyCnpj` recebe o número impresso, a mensagem diz "CAEPF da empresa" e o banco grava `doc_company_registration_type`; a função `aso_external_conference_problem` confere pelo tipo; para CNPJ nada muda. `doc_company_registration_type` é **registro histórico** — o tipo em que o número impresso foi conferido, usado para rotular o documento na tela; a reconferência usa a inscrição **atual** da empresa: trocar CNPJ ↔ CAEPF, como trocar o número, deixa o ASO externo desatualizado e a reconferência mostra "CAEPF da empresa: no exame …; no documento …"), tipo, data (= `performed_at`) e CRM/UF do examinador (`compareProfessionalRegistration` contra o médico do exame; exame sem médico → "examinador não registrado no exame");
  - qualquer divergência desses 6 campos — **inclusive a conclusão** do documento diferente da aptidão registrada, e exame "apto com restrição" — é de **cadastro**: o registro é recusado (`VALIDATION`), com a lista campo a campo (exame × documento), o CPF mascarado e, na conclusão, a orientação "corrija a aptidão do exame para refletir o documento, ou o documento está errado" (revisão clínica, 0101). Ninguém libera divergência de cadastro;
  - complementar previsto no plano aprovado ainda não atendido neste exame (não registrado ou com `result_status='pending'`; aproveitamento aceito, em dia e dispensa normativa atendem — mesma conta da NOB-110) também **recusa o registro** (`field: complementary`, P3: o ASO fica pendente até o exame ser realizado). Apurado no app (antes do upload e de novo com o exame travado);
  - **pendência clínica** é só o complementar com resultado disponível e interpretação **alterada ou não informada** (`result_interpretation IS DISTINCT FROM 'normal'`, deste exame ou do aproveitado com aceite vigente; `field: alteredResult`, `found` "resultado alterado" ou "interpretação do resultado não informada"; sigilo, NOB-110: na resposta, só o examinador do exame e o coordenador em vigor recebem esse motivo — para os demais `found` vem "interpretação restrita à equipe clínica", na conferência prévia, no registro e na lista; o instantâneo gravado não muda). Conservador: só `normal`, registrado por médico, dispensa a revisão. Mesma regra no app (`alteredComplementary`) e no banco (`aso_exam_needs_clinical_review`). O registro é aceito com `clinical_release_required` e o instantâneo `clinical_pendencies`, mas o ASO **não é efetivo** (`externalStatus: pending_clinical_release`, `effective: false`): não pode ser disponibilizado ao trabalhador (servidor e policy `aso_deliveries_insert`; correção e revisão de evidência seguem valendo). O pedido de via física é sempre registrado (auditoria C-04, abaixo). As pendências gravadas vêm da releitura com o exame travado, não da leitura antes do upload;
  - **revisão clínica derivada** (0101): se, depois do registro, a interpretação de um complementar passa a alterada ou fica sem interpretação (ou um aproveitamento com fonte assim é aceito) e não há liberação vigente, o ASO **deixa de ser efetivo**: `externalStatus: pending_clinical_review` ("pendente de revisão clínica"), entrega bloqueada (servidor e policy `aso_deliveries_insert`); o pedido de via física continua sendo registrado (C-04). Derivado na leitura; o documento assinado não muda;
  - **resultado pendente** (0101): complementar previsto não registrado ou QUALQUER complementar com `result_status='pending'` (no exame ou no aproveitado com aceite) recusa o registro e, se acontecer depois (ex.: a equipe volta o resultado a pendente), o ASO **deixa de ser efetivo mesmo com liberação**: `externalStatus: pending_result` ("pendente de resultado"), entrega bloqueada; o pedido de via física continua sendo registrado (C-04). No banco: `aso_exam_has_pending_result`, usada pelo gatilho de registro, pelo de liberação e pela policy `aso_deliveries_insert`; o "previsto não registrado" depende do plano aprovado e é só do app, **no registro e na liberação** — depois do registro, só o pendente **registrado** tira a efetividade (auditoria C-03: plano novo ou GES novo não; a exclusão do complementar depois do ASO assinado é barrada, abaixo);
  - **exclusão de complementar** (0101): recusada (`IN_USE`, `409`) quando o exame já tem ASO assinado (qualquer versão) ou quando o complementar é fonte de aproveitamento com aceite vigente — no servidor e no gatilho `health_exam_procedures_delete_guard` (`23503`, constraint `health_exam_procedures_in_use`). A correção é pela situação do resultado ou pela substituição do ASO. **Exclusão do exame de origem** (0106, NOB-110 revisão integrada A5): `DELETE /api/v1/health-exams/{id}` do exame cujo complementar é fonte de aproveitamento vigente é recusado (`IN_USE`, `409`) no servidor e no gatilho `health_exams_delete_guard` (`23503`, constraint `health_exams_in_use`) — a FK do complementar é CASCADE e a ação referencial roda como dono da tabela, então o gatilho do complementar não barrava a cascata e o aceite ficava apontando para um procedimento inexistente. A conferência do gatilho fica numa função `SECURITY DEFINER` (`health_exam_is_active_reuse_source`, só o EXISTS, só para o tenant da sessão e só linhas do mesmo `org_id`), para a RLS de acesso ao módulo não esconder os aceites. **Resíduo:** o gatilho do complementar (`health_exam_procedures_delete_guard`, 0101, de PR anterior) continua `SECURITY INVOKER`. Revogado o aceite, o exame de origem volta a ser excluível. **Desde a 0108 (NOB-110 F2a)** nenhum exame é excluído pelo app (sem `DELETE` para `app_runtime`, `42501`) e as FKs são `RESTRICT`: o gatilho da 0106 fica como defesa extra, e a anulação da origem com aceite vigente é recusada (`409`). Aceite legado cuja origem já não existe não atende ao previsto e bloqueia o S-2220 (`procedure.reuse_source_missing`);
  - **coordenador signatário**: nada é automático. Mesmo quando o signatário é o coordenador do PCMSO em vigor, o registro fica pendente; o próprio coordenador-signatário registra, pela conta dele, a **"Avaliação dos resultados pelo próprio médico examinador (coordenador do PCMSO)"** (`aso_external_releases.kind = examiner_attestation`, `externalStatus: examiner_attested`). Nunca muda a conclusão nem a autoria;
  - o gatilho `aso_signed_external_conference_guard` (SECURITY INVOKER, redefinido na 0101) garante no banco: campos do documento presentes, CPF/CNPJ/tipo/data/CRM-UF e conclusão iguais aos do exame, e — com complementar a revisar no exame — a pendência marcada;
  - exame clínico **remoto** (telemedicina): registro recusado (`VALIDATION`), **não liberável** (CFM Res. 2.323/2022 art. 6º I); exame sem modalidade (legado): recusado pedindo que a equipe informe a modalidade antes. Conferido no app (antes do upload e de novo com o exame travado) e no gatilho;
  - nome do médico no documento diferente do cadastro (após normalização) com CRM/UF conferindo: só **aviso** (`warnings` da conferência prévia), não bloqueia nem é gravado;
  - legado (registrado antes da 0098, sem os campos do documento): continua valendo, com `externalStatus: legacy` e o aviso "registrado antes da conferência de 6 campos";
  - desatualização (MED-11) do ASO externo conferido: refaz a conferência dos 6 campos com os dados de hoje; divergência de cadastro (inclusive a conclusão) marca `outdated`. Complementar registrado ou interpretado depois não desatualiza o documento — mas a interpretação alterada ou ausente sem liberação deixa o ASO pendente de revisão clínica (acima). Registro anterior à revisão clínica com conclusão divergente aparece desatualizado: a correção é a substituição.
- **Liberação clínica pelo coordenador do PCMSO (tabela `aso_external_releases`, só inclusão):**
  - só o médico (CRM) com acesso clínico efetivo e identidade verificada que é o coordenador do PCMSO **em vigor hoje** na empresa do exame (mesma regra de `aso_procedure_waivers`, base coordenador). Owner, equipe, psicólogo e outros médicos — inclusive o examinador — recebem `FORBIDDEN` (também na RLS);
  - tipo do ato (`kind`, decidido no servidor e conferido na RLS): o coordenador **não** é o examinador do exame nem o signatário → `coordinator_release` (liberação clínica); o coordenador **é o signatário** (mesmo CRM/UF) → `examiner_attestation` (avaliação dos resultados pelo próprio examinador); o coordenador é o examinador do exame (`medico_id`) mas não o signatário → `FORBIDDEN` (sem autoliberação, e só o signatário atesta);
  - justificativa de pelo menos 15 caracteres; uma liberação vigente por ASO (gatilho `aso_external_releases_guard`); só para o ASO vigente (não substituído); revogação = nova linha `revoked` que aponta a liberação (FK composta + índice único), e o ASO volta a ficar pendente;
  - o banco confere de novo na inclusão (gatilho `aso_external_releases_conference_guard`): os 6 campos pela mesma função do registro (`aso_external_conference_problem`) e nenhum resultado pendente — SQL direto do coordenador não libera documento que não confere mais com o exame (`23514`, constraint `aso_external_releases_conference` → `VALIDATION`);
  - a liberação **confere de novo**, com o exame travado: exame clínico presencial, os **6 campos do documento contra o exame atual** (`externalAsoDivergences`, inclusive a conclusão × aptidão — linha legada da 0098 ou aptidão editada depois do registro), nenhum complementar previsto faltando ou com resultado pendente e ainda há complementar a revisar (alterado ou sem interpretação). Fora disso é recusada (`VALIDATION`): pendência registrada antes da revisão clínica (ex.: conclusão diferente) não é liberável — corrija o exame e substitua o ASO;
  - **liberação vinculada ao conjunto revisado** (0106, NOB-110, revisão integrada A1): `reviewed_fingerprint` = `aso_exam_review_fingerprint(org, exame)`, SHA-256 determinístico dos complementares do exame (id, situação e interpretação do resultado) e dos aproveitados com aceite vigente (id do aceite, complementar de origem, situação e interpretação). **É o que o coordenador viu:** a listagem do ASO assinado traz `reviewFingerprint` no ASO externo conferido; a tela o envia (campo oculto) e o `POST .../external-releases` exige `reviewedFingerprint` (64 hexadecimais; não é segredo). Com o exame travado o servidor confere que ainda é o de hoje, e o gatilho `aso_external_releases_conference_guard` confere de novo (nunca sobrescreve o valor do cliente): diferente ou ausente → `422` "O estado clínico mudou desde que você abriu a tela; revise novamente." (SQL direto: `23514`, constraint `aso_external_releases_fingerprint`). **Nada a liberar** (ASO conferido, sem pendência registrada nem complementar a revisar hoje — por exemplo, nova tentativa depois que o alterado virou normal): `422` "Não há pendência clínica a liberar", em vez do `403` da RLS. A liberação **só vale enquanto a impressão digital de hoje for igual**: complementar novo, resultado que muda para alterado ou sem interpretação (ou volta a normal), complementar excluído ou aproveitamento aceito/revogado depois da liberação → o ASO volta a `pending_clinical_review` (não efetivo, sem entrega, sem S-2220), com `supersededRelease` na listagem e aviso na tela. App (`externalReleaseInForce`, que lê a mesma função do banco) e policy `aso_deliveries_insert` aplicam a mesma regra. O coordenador revisa o estado atual e libera de novo; a liberação superada é revogada na mesma transação (histórico preservado, uma vigente). **Legado:** liberações anteriores à 0106 ficam com `reviewed_fingerprint` NULL e **nunca conferem** (lado seguro): o ASO externo liberado antes volta a pedir a liberação do coordenador em vigor;
  - a liberação **nunca** altera o documento assinado (signatário, conclusão e autoria continuam do examinador). Texto na tela: "Liberação clínica pelo coordenador do PCMSO — a conclusão continua sendo do médico examinador {nome}, CRM {crm}/{uf}".
- **Conferência obrigatória (`verificationReference`):**
  - ICP-Brasil ou plataforma: referência do validador (ex.: Verificador ITI);
  - manual: local de guarda do original físico.
- **Integridade:** PDF conferido pelo cabeçalho, até 25 MB. SHA-256 calculado no servidor. Bucket privado `documents`, caminho `{org}/aso-assinados/{exame}/{id}.pdf`, nunca vindo do cliente. Se o registro falha, o arquivo é removido.
- **Substituição (MED-11):**
  - com documento vigente, o novo registro precisa de `replacesId` (o vigente) e `replaceReason` (pelo menos 10 caracteres);
  - cada documento é substituído no máximo uma vez (índice único);
  - a substituição fica no mesmo exame (FK composta);
  - o anterior continua acessível.
- **ASO vigente divergente do exame (MED-11):** a edição do exame (aptidão, data, tipo, examinador) e dos exames complementares continua livre — bloquear impediria a própria correção, que exige nova prévia. Em vez disso, `listSignedAsos` marca o **vigente** com `outdated` (e, desde a 0106, o vigente desatualizado ou não comparável não gera S-2220; a entrega só é recusada por fato intrínseco do exame — ver "Entrega do ASO") (`signedAsoOutdated` em `domains/medicine/aso-signed.ts`):
  - fluxo A: só mudança real (NOB-110):
    - conferência com bloqueio hoje: `outdated: false`, `outdatedComparable: false` e `notComparableReason: "conference_blocked"` (a tela diz que a comparação não foi possível; a conferência mostra os bloqueios);
    - prévia assinada de versão de esquema anterior à atual (ex.: v3 depois da v4): compara só os fatos estáveis (`asoStableFacts`: trabalhador e CPF, empresa, tipo e data do exame, CRM/UF do examinador, conclusão, conjunto de riscos e de complementares deste exame e, à parte, dos **aproveitados** de exame anterior), não o hash. **Aproveitamento (0106, NOB-110 revisão integrada A6):** prévia v4+ registra a origem de cada complementar, então aceitar, revogar ou trocar a origem de um aproveitamento depois da assinatura desatualiza o ASO (`outdated: true`); prévia v1–v3 não registrava aproveitamento — diante de um aproveitamento vigente hoje a comparação é **não comparável** (`outdatedComparable: false`, `notComparableReason: "reuse_after_preview"`, lado seguro: bloqueia o S-2220 até a substituição do ASO; a entrega segue só a impressão digital dos fatos intrínsecos, A3 — auditoria Q-08: o texto anterior dizia que bloqueava a entrega, o que o código não fazia desde a revisão A3), salvo se outro fato estável já mudou (aí `outdated: true`);
    - mesma versão: `true` quando o SHA-256 da prévia assinada difere da composição atual;
  - fluxo B (sem prévia): `true` só quando o exame tem apto/inapto efetivo (registrado ou confirmado pelo examinador) diferente da conclusão do documento; "apto com restrição" sem confirmação não é comparado;
  - os substituídos não levam o campo. A tela mostra "Os dados do exame mudaram depois do ASO assinado vigente. Gere nova prévia, colha a assinatura e registre a substituição." O documento assinado nunca é alterado.
- **Só inclusão:** sem UPDATE ou DELETE para o `app_runtime`. Conclusão só `fit` ou `unfit`. O histórico bloqueia a exclusão do exame e do funcionário (`IN_USE`).
- **RLS:** isolamento por tenant, módulo Medicina da empresa e policy de inclusão por fluxo (a mesma regra do servidor).

| Action                            | Entrada                                          | Retorno                                                                                               |
| --------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `listSignedAsosAction`            | `examId`                                         | documentos com `replacedById` (cadeia) e `outdated` no vigente                                        |
| `registerSignedAsoAction`         | `examId, FormData` (`file` + campos acima)       | documento registrado                                                                                  |
| `getSignedAsoDownloadAction`      | `id`                                             | `{ url, expiresInSeconds, sha256 }`                                                                   |
| `getExternalConferenceExamAction` | `examId`                                         | dados do exame para comparar (CPF mascarado)                                                          |
| `previewExternalConferenceAction` | `examId, input`                                  | `{ divergences, warnings, modalityProblem, canRegister, clinicalReleaseRequired, exam }` (sem gravar) |
| `canReleaseExternalAsoAction`     | `examId`                                         | `coordinator_release` \| `examiner_attestation` \| `null` (só orienta a tela)                         |
| `listExternalReleasesAction`      | `examId, signedId`                               | liberações e revogações, com `revokedById`                                                            |
| `recordExternalReleaseAction`     | `examId, signedId, { justification }`            | liberação (auditada)                                                                                  |
| `revokeExternalReleaseAction`     | `examId, signedId, releaseId, { justification }` | revogação (auditada)                                                                                  |

Cada documento da lista também traz `docFacts` (CPF mascarado), `clinicalPendencies`, `externalStatus` (`not_applicable` \| `legacy` \| `conferred` \| `pending_clinical_release` \| `pending_clinical_review` \| `pending_result` \| `clinically_released` \| `examiner_attested`), `effective` e `activeRelease` (com `kind`).

REST:

- `GET|POST /api/v1/health-exams/{id}/signed-asos` (POST multipart, `201`);
- `GET /api/v1/signed-asos/{id}/download`;
- `GET|POST /api/v1/health-exams/{id}/signed-asos/external-conference` (POST conferência prévia, `200`, sem gravar);
- `GET|POST /api/v1/health-exams/{id}/signed-asos/{signedId}/external-releases` (POST `201`) · `POST …/external-releases/{releaseId}/revoke` (`201`).

Tela: seção "ASO assinado (documento oficial)" em `/health-exams/{id}/aso`.

### S-2220 a partir do ASO assinado — `actions/esocial/s2220.ts` (NOB-140)

Gera o XML do S-2220 (evtMonit, leiaute S-1.3 até a NT 08/2026) do ASO assinado vigente, valida no XSD oficial e grava o evento como **rascunho** (`draft`) em `esocial_events`, com `reference_id` = id do ASO assinado. **Não assina, não usa certificado e não transmite**: o rascunho não entra no lote simulado (que só pega `pending`).

- **Quem:** equipe do escritório (`officeAction`/`restHandler`; cliente → `403`). O acesso ao ASO segue o módulo de Medicina da empresa (RLS); outro tenant → `404`.
- **Elegibilidade (`422`):** só o ASO assinado vigente (não substituído), que ainda corresponde ao exame (`outdated` falso e comparável) e efetivo (fluxo B com liberação clínica quando exigida). ASO externo pendente de revisão ou de resultado não é elegível.
- **Campos:** `ideEmpregador` = raiz do CNPJ da empresa do exame (ou CPF do empregador pessoa física, ver abaixo); `ideVinculo` = CPF e matrícula do funcionário; `tpExameOcup` pelo tipo do exame (0 admissional, 1 periódico, 2 retorno, 3 mudança de função, 9 demissional); `dtAso` = data de assinatura; `resAso` = apto/inapto do documento assinado; `exame` = avaliação clínica 0295 na data do exame + complementares do exame e aproveitados (código da Tabela 27; `obsProc` nos códigos genéricos 0583, 0998, 0999, 1128, 1230, 1992–1999 e 9999, com a descrição do "outros"; `ordExame` na audiometria 0281, informado na geração); `medico` = signatário do ASO; `respMonit` = coordenador do PCMSO em vigor na data do exame, quando houver (sem `cpfResp`). `tpAmb` vem da configuração do eSocial (sem configuração: homologação). Não entram: `indResult` (opcional; resultado é dado clínico), observações clínicas, condições crônicas e aptidões específicas (não existem no leiaute).
- **Dado ausente bloqueia (`422`, chave em `fields`):** CNPJ ausente ou inválido, CPF inválido, matrícula ausente, CRM/UF do signatário ou do coordenador inválidos, coordenadores sobrepostos, código genérico sem descrição, audiometria sem ordem, exame depois da data do ASO, mais de 99 exames.
- **Regras locais do leiaute (`422`):** `dtAso` futura; admissional (`tpExameOcup` 0) quando já existe S-2220 de outro exame do funcionário com `dtAso` anterior (`aso.admissional_order`); fora do admissional, `dtAso` anterior à data de admissão cadastrada (`aso.before_admission`). O sistema não modela contrato: funcionário = vínculo.
- **XSD (só na geração):** pacote com a maior data de produção ≤ data de geração (São Paulo); pacotes em `src/shared/domains/esocial/xsd/` (README com origem e hashes). Só a ausência de `ds:Signature` é tolerada. **Contrato do XSD recusado:** `200` com `{ xml, schemaVersion, problems: [...], eventId: null, status: null }`; nada é gravado nem apagado (o rascunho anterior, se houver, fica como estava). O GET e a tela mostram o evento como gravado (situação e data da geração), sem revalidar a cada leitura: rascunho só é gravado depois de passar no XSD.
- **Rascunho desatualizado (NOB-110, revisão integrada A2):** o GET devolve também `stale` e `staleReasons`. O rascunho **não é apagado** e sai com `stale: true` quando (a) o ASO, hoje, não geraria S-2220 (desatualizado, não comparável, não efetivo, substituído — mesma elegibilidade da geração, com os dados de hoje) **ou** (b) os dados de entrada do evento mudaram depois da geração: o carimbo `asoExamFactsStamp` (exame, trabalhador, empresa, examinador, complementares, dispensas, aproveitamentos, confirmação e aptidões específicas) é gravado com o rascunho (`esocial_events.input_stamp`, 0106) e comparado com o de hoje — complementar novo (mesmo normal), resultado ou aproveitamento aceito → `exam.changed_after_generation`. Rascunho anterior à 0106 (sem carimbo): `draft.without_input_stamp` (lado seguro: gere de novo). **Carimbo v2 (NOB-110, auditoria Q-02/Q-03):** rascunho gerado a partir desta versão grava `s2220-v2:<sha256>` (`domains/esocial/s2220-stamp.ts`) dos fatos que vão ao XML, na forma em que entram nele, e só deles: ambiente (`tpAmb`), raiz do CNPJ, CPF e matrícula, tipo e data do exame, data, conclusão e médico do ASO assinado, procedimentos (do exame e os aproveitados: código, descrição do "outros" e data) e o coordenador em vigor na data do exame (`respMonit`: nome, CRM e UF; o cadastro não tem CPF/NIS do responsável e o XML não os leva). Antes ficavam de fora matrícula, ambiente, ASO assinado e coordenador, e entravam os complementares de todos os outros exames do trabalhador (exame posterior desatualizava rascunho antigo). A gravação recalcula o v2 com o exame travado (`s2220InputStampTx`) e recusa se difere do usado no XML (`exam.changed`), além da conferência dos fatos do ASO. Rascunho com carimbo v1 (`asoExamFactsStamp`, 0106) continua comparado pela regra antiga, nunca recalculado em silêncio pela nova. A tela mostra "desatualizado — ASO alterado após a geração; gere novamente" com os motivos. Evento fora de rascunho: `stale: false`.
- **Concorrência e substituição:** a gravação roda numa transação travada pelo **exame** (lock transacional por exame + exame lido com `FOR SHARE`, que espera o registro de ASO substituto, que trava o exame com `FOR UPDATE`) e refaz a conferência (documento do exame, vigente, não substituído, efetivo e, no fluxo B, não desatualizado — os 6 campos e as aptidões refeitos na transação) antes de gravar. Os dados do exame são lidos antes da conferência e **relidos na transação travada**: se o carimbo deles (`asoExamFactsStamp`: exame, trabalhador, empresa, examinador, complementares, dispensas, aproveitamentos, confirmação e aptidões específicas) mudou, a gravação é recusada (`422`, `exam.changed`) e nada é gravado — o XML gravado e a desatualização do fluxo A (composição do ASO, que lê riscos e plano fora da transação; conexão única do pooler) valem para o exame travado. Limitação documentada: mudança só nas fontes de risco ou no plano entre a conferência e a gravação não é relida na transação. O registro do ASO substituto (fluxos A e B) apaga, na mesma transação, os **rascunhos** de S-2220 do substituído; evento fora de rascunho nunca é apagado.
- **Idempotência:** um evento por ASO assinado. Gerar de novo substitui o XML do rascunho (mesmo `eventId`; a tabela não versiona o payload). Evento do mesmo ASO já fora de rascunho → `422` (`event.status`).
- **Retificação fora do escopo (`422`, `event.retification`):** se um ASO substituído do exame já tem S-2220 fora de rascunho (pendente, enviado…), gerar o do substituto é recusado: "Já existe S-2220 enviado/pendente para o ASO substituído; a retificação (indRetif 2 + nrRecibo) depende da transmissão, fora do escopo." O XML sempre sai com `indRetif` 1; o sistema não simula retificação.
- **Id do evento:** `ID` + `tpInsc` + raiz do CNPJ com zeros (14) + data/hora de São Paulo + sequencial de 5 dígitos sorteado; na transação que grava, com lock pelo próprio Id, o sistema confere se outro evento do tenant já usa o Id e sorteia outro sequencial se usar.
- **Empregador pessoa física (NOB-110 F6c1):** empresa com CAEPF escolhido sai com `ideEmpregador` `tpInsc` 2 e `nrInsc` = CPF do empregador (`employerCpf`, 11 dígitos), como manda o XSD (`T_ideEmpregador` só aceita CNPJ ou CPF; o CAEPF não é `ideEmpregador`). Sem o CPF ou com DV inválido → `422` (`employer.cpf`). Id do evento com `ID2` + CPF completado com zeros até 14 posições (a conferir com o manual). O carimbo v2 usa o CPF nesse caso; para CNPJ não muda. Nada é transmitido.
- **Limitações:** empregador por CNPJ (`tpInsc` 1, raiz de 8 dígitos) ou pelo CPF do empregador pessoa física (`tpInsc` 2); órgão público com `nrInsc` de 14 dígitos não é suportado, porque a configuração do eSocial não guarda a natureza jurídica do empregador (`taxClassification` é texto livre). Caracteres inválidos no XML 1.0 (controle, exceto tab/LF/CR) são removidos dos textos.

| Action                             | Entrada                                   | Retorno                                                                           |
| ---------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------- |
| `generateS2220FromSignedAsoAction` | `examId, signedId, { audiometryOrders? }` | `{ xml, schemaVersion, problems, eventId, status }` (auditada)                    |
| `getS2220ForSignedAsoAction`       | `examId, signedId`                        | `{ eventId, status, xml, createdAt, updatedAt }` ou `null` (sem revalidar no XSD) |

REST: `GET|POST /api/v1/health-exams/{id}/signed-asos/{signedId}/s2220`. Tela: botão "Gerar S-2220 (sem transmissão)" na seção do ASO assinado.

### Entrega do ASO ao trabalhador — NOB-165

NR-7 7.5.19: o ASO é disponibilizado ao empregado, com comprovação, e fornecido em meio físico quando ele pedir (MED-13). Migration `0074_aso_deliveries`; core `server/medicine/aso-delivery-core.ts`; regras puras em `domains/medicine/aso-delivery.ts`.

- **Vínculo:** cada evento aponta o ASO **assinado vigente** e o SHA-256 dele, lidos do banco. A prévia nunca é entregue. A FK composta prende o evento ao exame e ao tenant; a policy confere trabalhador do exame, hash e documento não substituído.
- **ASO desatualizado por fato intrínseco não é disponibilizado (0106, NOB-110, revisão integrada A3 — decisão de produto):** `made_available` é recusado (`422`) quando o ASO vigente não corresponde mais aos fatos **intrínsecos** do exame; a correção é a substituição. **O pedido de via física (`physical_copy_requested`) é sempre registrado** (auditoria C-04, migration `0107`): com pendência, divergência, desatualização ou ASO não efetivo, app e policy aceitam o pedido — é a manifestação do trabalhador (NR-7 7.5.19), não ato clínico nem entrega, e nunca é apagado (só inclusão; a correção é um `voided` com motivo). Até a 0106 o pedido era recusado sem ASO efetivo, e a trilha se perdia. Registrar o pedido **não** torna o ASO válido: quando o ASO vigente ainda não pode ser entregue, a resposta (`201`) traz `pendingNotice` com o motivo e o que resolver, e a tela oferece só o pedido. Continua exigindo ASO assinado vigente (a prévia não é ASO). Riscos do PGR, GES/função **atuais** do trabalhador, dados da empresa, sobreposição de coordenadores e itens novos do plano **não** impedem a entrega de um ASO já assinado: ficam só como aviso de desatualização (MED-11, `outdated`/`outdatedComparable` na listagem). A correção (`voided`) e a conferência de comprovante seguem livres. Fatos intrínsecos e onde são conferidos:
  - **fluxo A:** `aso_signed_documents.exam_fingerprint`, gravada pelo banco no registro (gatilho `aso_signed_exam_fingerprint`; o cliente não escolhe) = `aso_exam_intrinsic_fingerprint(org, exame)`: tipo, data, modalidade do exame clínico, examinador e aptidão; conclusões confirmadas pelo examinador; aptidões específicas (e trocas de examinador); complementares com situação e interpretação do resultado e aproveitamentos (`aso_exam_review_fingerprint`). A de hoje diferente → recusa, no app com o exame travado (`FOR UPDATE`) e na policy `aso_deliveries_insert` (`42501`). No fluxo A não há conferência só no app: app (`deliveryOutdatedTx`) e banco usam a mesma impressão intrínseca (auditoria C-11; a limitação residual que existe — nome normalizado, aptidões específicas impressas × registradas e previsto não registrado — é do fluxo B, tratada abaixo). **Legado:** ASOs do fluxo A registrados antes da 0106 recebem na migration a impressão digital do dia como referência (antes nada impedia a entrega; o aviso MED-11 continua mostrando o que já tinha mudado). **Versão (auditoria M-02, migration `0107`):** a impressão é versionada (`exam_fingerprint_version`, gravada pelo banco). A v1 (até a 0106; versão `NULL`) convertia a data com `::text`, sujeita ao DateStyle da sessão: a 0107 fixa `DateStyle = ISO, MDY` (o padrão com que as impressões existentes foram calculadas) e `TimeZone = UTC` na função, sem recalcular nenhuma impressão histórica — ASO v1 continua comparado pela regra v1. ASO registrado a partir da 0107 grava a v2 (`aso_exam_intrinsic_fingerprint_v2`: data com `to_char('YYYY-MM-DD')`, DateStyle e fuso fixos). App e policy comparam pela versão gravada (`aso_exam_intrinsic_fingerprint_at`); versão desconhecida não é verificável e a disponibilização é recusada. **Dispensas (auditoria C-10):** a v2 inclui as dispensas e revogações do exame (todas as linhas) e, havendo dispensa, a data de desligamento do trabalhador (referência da janela do Anexo II 4.1.1): dispensa revogada ou que perde efeito depois da assinatura impede disponibilizar até a substituição. No ASO v1 (sem versão), que não cobria dispensas, qualquer dispensa ou revogação registrada depois do registro do ASO impede disponibilizar (app e policy). O documento e a impressão gravada não mudam;
  - **fluxo B conferido:** liberação clínica com a impressão do conjunto revisado (A1) e a conferência de 6 campos do documento (`aso_external_conference_problem`: CPF, CNPJ, tipo, data, CRM/UF, conclusão, exame presencial), no app (refeitas na transação travada, com o nome normalizado e as aptidões específicas) e na policy (`42501`). Desde a `0107` (auditoria C-03/C-11) a policy confere também o nome normalizado e as aptidões específicas registradas pelo examinador atual × as impressas (`aso_external_doc_diverges`, SECURITY INVOKER) e, no fluxo B legado, conclusão × apto/inapto registrado: o SQL direto do `app_runtime` não disponibiliza o que o app recusa. Residual: letras sem decomposição fora do ASCII seguem a collation do banco no `lower()` do nome;
  - **efetividade do fluxo B já registrado (auditoria C-03, 0107):** só fatos do **próprio exame** — resultado pendente registrado (`aso_exam_has_pending_result`), complementar a revisar sem liberação que o cubra e a conferência. O plano aprovado e o GES de **hoje** nunca tiram a efetividade de um ASO já registrado: o "previsto não registrado" é conferido só no registro e na liberação. A recusa cita a causa real (`externalNotEffectiveDeliveryMessage`: resultado pendente, liberação aguardada ou revisão clínica);
  - o núcleo confere antes do upload do comprovante (sem arquivo órfão) e o repositório confere de novo com o exame travado.
- **Eventos (só inclusão):**
  - `made_available`: via física ou cópia digital (canal informado), com referência da evidência;
  - `physical_copy_requested`: pedido de via física;
  - `voided`: correção de um registro, com motivo de pelo menos 10 caracteres. Um registro é corrigido no máximo uma vez, e a correção não é corrigida.
- **Situação do ASO vigente** (derivada dos eventos, nunca presumida; NOB-167):
  - **entrega registrada:** entrega sem comprovante;
  - **comprovante aguardando conferência:** comprovante anexado e ainda não conferido. O tipo escolhido ("recibo assinado") não confirma nada;
  - **comprovante recusado na conferência;**
  - **comprovante conferido documentalmente:** conferência `documentary` com resultado `confirmed`. Não confirma a autoria da assinatura;
  - **recebimento confirmado:** só com recibo assinado pelo trabalhador conferido como `signature_witnessed` (assinado na presença do revisor, identidade conferida em documento).
  - Mais dois avisos: via física pedida e ainda não entregue depois do pedido; versão anterior entregue e a vigente não, quando a substituição exige nova entrega.
- **Conferência humana (NOB-167):** evento `evidence_reviewed`, separado do upload e só de inclusão.
  - O revisor é o usuário da sessão (`recorded_by`), nunca vem do cliente; data e hora do servidor.
  - Fica ligado ao comprovante exato por FK composta (id, exame, tenant, `evidence_sha256` e `evidence_kind`), com método, resultado e referência de auditoria.
  - Uma conferência por comprovante (índice único).
  - Comprovante corrigido não é conferível: o servidor e o trigger `aso_deliveries_review_guard` (SECURITY INVOKER) recusam.
  - A conferência de comprovante ou ASO substituído é recusada pela policy de documento vigente.
  - Conferência ou comprovante corrigidos deixam de valer, mas ficam no histórico.
  - Registros anteriores à 0076 não têm conferência e ficam "aguardando conferência"; nada é promovido retroativamente.
- **Comprovante:**
  - PDF, JPEG ou PNG conferido pelos bytes, até 10 MB;
  - SHA-256 no servidor;
  - caminho `{org}/aso-entregas/{exame}/{id}.{ext}` no bucket privado, que nunca sai na API;
  - se o registro falha, o arquivo é removido.
- **Quem registra:** a equipe do escritório (owner ou colaborador). O cliente recebe `FORBIDDEN`. Nenhuma conclusão médica é criada e nenhum dado clínico é exposto.
- **Data e hora** em horário de Brasília (`AAAA-MM-DDTHH:mm`): não futura e não anterior à assinatura do ASO.
- **Fora desta fatia:** entrega digital autenticada ao trabalhador (portal, NOB-122). Não há integração de e-mail, WhatsApp ou assinatura simulada.

| Action                            | Entrada                                                | Retorno                                            |
| --------------------------------- | ------------------------------------------------------ | -------------------------------------------------- |
| `listAsoDeliveriesAction`         | `examId`                                               | `{ currentSignedDocumentId, summary, deliveries }` |
| `registerAsoDeliveryAction`       | `examId, FormData` (campos acima + `evidence?`)        | evento registrado                                  |
| `voidAsoDeliveryAction`           | `examId, deliveryId, { reason* }`                      | evento de correção                                 |
| `getAsoDeliveryEvidenceAction`    | `id`                                                   | `{ url, expiresInSeconds, sha256 }`                |
| `reviewAsoDeliveryEvidenceAction` | `examId, deliveryId, { method*, result*, reference* }` | evento de conferência (NOB-167)                    |

REST:

- `GET|POST /api/v1/health-exams/{id}/aso-deliveries` (POST multipart, `201`);
- `POST /api/v1/health-exams/{id}/aso-deliveries/{deliveryId}/void` (`201`);
- `GET /api/v1/aso-deliveries/{id}/evidence`;
- `POST /api/v1/health-exams/{id}/aso-deliveries/{deliveryId}/review` (`201`, NOB-167).

Tela: seção "Entrega ao trabalhador (NR-7 7.5.19)" em `/health-exams/{id}/aso`.

### Complementar sem exame clínico e recibo (NR-7 7.5.19.3) — NOB-110 F2d

NR-7 7.5.19.3: o empregador emite recibo de entrega do resultado do exame complementar realizado **sem exame clínico**, em meio físico quando o trabalhador pedir. Migration `0112_recibo_resultado_complementar`; domínio `domains/medicine/standalone-procedures.ts` (+ `result-receipt-content.ts` e `result-receipt-template.ts`); core `server/medicine/standalone-procedures-core.ts`; repositório `repositories/standalone-procedures.ts`. Tela: `/health-exams/complementares` (lista, `/new` e `/{id}`, com o recibo em PDF e a correção).

- **O que é guardado:** a indicação do procedimento (Tabela 27; `0295`, o exame clínico, é recusado; `9999` exige `otherDescription`), a data de realização (não futura), a clínica (opcional) e a **situação** do resultado: `pending` ou `available`, esta com `resultAvailableOn` obrigatório, não futuro e não anterior à realização. Nunca o resultado, a interpretação, a aptidão, o CID ou texto clínico (CEM art. 73 e 76).
- **Decisões:**
  - **D1.3:** a entrega (`delivered`) só é registrada com o resultado disponível; o pedido de via física, a qualquer momento;
  - **D1.4:** sem interpretação nem alerta automático nesta fase;
  - **D1.5:** sem exame clínico não há ASO nem aptidão. O registro não entra na readiness, nas impressões digitais, no S-2220 nem no aproveitamento do ASO. No cronograma nominal do PCMSO, o avulso realizado e não anulado conta como o último daquele procedimento;
  - **D1.6:** "comprovada" só com o recibo assinado pelo trabalhador anexado (`evidenceKind=signed_receipt`). A assinatura é feita à mão, no papel; o sistema não simula assinatura;
  - **D1.7:** na cópia digital, o canal usado é obrigatório (`channelDescription`, mínimo de 5 caracteres).
- **Conteúdo do recibo (lista fechada, `schemaVersion` 1):** gravado na entrega como retrato imutável, com SHA-256 (`stableStringify`). Campos:
  - trabalhador (nome e CPF) e empresa (razão social e CNPJ);
  - procedimento (código, nome da Tabela 27 e data de realização);
  - entrega: data e hora, meio, canal (só na cópia digital) e quem entregou (`health_team`, `clinic` ou `office`, com nome);
  - declaração "Recebi o resultado do exame acima." e referência "NR-7, item 7.5.19.3".
  - Nenhum outro campo entra. O PDF (`GET /result-receipts/{id}/pdf`) é renderizado do retrato arquivado, nunca dos dados atuais; o hash é conferido antes (divergência → `422`). Tem linha em branco para a assinatura manual do trabalhador. Pedido de via física e correção não têm recibo (`422`).
- **Situação derivada** (nunca persistida; registros corrigidos não contam). Precedência:
  1. `annulled`: registro anulado;
  2. `pending_result`: resultado pendente;
  3. `physical_copy_requested`: via física pedida e ainda não entregue (sem entrega `physical_copy` depois do pedido);
  4. `delivered_proven`: entrega comprovada por recibo assinado anexado;
  5. `delivered_registered`: entrega registrada, sem recibo assinado anexado;
  6. `awaiting_delivery`: aguardando a entrega do resultado.
  - O filtro `status` da listagem usa a mesma regra, em SQL. O detalhe e `GET …/result-receipts` trazem `summary { state, physicalCopyPending, delivered, deliveryBlockedReason }`.
- **Eventos do recibo (só inclusão):** `delivered`, `physical_copy_requested` e `voided`. A correção (`voided`) leva motivo de 10 a 1000 caracteres. Um registro é corrigido no máximo uma vez, e a correção não é corrigida (`422`).
- **Data e hora** em horário de Brasília (`AAAA-MM-DDTHH:mm`): não futura (tolerância de 5 minutos), não anterior à realização e, na entrega, não anterior a `resultAvailableOn`. O banco confere de novo (gatilho `complementary_result_receipt_guard`).
- **Comprovante:**
  - PDF, JPEG ou PNG conferido pelos bytes, até 10 MB; SHA-256 no servidor;
  - só acompanha uma entrega, e exige `evidenceKind` (`signed_receipt` ou `channel_confirmation`);
  - caminho `{org}/recibos-complementares/{avulso}/{id}.{ext}` no bucket privado. O caminho e o retrato nunca saem na listagem (`hasEvidence` e `contentSha256`); o download é por URL assinada de 60 s;
  - se o registro falha, o arquivo é removido.
  - **Aviso:** anexe o recibo assinado, **nunca o laudo**. O resultado não é guardado aqui.
- **Sem DELETE: anulação.** `POST /standalone-procedures/{id}/annulment` (`{ reason* }`, 10 a 2000 caracteres, `201`) grava o evento em `health_record_lifecycle_events` (`entityType: standalone_procedure`, `action: annulled`). O registro anulado continua no histórico (`includeAnnulled=true`), não é editado e não recebe entrega, pedido nem correção (`422`). A reativação é só do owner, pela policy da 0108, e não tem endpoint nesta fatia. Para corrigir empresa, trabalhador, procedimento ou data, anule e registre de novo.
- **PUT:** muda só a situação do resultado, `resultAvailableOn` e a clínica. Sem `clinicId`, a clínica fica; `null` ou `""` a retira. Depois de uma entrega não corrigida, a situação e a data do resultado não mudam (`422`; corrija a entrega antes).
- **Quem registra:** a equipe do escritório (owner ou colaborador), como autor da sessão. O cliente recebe `FORBIDDEN` (`403`). Empresa sem o módulo Medicina → `403`. Nenhuma conclusão médica é criada.
- **Erros:** `VALIDATION` (`422`: campos, `0295`, `9999` sem descrição, datas, entrega com resultado pendente, registro anulado, recibo de evento sem entrega, comprovante sem tipo); `DUPLICATE` (`409`: mesmo trabalhador, procedimento, data e descrição com registro ativo); `FK_NOT_FOUND` (`422`: trabalhador ou clínica de outro tenant); `NOT_FOUND` (`404`: avulso ou recibo de outro tenant); `FORBIDDEN` (`403`); `IN_USE` (`409`: excluir trabalhador ou empresa com complementar avulso).
- **Migration `0112`:**
  - tabelas `standalone_complementary_procedures` e `complementary_result_receipts`, com FK compostas pelo tenant, pela empresa e pelo trabalhador; empresa, trabalhador e clínica com `ON DELETE RESTRICT`; ativo único por trabalhador, procedimento, data e descrição;
  - RLS: isolamento (`USING` + `WITH CHECK`), policy restritiva do módulo Medicina, inclusão só pela equipe do escritório como autor da sessão (trabalhador coerente com a empresa, avulso não anulado, entrega só com resultado disponível) e alteração só de registro não anulado;
  - GRANT: `SELECT, INSERT` e `UPDATE` só de `result_status`, `result_available_on`, `clinic_id`, `updated_by` e `updated_at`; recibos só `SELECT, INSERT`; nenhum `DELETE`;
  - gatilhos `standalone_procedure_guard` (dados congelados, anulação só por evento, resultado congelado após entrega) e `complementary_result_receipt_guard` (alvo da correção e datas);
  - `health_record_lifecycle_apply` passa a tratar `standalone_procedure`; `orgs_health_records_guard` e `health_record_last_activity` passam a contar as tabelas novas (guarda do prontuário).

| Action                                   | Entrada                                                                    | Retorno                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `listStandaloneProceduresAction`         | `{ employeeId?, companyId?, status?, includeAnnulled?, page?, pageSize? }` | `{ rows, total }` com `state`                                       |
| `getStandaloneProcedureAction`           | `id`                                                                       | detalhe com `summary` e `receipts`                                  |
| `createStandaloneProcedureAction`        | campos acima                                                               | avulso criado                                                       |
| `updateStandaloneProcedureAction`        | `id, { resultStatus*, resultAvailableOn?, clinicId? }`                     | avulso atualizado                                                   |
| `annulStandaloneProcedureAction`         | `id, { reason* }`                                                          | evento de anulação                                                  |
| `getStandaloneProcedureDependentsAction` | `id`                                                                       | `{ resultReceipts, deliveries, physicalCopyRequests, corrections }` |
| `listResultReceiptsAction`               | `procedureId`                                                              | `{ summary, receipts }`                                             |
| `recordResultReceiptAction`              | `procedureId, FormData` (campos acima + `evidence?`)                       | evento registrado                                                   |
| `voidResultReceiptAction`                | `procedureId, receiptId, { reason* }`                                      | evento de correção                                                  |
| `getResultReceiptEvidenceAction`         | `id`                                                                       | `{ url, expiresInSeconds, sha256 }`                                 |

REST:

- `GET|POST /api/v1/standalone-procedures` (POST `201`);
- `GET|PUT /api/v1/standalone-procedures/{id}`;
- `POST /api/v1/standalone-procedures/{id}/annulment` (`201`);
- `GET /api/v1/standalone-procedures/{id}/dependents`;
- `GET|POST /api/v1/standalone-procedures/{id}/result-receipts` (POST multipart, `201`);
- `POST /api/v1/standalone-procedures/{id}/result-receipts/{receiptId}/void` (`201`);
- `GET /api/v1/result-receipts/{id}/pdf` (`application/pdf`);
- `GET /api/v1/result-receipts/{id}/evidence`.

## Medicina — painel — `actions/medicine/overview.ts`

Painel da Medicina do Trabalho (NOB-108, Lote 01). Dois **read-models** (só `GET`, sem tabela nova,
sem migration), servidos pelo core `server/medicine/overview-core.ts` compartilhado entre Server
Actions (`officeAction`) e REST (`restHandler`). Acesso: owner/collaborator (`client` → `FORBIDDEN`).
Tenant sempre da sessão; `companyId` é só filtro.

| Action                        | Entrada                                           | Retorno (`data`)                          |
| ----------------------------- | ------------------------------------------------- | ----------------------------------------- |
| `getMedicineOverviewAction`   | —                                                 | `MedicineOverview`                        |
| `listMedicineEmployeesAction` | `{ companyId*, search?, page?, pageSize? ≤ 100 }` | `{ rows: MedicineEmployeeItem[]; total }` |

REST: `GET /api/v1/medicine/overview` · `GET /api/v1/medicine/employees?companyId=&search=&page=&pageSize=`.

**`MedicineOverview`** (`domains/medicine/overview.ts`): `{ today, dueWindowDays, companies:
MedicineCompanySummary[], totals: { companies, employees, ok, dueSoon, expired, noExpiry, withoutExam } }`;
`MedicineCompanySummary` = `{ companyId, companyName, employeeCount, validity: { ok, dueSoon, expired,
noExpiry, withoutExam } }`. Só empresas com Medicina habilitada (`companyModuleScope(…, "medicine")`
em `companies` **e** em `employees`), ordenadas por razão social. Conta a situação do **último exame
de cada funcionário** (não todos os exames), classificada por `classifyDocumentValidity` com janela de
30 dias; `withoutExam` = funcionários sem exame. Funcionários contados em todos os status.

**`MedicineEmployeeItem`** (`domains/medicine/employees.ts`): `{ id, fullName, status, jobRoleTitle,
gesName, latestExam: { examType, performedAt, validUntil, aptitude } | null }` — sem CPF, sem `notes`,
sem `certificatePath`, sem nome da empresa. Busca (`?search=`) em nome, GES e função; paginação no
servidor.

Erros de `listMedicineEmployees*`: `companyId` ausente/malformado ou `pageSize` > 100 → `VALIDATION`
(`422`); empresa inexistente ou de outro tenant → `NOT_FOUND` (`404`); empresa sem Medicina habilitada
→ `FORBIDDEN` (`403`, explícito — nunca lista vazia).

Regras: status = validade **informada** (`valid_until`), **sem periodicidade calculada**; nenhum dado
clínico livre (`notes`/`certificatePath`) nem CPF nos contratos; leituras não emitem auditoria
(`officeAction` só registra operação/resultado em caso de erro, sem payload).

**Datas exibidas (civil × instante, NOB-112/109/110).** Os contratos não mudam: data civil (coluna
`date`, `YYYY-MM-DD` — realização e validade do exame, assinatura, ciclo, período, afastamento) e
instante (`timestamptz`, ISO com hora — registro, geração, aprovação, confirmação, declaração,
autoria, trilhas). Nas telas, a data civil aparece **como está** (`formatCivilDate`, sem passar por
`Date`/UTC) e o instante aparece pelo **dia de Brasília** (`formatInstantDate` /
`formatInstantDateTime`, `America/Sao_Paulo` via `Intl`, mesmo texto no servidor e no navegador) — nunca
por `iso.slice(0, 10)`, que entre 21h e 23h59 de Brasília mostraria o dia seguinte. Instantes guardados
no `content` arquivado (ex.: `examPlan.approvedAt` do PCMSO) seguem a mesma regra na exibição, sem
alterar o conteúdo nem o hash. Helpers em `src/shared/dates.ts`.

---

## Controle de formulário (ISO) — `actions/documents/form-controls.ts`

Metadados de cabeçalho estilo ISO (Tipo de Formulário, Empresa, Código FRM, REV, Data, N.C.,
GES/Setor, Posicionamento) injetados nos documentos gerados (PGR, OS, fichas, inspeções) — a
injeção em si é fronteira de outra fatia (cliente/template Gotenberg). Sem `/dependents`
(configuração isolada, sem cadeia descendente). REST espelho em `/api/v1/form-controls` (GET,
POST) · `/api/v1/form-controls/{id}` (GET, PUT, DELETE).

| Action                                                                    | Entrada                                                | Retorno (`data`)                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------- |
| `listFormControlsAction`                                                  | `{ search?, formType?, companyId?, page?, pageSize? }` | `{ rows: FormControlListItem[]; total }`             |
| `getFormControlAction`                                                    | `id`                                                   | `{ control, company, ges }` (null → `NOT_FOUND`)     |
| `createFormControlAction`                                                 | `FormControlInput`                                     | `{ id }` (código FRM dup → `DUPLICATE`)              |
| `updateFormControlAction`                                                 | `id, FormControlInput`                                 | `{ id }`                                             |
| `deleteFormControlAction`                                                 | `id`                                                   | `{ id }`                                             |
| `listFormControlCompanyOptionsAction` / `listFormControlGesOptionsAction` | —                                                      | `{ value, label }[]` (para os selects do formulário) |

**`FormControlInput`**: `formType*`, `companyId?` (empresa), `frmCode*` (código FRM), `revision*`
(REV), `issueDate*` (AAAA-MM-DD), `nonConformityNumber?` (N.C.), `gesId?` (GES/Setor
responsável), `position*` (`top`|`bottom`|`both`), `notes?`. Unicidade por
`UNIQUE(org_id, frm_code)` → código FRM duplicado no mesmo escritório vira `DUPLICATE`; o mesmo
código é aceito em escritórios distintos. `companyId`/`gesId` inválidos ou de outro escritório →
`422 FK_NOT_FOUND`. **PUT (REST) exige corpo completo** (sem `.partial()`).

---

## Documentos (GED) — `actions/documents/documents.ts` + `db/repositories/folders.ts`

Acervo de documentos versionado (schema/RLS da fatia 023, zero migration nesta fatia). Um
"documento lógico" (`document_group_id`) agrupa N versões físicas; listagem/detalhe sempre
refletem a **versão corrente** (`MAX(version)` do grupo) — a exceção é a exclusão, que remove o
grupo inteiro. REST espelho em `/api/v1/documents` (GET, POST) · `/api/v1/documents/{id}` (GET,
PUT, DELETE) · `/api/v1/documents/{id}/versions` (GET, POST) · `/api/v1/documents/{id}/move` (POST) ·
`/api/v1/folders` (GET, POST) · `/api/v1/folders/{id}` (PUT).

| Action                                                                           | Entrada                                                         | Retorno (`data`)                                                                                            |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `listDocumentsAction`                                                            | `{ folderId?, search?, docType?, validity?, page?, pageSize? }` | `{ rows, total, kpis, folders, breadcrumb }`                                                                |
| `getDocumentAction`                                                              | `id`                                                            | `DocumentDetail` (null → `NOT_FOUND`)                                                                       |
| `createDocumentAction`                                                           | `FormData` (`file` + metadados)                                 | `DocumentDetail` (v1/novo grupo; tipo/tamanho inválido → `VALIDATION`; pasta cross-tenant → `FK_NOT_FOUND`) |
| `updateDocumentAction`                                                           | `id, UpdateDocumentInput` (parcial)                             | `DocumentDetail` (só a versão vigente; versão antiga → `DOCUMENT_VERSION_READ_ONLY`)                        |
| `addDocumentVersionAction`                                                       | `id, FormData` (`file`)                                         | `DocumentDetail` (versão vigente+1, metadados herdados da vigente; corrida → `DUPLICATE`)                   |
| `listDocumentVersionsAction`                                                     | `id` (qualquer versão do grupo)                                 | `DocumentVersionItem[]` (mais nova primeiro, `isCurrent` em exatamente uma; outro escritório → `NOT_FOUND`) |
| `moveDocumentAction`                                                             | `id, { folderId }`                                              | `DocumentDetail` (todas as versões do grupo; pasta inválida → `FK_NOT_FOUND`)                               |
| `deleteDocumentAction`                                                           | `id`                                                            | `{ groupId, deletedVersions }` (remove todas as versões do grupo)                                           |
| `createFolder`/`renameFolder`/`listFolderTree` (repo, sem Server Action própria) | `orgId, values` / `orgId, id, values` / `orgId, parentId?`      | `Folder` / `Folder \| null` / `{ folders, breadcrumb }`                                                     |

**`DocumentMetadataInput`** (criação, multipart): `name*`, `docType*`, `validUntil?`
(AAAA-MM-DD), `folderId?` (`null`/ausente = raiz), `relatedEntityType?`/`relatedEntityId?`
(vínculo polimórfico — conjunto fechado `pgr`/`responsible_technician`/`ges`/`risk`/
`machine_installation`; **completo-ou-vazio**, refine espelha o CHECK do banco). **Anexo de máquina
(NOB-178)**: com `relatedEntityType=machine_installation`, `relatedEntityId` é o id do vínculo de
`/companies/{id}/machines` e `docType` tem de ser um dos tipos confirmados na SEG-22 (`Manual`,
`Laudo`, `ART`, `Inspeção Inicial de Mobilização`, `Plano de Manutenção`, `Ordem de Serviço de
Manutenção`, `Laudo NR 12 - Apreciação de Riscos`, `Inspeção Periódica`, `Inspeção Eventual`); outro
tipo → `422 VALIDATION`; máquina de outro escritório, de empresa fora do escopo do membro ou
inexistente → `422 FK_NOT_FOUND`, sem gravar arquivo. A leitura segue a visibilidade da máquina
(policy `documents_machine_attachment_scope`, migration `0088`): quem não enxerga a máquina recebe
`404 NOT_FOUND` no detalhe, nas versões e no download, e lista vazia no filtro por vínculo. Upload validado **antes** de tocar Storage/DB — PDF/PNG/JPG/DOC/DOCX/XLS/XLSX, máx.
25 MB (`validateFile`) → `422 VALIDATION` se inválido, **nada é gravado**. Ordem de escrita:
`putDocumentObject` (Storage, path `<org_id>/documentos/<group_id>/v<version>-<slug>`) → `INSERT`;
falha do INSERT compensa removendo o objeto (nunca deixa órfão). **`UpdateDocumentInput`**: mesmos
campos, todos opcionais (não troca arquivo — isso é `addDocumentVersionAction`).
**`MoveDocumentInput`**: `{ folderId }` (`null` = raiz).

Validade (`validUntil`) é **derivada na leitura** (`ok`/`due_soon`/`expired`/`no_expiry`, janela
fixa de 30 dias, mesmo padrão de `classifyTrainingStatus`), nunca coluna de status — os KPIs
(`documents`/`folders`/`dueSoon`/`expired`) usam a mesma fronteira de data do filtro da listagem
(`validityDateBounds`), para nunca divergirem entre o card e o filtro.

**Pastas**: unicidade de nome entre irmãs **incluindo a raiz** (`UNIQUE ... NULLS NOT DISTINCT`)
→ `409 DUPLICATE`; pai inválido/de outro escritório → `422 FK_NOT_FOUND`; renome de pasta de
outro escritório → `null`/`404`. `deleteDocument` remove **todas as versões do grupo numa
transação**; os objetos do Storage são removidos **pós-commit**, best-effort — falha de Storage é
logada (`logTenantEvent`) e **não reverte** a exclusão do registro.

---

## PGR — `actions/pgr/pgr.ts`

Documento PGR (NR-01/GRO) vinculado a Empresa (obrigatória) e Obra/Contrato (opcional). Fatia 013,
**zero-migration** (tabela `pgr` da migration `0012`). REST espelho em `/api/v1/pgr` (GET, POST) ·
`/api/v1/pgr/{id}` (GET, PUT, DELETE). **Sem `/dependents` e sem 409** (a tabela não tem unique).

| Action            | Entrada                                                  | Retorno (`data`)                               |
| ----------------- | -------------------------------------------------------- | ---------------------------------------------- |
| `listPgrAction`   | `{ companyId?, workUnitId?, search?, page?, pageSize? }` | `{ rows: PgrListItem[]; total }`               |
| `getPgrAction`    | `id`                                                     | `Pgr` (inexistente/cross-tenant → `NOT_FOUND`) |
| `createPgrAction` | `PgrCreateInput`                                         | `Pgr` (empresa/obra inválida → `FK_NOT_FOUND`) |
| `updatePgrAction` | `id, PgrInput`                                           | `Pgr` (corpo completo, sem aceite)             |
| `deletePgrAction` | `id`                                                     | `{ id }`                                       |

**`PgrCreateInput`**: `companyId*` (uuid), `workUnitId?` (uuid da obra da empresa), `responsible?`,
`registrationType*` (`crm`|`crea`|`mte`|`not_applicable`), `registrationNumber?` (obrigatório p/
CRM/CREA/MTE, proibido p/ "não aplicável"), `issuedAt*` (AAAA-MM-DD), `validUntil*` (≥ `issuedAt`),
`declarationAccepted*` (`true`) — **aceite validado no servidor e NÃO persistido** (a tabela `pgr`
não tem coluna de aceite; persistência legal é #79). **`PgrInput`** (update / PUT REST): igual,
**sem** `declarationAccepted` (corpo completo). **`PgrListItem`**: `{ id, companyId, companyName,
workUnitId, workUnitName, responsible, registrationType, registrationNumber, issuedAt, validUntil }`.
**Erros REST**: 422 (validação/aceite ausente/FK), 404 (cross-tenant/inexistente), 403 (`client`);
**nunca 409**. "Usuário autor" fora de escopo (modelo sem `created_by`).

### Editor do PGR — revisões, GES, consolidada e assinatura (fatias 019 + 022)

Sub-recursos do documento PGR, todos **zero-migration** (tabelas `pgr_revisions`, `pgr_ges`,
`signature_requests`/`signature_captures` já existentes). Todos escopados ao tenant da sessão; PGR
inexistente/de outro escritório → `404 NOT_FOUND` **antes** de qualquer efeito.

- **`/pgr/{id}/revisions`** (revisões manuais, fatia 022): `GET` lista o histórico (mais recente
  primeiro). `POST` **cria** uma revisão cujo **número é atribuído exclusivamente no servidor** —
  o repositório trava a linha do PGR (`SELECT … FOR UPDATE` em `withOrg`) e calcula
  `COALESCE(MAX(revision_number), 0) + 1` na mesma transação, então duas criações concorrentes no
  mesmo PGR resultam em `201` + `201` com números **distintos e consecutivos** (nenhuma perdida);
  PGRs diferentes não compartilham lock. O body aceita **somente** `{ revisedAt*, notes? }` e o
  schema é **`.strict()`**: enviar `revisionNumber` (ou qualquer campo extra) → **`422 VALIDATION`**
  (nunca ignorado em silêncio). A `UNIQUE(org_id, pgr_id, revision_number)` é backstop defensivo
  (colisão inesperada → `409 DUPLICATE`); não há retry, update nem delete de revisão.
  - Body válido: `{ "revisedAt": "2026-07-14", "notes": "Descrição da revisão" }` → `201`.
  - Body inválido: `{ "revisedAt": "2026-07-14", "notes": "Cliente antigo", "revisionNumber": 99 }`
    → **`422 VALIDATION`**.
  - **`/pgr/{id}/revisions/{revisionId}/archive`** (arquivamento, issue #46): `PUT` sem body marca
    `archived_at = now()` (coluna já existente desde a `0031`; `null` = ativa). **Idempotente**:
    arquivar uma revisão já arquivada devolve `200` com a linha **sem** trocar o timestamp original
    (não é erro repetir). Revisão inexistente ou de outro tenant → `404 NOT_FOUND`. Segue a mesma
    trava de edição do PGR (`assertPgrEditable`): PGR assinado/publicado → `409 ALREADY_SIGNED`.
    Sem máquina de estados — é só `null → timestamp`, sem "desarquivar".
- **`/pgr/{id}/ges` · `/pgr/{id}/ges/{gesId}`** (GES do escopo do PGR, fatia 019): `GET` lista os GES
  vinculados; `POST` vincula um GES (`{ gesId }`, `201`); `DELETE` desvincula (`204`; vínculo
  inexistente → `404`). GES de outro tenant → falha de FK/isolamento (nunca vincula alheio);
  GES de outra empresa do mesmo escritório → `422 VALIDATION` (com backstop RLS + trigger na
  migration `0135`).
- **`/pgr/{id}/consolidated`** (visão consolidada, fatias 019 + 022): `GET` read-only que agrega, em
  ~6 queries em lote (sem N+1), a cadeia GES → riscos → **avaliação vigente** → **medidas 5W2H** →
  **EPIs por risco**, incluindo os campos **eSocial S-2240** persistidos (`concentration_intensity`
  como **string**). Riscos ordenados por `risk_level` desc, sem avaliação por último; arrays vazios
  tratados (PGR sem GES, GES sem riscos, risco sem avaliação/medida/EPI). Sem PDF/GED.
  **Plano do PGR (#42, aditivo):** cada medida traz `status` (`maintain|introduced|improved` ou
  `null`) e cada risco traz `planCoverage` — `not_assessed` (sem classificação vigente),
  `no_measure` (avaliado, sem medidas), `incomplete` (moderado+ com medida aplicável sem
  responsável/prazo) ou `covered`. Derivado na leitura com a mesma regra de escrita das medidas;
  nada é criado automaticamente (nenhuma medida ou `action_plan`). Reclassificar o risco muda a
  cobertura sem alterar as medidas. O PDF ainda não usa esses campos (Lote 2, #47).
- **`/pgr/{id}/signature`** (assinatura pública do PGR, fatia 022): `POST` (office staff) **cria** a
  solicitação — o **payload público mínimo é montado NO SERVIDOR** (título/empresa/obra/responsável/
  datas/nº revisão; **sem PII**, sem IDs internos), o body só aceita `{ ttlSeconds? }` (inteiro
  positivo; schema `.strict()` → outro campo é `422`). Retorna `201` com `{ signature, publicUrl,
qrCodeDataUrl }` — o **`publicUrl` só existe nesta resposta** (o token cru nunca é persistido nem
  logado). `GET` devolve **somente** o estado derivado (`PgrSignatureView`:
  `none|pending|signed|expired|cancelled` + metadados seguros) e **nunca** token ou URL. A **cota é
  compartilhada** com os demais `target_type` (contador por tenant/mês, sem filtro): `free` limitado
  → `402 QUOTA_EXCEEDED`, `pro` ilimitado. Cross-tenant → `404`. **Não** é um Route Handler REST
  público — a superfície pública é a página `/signature-requests/{token}` (abaixo).

### Rota pública de assinatura do PGR — `/signature-requests/{token}` (fatia 022)

Página pública (fora de `/api/v1`, **sem Clerk, sem tenant de sessão, sem bypass dev**) da
**infraestrutura genérica de assinatura** (fatia 010): a credencial é o **token** persistido só
hasheado; o `target_type` `"pgr"` resolve o formulário via registry, que exibe **apenas** o snapshot
mínimo congelado no `payload` da solicitação. A página **não** consulta o PGR/consolidada/
funcionários ao vivo — alterar o PGR depois **não** muda um link já emitido.

| Ação   | Rota                          | Auth       | Desfecho                                                                                                  |
| ------ | ----------------------------- | ---------- | --------------------------------------------------------------------------------------------------------- |
| `GET`  | `/signature-requests/{token}` | só o token | página com o snapshot + captura de assinatura · inválido/expirado/usado → estado seguro (nunca vaza dado) |
| `POST` | `/signature-requests/{token}` | só o token | Server Action `submitPublicSignature`: registra a captura (nome + PNG) · uso único / **replay bloqueado** |

`Cache-Control: no-store` (proxy). `cancelled` aparece como `used` no público (comportamento herdado
da infra). Não descrever como REST público — é a página genérica reutilizada.

---

## Riscos (GES) — `actions/pgr/risks.ts`

**Contexto dos riscos (NOB-103):** `POST /risks` e `PUT /risks/{id}` aceitam
`companyId` e `workUnitId` opcionais. Quando enviados, devem corresponder ao GES
do mesmo tenant, ou a operação retorna `422 FK_NOT_FOUND`. A empresa é derivada
do GES no servidor; PGR desabilitado impede criar/editar (`403 FORBIDDEN`). O
formulário envia os três identificadores. Clientes antigos podem enviar apenas
`gesId`; nenhum contexto adicional é duplicado na tabela `risks`. As categorias
e as escalas existentes permanecem iguais, pendentes de revisão técnica.

Inventário de risco por Grupo de Exposição Similar (NR-01/GRO + eSocial S-2240). Fatia 014,
**zero-migration** (tabela `risks` da migration `0012`; escopo restrito às suas colunas — **não**
toca `risk_assessments`/`control_measures`). REST espelho em `/api/v1/risks` (GET, POST) ·
`/api/v1/risks/{id}` (GET, PUT, DELETE) · `/api/v1/risks/{id}/dependents` (GET; contagens para a
confirmação de exclusão) · `/api/v1/pgr/{id}/risks/{riskId}` (DELETE; exclusão pelo inventário do PGR).
**Sem 409** (a tabela não tem unique).

| Action                    | Entrada                                                          | Retorno (`data`)                                                                                                                                                                                              |
| ------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listRisksAction`         | `{ companyId?, workUnitId?, gesId?, search?, page?, pageSize? }` | `{ rows: RiskListItem[]; total }`                                                                                                                                                                             |
| `getRiskAction`           | `id`                                                             | `Risk` (inexistente/cross-tenant → `NOT_FOUND`)                                                                                                                                                               |
| `createRiskAction`        | `RiskInput`                                                      | `Risk` (`gesId` inválido → `FK_NOT_FOUND`)                                                                                                                                                                    |
| `updateRiskAction`        | `id, RiskInput`                                                  | `Risk` (corpo completo)                                                                                                                                                                                       |
| `deleteRiskAction`        | `id`                                                             | `{ id, cancelledPlans }`                                                                                                                                                                                      |
| `getRiskDependentsAction` | `id, excludePgrId?`                                              | `{ assessments, controlMeasures, activeActionPlans, pgrs: string[], issuedPgrs: string[], gesId: string }` (`pgrs` = rascunhos, `issuedPgrs` = emitidos ou vigentes; `NOT_FOUND` se inexistente/cross-tenant) |
| `deleteRiskFromPgrAction` | `pgrId, riskId` (`actions/pgr/pgr-risks.ts`)                     | `{ id, cancelledPlans }` (PGR assinado/publicado → `ALREADY_SIGNED`; GES não vinculado → `NOT_FOUND`)                                                                                                         |

**`RiskInput`** (mesmo corpo para create e PUT): `gesId*` (uuid do GES do tenant), `agentType*`
(`physical`|`chemical`|`biological`|`ergonomic`|`mechanical`|`accident`|`psychosocial`),
`description*`, `hazard?`, `sources?`, `propagation?`, `exposureTime?` (8 faixas), `possibleInjuries?`,
`noxiousAgentCode?` (S-2240, texto), `measurementUnit?` (10 unidades, incl. `qualitative_na`),
`concentrationIntensity?` (string decimal). **Regra `qualitative_na`**: concentração só é aceita com
unidade **quantitativa** (com `qualitative_na` ou sem unidade → 422 `VALIDATION`). **Catálogo por
grupo (NOB-178)**: `hazard` continua texto livre e `measurementUnit` aceita qualquer uma das 10
unidades; o catálogo de agentes e unidades usuais por grupo (`domains/pgr/risk-agent-catalog.ts`)
só sugere na tela e gera o aviso `unit_outside_catalog` em `GET /pgr/{id}/readiness`, sem recusar a
gravação nem alterar registro antigo. Na mesma conferência, `measurement_incomplete` só vale para
os grupos que admitem avaliação quantitativa (`physical`, `chemical`, `biological`).
**`RiskListItem`**:
`{ id, gesId, gesName, agentType, description, exposureTime, measurementUnit }`. **Reutilização** é por
**prefill de UI** (`/risks/new?from=<id>` → `getRiskAction` → `createRiskAction`; novo `id`), **sem**
action de clone. **Erros REST**: 422 (validação/`qualitative_na`/FK `gesId`), 404
(cross-tenant/inexistente), 403 (`client`); **nunca 409**. "Usuário autor" fora de escopo (modelo sem
`created_by`).

---

## Avaliação de risco (5×5) — `actions/pgr/risk-assessments.ts`

Avaliação de risco pela matriz 5×5 (probabilidade × severidade). Fatia 016, **zero-migration**
(tabela `risk_assessments` da migration `0012`; escopo restrito às suas colunas — **não** toca
`control_measures`/`risk_methodology`, que é apenas **lida**). **Histórico 1:N** por risco (sem
unique → **sem 409**; avaliação vigente = última por `assessedAt desc`, `createdAt desc`).
`riskLevel = probability × severity` é **calculado e persistido**; `result` é a **classificação
snapshot** pela metodologia da org (`getRiskMethodologyView` + `classify`, com fallback padrão). REST
espelho: `/api/v1/risks/{id}/assessments` (GET, POST 201) · `/api/v1/risk-assessments/{id}` (GET, PUT,
DELETE 204).

| Action                           | Entrada                           | Retorno (`data`)                                                                 |
| -------------------------------- | --------------------------------- | -------------------------------------------------------------------------------- |
| `listRiskAssessmentsAction`      | `riskId, { page?, pageSize? }`    | `{ rows: RiskAssessmentListItem[]; total }` (`riskId` inválido → `FK_NOT_FOUND`) |
| `getRiskAssessmentAction`        | `id`                              | `RiskAssessment` (inexistente/cross-tenant → `NOT_FOUND`)                        |
| `getCurrentRiskAssessmentAction` | `riskId`                          | `RiskAssessment \| null` (null se risco sem avaliações)                          |
| `createRiskAssessmentAction`     | `riskId, RiskAssessmentInput`     | `RiskAssessment` (201; `riskId` inválido → `FK_NOT_FOUND`)                       |
| `updateRiskAssessmentAction`     | `riskId, id, RiskAssessmentInput` | `RiskAssessment` (corpo completo; recalcula `riskLevel`/`result`)                |
| `deleteRiskAssessmentAction`     | `riskId, id`                      | `{ id }` (delete físico)                                                         |

**`RiskAssessmentInput`** (mesmo corpo para create e PUT): `criterion*` (`qualitative`|`quantitative`),
`probability*` (1–5), `severity*` (1–5), `uncertaintyDegree` (0–2, default 0), `assessedAt*`
(`AAAA-MM-DD`), `toleranceLimit?` (referência normativa em texto, ex.: "NR-15 Anexo 1"). **Não** aceita
`riskLevel`/`result` (calculados no servidor), `riskId` (vem da rota) nem `orgId` (sessão).
**Erros REST**: 422 (validação/FK `riskId`), 404 (cross-tenant/inexistente), 403 (`client`);
**nunca 409**.

### Validação (cópia de GES)

Avaliação copiada por `copyGes` nasce com `pendingValidation = true`. Pendente **não conta** como avaliação
vigente: consolidado, PDF/DOCX/snapshot, contagens, nível de risco, painel e matriz tratam o risco como sem
avaliação enquanto a única avaliação for pendente. Quando há uma confirmada mais recente, ela vale. Dado
anterior à migration `0131` é confirmado (`pending_validation = false`).

- Campos de leitura: `pendingValidation` (boolean), `validatedAt` (timestamp ou `null`), `validatedBy`
  (id do usuário ou `null`).
- **Editar não confirma**: `PUT /api/v1/risk-assessments/{id}` e a Server Action de update não aceitam nem
  gravam `pendingValidation`, `validatedAt` nem `validatedBy`.
- **Confirmar**: `POST /api/v1/risk-assessments/{id}/confirm` (`200`, devolve o registro) ·
  Server Action `confirmRiskAssessmentAction(riskId, id)`. Grava `validatedAt` e `validatedBy` com o
  usuário da sessão (no bypass de dev, `x-dev-user`); nunca vem do corpo. Recalcula `riskLevel` e
  `result` com a metodologia atual do escritório, como na criação. Repetir é idempotente (devolve o
  registro sem alterar). Inexistente ou de outro escritório → `404 NOT_FOUND`.
  Se a classificação recalculada for intolerável ou substancial, vale a mesma regra da providência
  imediata da criação: sem ela registrada (edite a avaliação antes), devolve `422 VALIDATION` e a
  avaliação continua pendente.

### Bloco NR-09 (issue #39, migration `0049_nr09_evaluation`)

Campos **opcionais** do mesmo corpo, para a avaliação quantitativa da NR-09 (item 9.4.3):
`evaluationMethod?` (texto livre; a UI sugere NHO/NIOSH), `measuredValue?` (decimal em string),
`measuredUnit?` (enum `measurement_unit`, **sem** `qualitative_na`), `toleranceLimitValue?` (decimal em
string) e `nr09Conclusion?` (`below_limit` | `above_limit` | `not_applicable`).

Regras (422 quando violadas — a aplicação valida e o banco também tem CHECK):

1. qualquer campo do bloco exige `criterion = "quantitative"`;
2. `measuredValue` exige `measuredUnit` quantitativa;
3. o bloco só é aceito em risco de agente **físico, químico ou biológico** — os demais recebem
   `VALIDATION` mesmo chamando a API direto.

A **conclusão é informada pelo profissional**: o servidor nunca a deriva nem a sobrescreve. A tela
sugere um valor quando há medição e limite comparáveis, e quem confirma é o usuário.

### Providência imediata (intolerável e substancial)

Campos **opcionais** do mesmo corpo (create, PUT e a resposta): `activityInProgress` (boolean, só
respondido para risco **substancial**), `immediateAction` (`activity_stopped` = paralisação da atividade |
`provisional_measure` = medida provisória) e `immediateActionDescription` (texto; espaços nas pontas são
removidos e vazio vira `null`). A regra é aplicada **no repositório** (`createRiskAssessment` /
`updateRiskAssessment`), logo a mesma validação vale para a Server Action, o `POST` e o `PUT`
(`/api/v1/risk-assessments/{id}`), depois de calcular o resultado.

| Resultado da avaliação           | Exigência                                                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `intolerable`                    | `immediateAction` e `immediateActionDescription` obrigatórios.                                                                         |
| `substantial`                    | `activityInProgress` respondido. Com `true`: `immediateAction = provisional_measure` e descrição obrigatórios. Com `false`: nada mais. |
| `moderate`/`tolerable`/`trivial` | Nenhuma. Os três campos são gravados como `null` (mesmo que venham preenchidos).                                                       |

Violação → `422 VALIDATION`. A `message` resume a exigência ("Risco intolerável: registre a paralisação da
atividade ou uma medida provisória antes de salvar." ou "Risco substancial com atividade em andamento:
registre uma medida provisória.") e `fields` diz o que falta em cada campo (por exemplo `immediateAction`:
"Escolha paralisação da atividade ou medida provisória."). Nada é gravado parcialmente. A providência da
avaliação vigente aparece no inventário do PGR; avaliação sem providência não ganha campo novo na visão
consolidada (o hash de PGR já aprovado não muda).

---

## Avaliação ergonômica (NR-17) — `actions/pgr/ergonomic-evaluations.ts`

Avaliação ergonômica preliminar (**AEP**) vinculada a um risco do inventário — issue #40, migration
`0051_ergonomic_evaluations` (tabela `ergonomic_evaluations` + enum `ergonomic_adequacy`). **Histórico
1:N** por risco (sem unique → **sem 409**); a **vigente** é a de `assessedAt` mais recente, com
desempate determinístico por `createdAt` e `id`. Criar avaliação nova **nunca** sobrescreve a
anterior. REST espelho: `/api/v1/risks/{id}/ergonomic-evaluations` (GET, POST 201) ·
`/api/v1/ergonomic-evaluations/{id}` (GET, PUT, DELETE 204).

**Validação**: a avaliação copiada por `copyGes` nasce pendente (mesmas regras da avaliação de risco).
`POST /api/v1/ergonomic-evaluations/{id}/confirm` (`200`, devolve o registro) ·
Server Action `confirmErgonomicEvaluationAction(riskId, id)` grava `validatedAt`/`validatedBy` do usuário
da sessão, é idempotente e devolve `404 NOT_FOUND` para inexistente ou outro escritório. `PUT` e a Server
Action de update não alteram `pendingValidation`, `validatedAt` nem `validatedBy`. A Conferência bloqueia
a emissão enquanto houver avaliação ergonômica pendente.

| Action                                | Entrada                                | Retorno (`data`)                                                              |
| ------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------- |
| `listErgonomicEvaluationsAction`      | `riskId, { page?, pageSize? }`         | `{ rows: ErgonomicEvaluation[]; total }` (`riskId` inválido → `FK_NOT_FOUND`) |
| `getErgonomicEvaluationAction`        | `id`                                   | `ErgonomicEvaluation` (inexistente/cross-tenant → `NOT_FOUND`)                |
| `getCurrentErgonomicEvaluationAction` | `riskId`                               | `ErgonomicEvaluation \| null` (null = risco sem avaliação ergonômica)         |
| `listLinkableCampaignsAction`         | `riskId`                               | campanhas psicossociais **encerradas** da unidade do GES do risco             |
| `createErgonomicEvaluationAction`     | `riskId, ErgonomicEvaluationInput`     | `ErgonomicEvaluation` (201; `riskId` inválido → `FK_NOT_FOUND`)               |
| `updateErgonomicEvaluationAction`     | `riskId, id, ErgonomicEvaluationInput` | `ErgonomicEvaluation` (corpo completo; campo omitido é apagado)               |
| `deleteErgonomicEvaluationAction`     | `riskId, id`                           | `{ id }` (delete físico; não afeta as demais avaliações do histórico)         |

**`ErgonomicEvaluationInput`** (mesmo corpo para create e PUT):

- `assessedAt*` (`AAAA-MM-DD`) — **único obrigatório**, porque é o que define a vigência;
- `responsible?`, `method?` (texto, até 255; `method` é o instrumento informado pelo profissional);
- `notes?` (observação geral);
- `psychosocialCampaignId?` (uuid — vínculo **opcional** com campanha psicossocial);
- as **seis dimensões**, todas opcionais, cada uma com adequação + observação:
  `posture`/`postureNotes`, `movements`/`movementsNotes`, `physicalLoad`/`physicalLoadNotes`,
  `mentalLoad`/`mentalLoadNotes`, `workOrganization`/`workOrganizationNotes`,
  `physicalEnvironment`/`physicalEnvironmentNotes`.

A adequação é o enum **`adequate` | `inadequate` | `not_applicable`**. **Não existe escala numérica,
score nem conclusão global** — a NR-17 não fixa nenhum e o sistema não inventa norma. **Ausente
(`null`) ≠ `not_applicable`**: nulo é "não avaliado" (avaliação parcial é válida), `not_applicable` é
uma declaração do profissional. Nenhum dos dois é apresentado como conformidade.

**Vínculo com campanha psicossocial** (opcional). Validado **no servidor**, não só na tela:

1. a campanha precisa existir **no tenant ativo** → senão `FK_NOT_FOUND` (422);
2. precisa ser da **mesma unidade** do GES do risco → senão `VALIDATION` (422);
3. precisa estar **`closed`** → senão `VALIDATION` (422).

Quando há vínculo, a tela e o PDF mostram **apenas o agregado** da campanha (nome, período, nº de
respostas e fatores derivados com nível), sob o rótulo "Resultado agregado da campanha psicossocial".
**Nenhuma resposta individual** é lida ou exibida, e o sistema **não implementa nem calcula escore
COPSOQ** — quando "COPSOQ" aparece, é o texto que o profissional informou em `method`.

A **AET** (análise ergonômica do trabalho) **não** tem entidade própria: é laudo anexado ao risco pelo
GED (`related_entity_type = "risk"`), que já versiona. A tela oferece o atalho com `docType`
pré-preenchido.

**Erros REST**: 422 (validação / FK `riskId` / vínculo de campanha), 404 (cross-tenant/inexistente),
403 (`client`); **nunca 409**.

---

## Medidas de controle (5W2H) — `actions/pgr/control-measures.ts`

Plano de ação 5W2H por risco, com **uma ou mais medidas por nível da hierarquia de controle**
(`control_level`, nesta ordem: `elimination`/`substitution`/`collective_protection`/`administrative`/`ppe`;
o valor `substitution` entrou na NOB-178, migration aditiva `0087`, e os registros anteriores não
mudam). A listagem sai sempre ordenada por nível, data de criação e id, e é paginada
(`?page=`). Fatia 018 (tabela `control_measures` da migration `0012`; a migration `0128` removeu a
UNIQUE `(org_id, risk_id, control_level)`, então um segundo POST no mesmo nível devolve `201`, sem
`DUPLICATE`/409; o índice por `risk_id` permanece). Escopo restrito às suas colunas — **não** toca
`risk_methodology`/`risk_assessments`, apenas **lidos** como contexto. **Sem coluna de status**: `Sem plano`/`Planejada`/`Vencida` são **derivados** na
leitura (vencida ⇔ `applicable` + `actionDeadline < hoje`, fuso America/Sao_Paulo). Responsável é
**texto** (`action_responsible`; combobox de funcionários grava `fullName`, sem FK). O contexto do
risco e a avaliação vigente (`riskLevel`/`result`) são exibidos **derivados** (sem snapshot). REST
espelho: `/api/v1/risks/{id}/control-measures` (GET, POST 201) · `/api/v1/control-measures/{id}`
(GET, PUT, DELETE 204).

| Action                       | Entrada                           | Retorno (`data`)                                                                          |
| ---------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------- |
| `listControlMeasuresAction`  | `riskId, { page?, pageSize? }`    | `{ rows: ControlMeasureListItem[]; total }` (`riskId` inválido → `FK_NOT_FOUND`)          |
| `getControlMeasureAction`    | `id`                              | `ControlMeasure` (inexistente/cross-tenant → `NOT_FOUND`)                                 |
| `createControlMeasureAction` | `riskId, ControlMeasureInput`     | `ControlMeasure` (201; `riskId` inválido → `FK_NOT_FOUND`; mesmo nível repetido é aceito) |
| `updateControlMeasureAction` | `riskId, id, ControlMeasureInput` | `ControlMeasure` (corpo completo; `control_level` imutável)                               |
| `deleteControlMeasureAction` | `riskId, id`                      | `{ id }` (delete físico)                                                                  |

**`ControlMeasureInput`** (mesmo corpo para create e PUT): `controlLevel*` (enum NR-01; ignorado na
escrita do PUT — imutável), `applicable` (bool), `actionWhat`/`actionHow` (**obrigatórios quando
`applicable=true`**), `actionWhy?` (motivo real da medida — o "por quê" do 5W2H, issue #47),
`actionCost?` (custo estimado em BRL, decimal em string — o "quanto"),
`actionTracking?`/`actionMeasurement?`/`actionResponsible?`/`actionDeadline?`
(`AAAA-MM-DD`)/`justification?`/`monitoring?`. **Não** aceita `riskId` (rota) nem `orgId` (sessão).
**Erros REST**: 422 (validação/FK `riskId`), 404 (cross-tenant/inexistente), **409** (nível
duplicado), 403 (`client`).

O 5W2H do PGR é **completo** desde a migration `0050_measure_why_cost`: o quê (`actionWhat`), por quê
(`actionWhy`), onde (GES do risco, derivado na leitura), quando (`actionDeadline`), quem
(`actionResponsible`), como (`actionHow`) e quanto (`actionCost`). Nenhum deles é obrigatório
retroativamente — medida antiga sem motivo/custo aparece como "não informado" no PDF. O módulo
`action_plans` (ponte #51) **não** alimenta o PGR.

### Prazo padrão por classificação e justificativa da troca

O **prazo sugerido** é um padrão do sistema (não é prazo fixado por norma), calculado no servidor com
a data de hoje em America/Sao_Paulo: `intolerable` = hoje (0 dias), `substantial` = 30 dias,
`moderate` = 90 dias, `tolerable` e `trivial` = sem prazo. `POST /risks/{id}/control-measure-fill` e o
aceite de sugestões da IA usam a mesma regra. Para `tolerable` há uma data **de revisão** do risco,
180 dias contados da data da avaliação vigente: não é gravada nem vira ação obrigatória, e aparece no
inventário do PGR e no documento (PDF e DOCX).

Campos novos da medida (corpo do create e do PUT, e na resposta): `deadlineJustification` (texto;
espaços nas pontas removidos, vazio vira `null`), `deadlineChangedBy` e `deadlineChangedAt`. Os dois
últimos são **somente de saída**: quem grava é o servidor (autor da sessão e instante da troca), nunca
o corpo da requisição.

Regra de justificativa:

- O prazo sugerido só vale para medida **aplicável** (`applicable: true`); medida não aplicável não
  tem prazo sugerido.
- **Criação**: se houver prazo sugerido e o `actionDeadline` enviado for diferente dele (inclusive
  vazio, que remove o sugerido), `deadlineJustification` é obrigatório.
- **Edição**: se o `actionDeadline` enviado for diferente do já salvo (inclusive vazio, que apaga o
  prazo), `deadlineJustification` é obrigatório. Sem prazo salvo, vale a regra da criação.
- Troca com justificativa grava `deadlineJustification`, `deadlineChangedBy` e `deadlineChangedAt`.
  Uma edição que mantém o prazo preserva os três campos. Uma mudança que não exige justificativa
  (por exemplo, voltar ao prazo sugerido) limpa os três.
- Falta de justificativa → `422 VALIDATION` com "Informe a justificativa da troca ou da remoção do prazo."

A regra fica no repositório `createControlMeasure` / `updateControlMeasure`, então vale para a Server
Action, o REST (`/api/v1/risks/{id}/control-measures` e `/api/v1/control-measures/{id}`) e o aceite de
sugestões da IA.

---

## NR-18 e relação de EPIs do PGR — `actions/pgr/pgr-nr18.ts`

Issue #48, **zero migration**. Duas leituras derivadas do que já existe — nenhuma tabela, nenhum
`doc_type` novo no banco, nenhuma escrita.

### Checklist dos documentos complementares (NR-18, item 18.4.3)

Lista **fechada** de quatro tipos, definida no domínio (`domains/documents/nr18.ts`): projeto da
área de vivência, projeto elétrico das instalações temporárias, projetos de proteção coletiva e
projeto de SPIQ (este último "quando aplicável", como diz a norma). Os rótulos são exatamente o
`doc_type` gravado no GED; o casamento ignora caixa e espaços das pontas e **não** faz adivinhação —
tipo diferente não satisfaz requisito.

- Fonte: documentos do acervo com `related_entity_type = "pgr"` e `related_entity_id = {pgrId}`, na
  **versão vigente** (#56). Nova versão mantém o requisito **anexado** (não conta como anexo novo);
  excluir o grupo devolve o requisito a **faltando**.
- O painel só aparece quando a unidade do PGR é `work_units.type = 'site'` (Obra/Canteiro).
- O checklist é **informativo**: não bloqueia PDF, assinatura, publicação nem arquivamento.
- Documento de outro tenant **nunca** satisfaz o checklist (leitura sob `withOrg` + RLS).

| Action                      | Entrada | Retorno (`data`)                                                                        |
| --------------------------- | ------- | --------------------------------------------------------------------------------------- |
| `getPgrNr18ChecklistAction` | `pgrId` | `{ items[], attachedCount, missingCount, totalCount }` (PGR cross-tenant → `NOT_FOUND`) |

REST espelho: `GET /api/v1/pgr/{id}/nr18-checklist` (200; 404 cross-tenant; 403 `client`).

### Relação de EPIs

**Derivada, nunca digitada**: PGR → GES vinculados → riscos → `epi_risk` → `epi_catalog`, sobre a
mesma visão consolidada já usada pelo PDF (sem query extra, sem N+1). Deduplicada por item de
catálogo: um EPI que atende três riscos vira **uma** linha com os três contextos (risco + GES).

Campos por linha: nome, descrição, CA, validade do CA, situação do CA, fabricante, norma, material,
tamanho, unidade e vida útil em meses — todos vindos de `epi_catalog`. "Especificação técnica" não é
um campo: é esse conjunto. Campo vazio aparece como ausência, nunca como valor inventado.

Situação do CA: `expired` (validade < hoje) · `due_soon` (vence dentro de **30 dias**, a mesma
janela que o KPI de EPI do dashboard já usava) · `valid` · `no_expiry` (validade não informada —
estado próprio, que não vira "válido" nem "vencido"). Fuso `America/Sao_Paulo`, fronteiras
inclusivas.

| Action                    | Entrada | Retorno (`data`)                                                         |
| ------------------------- | ------- | ------------------------------------------------------------------------ |
| `getPgrEpiRelationAction` | `pgrId` | `PgrEpiRelationItem[]` (vazio = PGR sem EPI; cross-tenant → `NOT_FOUND`) |

REST espelho: `GET /api/v1/pgr/{id}/epi-relation` (200; 404 cross-tenant; 403 `client`). **Sem
POST/PUT/DELETE de propósito** — para alterar qualquer dado, edita-se o catálogo de EPI
(`/api/v1/epi-catalog`).

A relação também é **seção do PDF do PGR** (decisão Q4 do Lote 3), com as mesmas colunas agrupadas
para caber em A4. Os documentos da NR-18 continuam **anexos no GED**: o PDF os referencia, não os
incorpora.

---

## Pendências e Notificações (F8 · P9) — `actions/platform/pending-items.ts` + `actions/platform/notifications.ts`

Registro de provedores em `domains/platform/pending-providers.ts` (os da Medicina: M4, abaixo).
Cada provedor diz quem o vê (`canSee`, checado **antes** da consulta), a aba (`audience`) e a
área. Leitura: uma transação `withOrg` (tenant + ator, então as policies `*_actor_scope` valem),
um savepoint por provedor, sem N+1. Só existência, estado e contagem: nenhum nome de pessoa nem
dado clínico. `client` → `403` (REST) / `FORBIDDEN` (Action).

**`GET /api/v1/pending-items`** — os grupos de antes (`pgrsExpired`, `controlsOverdue`,
`episLowStock`, top 5 cada) + `providers[]` (só acréscimo). Cada item: `key`, `audience`
(`mine` = atos que só o usuário da sessão faz; `org` = prazos do tenant no escopo dele), `title`,
`description`, `status` (`ok`\|`error`), `count` e `overdue` (**`null` em erro, nunca 0**),
`label`, `severity` (`high`\|`medium`, só com `count > 0`) e `href`. Um provedor com falha vem
`error` sem derrubar os outros; se a leitura dos grupos de antes falhar, a requisição falha (nunca
lista vazia falsa).

| Provedor                           | Aba    | O que conta                                                                     |
| ---------------------------------- | ------ | ------------------------------------------------------------------------------- |
| `pgr_reviews_assigned`             | `mine` | PGRs em que o usuário da sessão é o revisor designado em vigor, sem parecer     |
| `companies_without_service`        | `mine` | Empresas não inativas sem nenhum serviço ativo (só o owner vê)                  |
| `pgr_validity`                     | `org`  | PGR publicado por último em cada empresa e obra, vencido ou a vencer em 30 dias |
| `controls_overdue`                 | `org`  | Medidas de controle aplicáveis com prazo vencido                                |
| `trainings_validity`               | `org`  | Último registro por funcionário e treinamento, vencido ou a vencer em 30 dias   |
| `epi_low_stock`                    | `org`  | Itens de estoque com saldo abaixo do mínimo                                     |
| `epi_ca_validity`                  | `org`  | EPIs com saldo e CA vencido ou a vencer                                         |
| `pgr_signatures_pending`           | `org`  | PGRs cuja última solicitação de assinatura está aberta e no prazo               |
| `service_order_signatures_pending` | `org`  | OS não canceladas cuja última solicitação de assinatura está aberta e no prazo  |

Os provedores com área (`safety`) não aparecem para o colaborador sem essa área. `pgrsExpired`
segue a regra de `pgr_validity` (PGR em rascunho ou substituído por um publicado depois não conta).

**Provedores da Medicina (M4).** Aba `org`, serviço `medicine`. Mesmos critérios dos 5 grupos
médicos legados abaixo: o provedor chama as **mesmas** funções `org*Tx` (a situação é derivada em
código), no savepoint da mesma transação, e descarta nomes e textos. Rótulo só com contagem: sem
nome de trabalhador, CID, diagnóstico, texto do médico nem assunto da comunicação. `href`: direto
à tela do alvo quando todas as pendências são de uma só empresa ou trabalhador; senão `/medicine`.

| Provedor                      | Área      | O que conta (= grupo legado)                                                                 | Atrasado (`overdue`)     |
| ----------------------------- | --------- | -------------------------------------------------------------------------------------------- | ------------------------ |
| `medical_communications_open` | (as duas) | Comunicações ao PGR em aberto (`medicalCommunicationsOpenTotal`)                             | —                        |
| `cat_notices_pending`         | `health`  | CAT indicada pelo médico sem desfecho (`catNoticesPendingTotal`)                             | —                        |
| `custody_transfers_pending`   | `health`  | Termos de transferência de prontuários pendentes (`custodyTransfersPendingTotal`)            | —                        |
| `immunization_pending`        | `health`  | GES com imunização pendente (`immunizationPendingTotal`)                                     | GES com reforço atrasado |
| `risk_change_exams_pending`   | `health`  | Exames de mudança de riscos a avaliar, exigidos ou atrasados (`riskChangeExamsPendingTotal`) | prazo anterior a hoje    |

Gravidade `high` só com atraso. A comunicação ao PGR não tem área: a equipe do PGR (Segurança)
dá ciência e responde, a Medicina é a autora; a RLS (Medicina **ou** PGR + escopo) recorta as
empresas. Notificações: um aviso por provedor (chave = a do provedor; título, destino e gravidade
do provedor). No sino, cada provedor da Medicina entra no comando único como um `exists` de
candidato (condição necessária e barata; exato na CAT), e a função `org*Tx` só roda quando há
candidato (sem savepoint). Sem dado da Medicina: 1 comando (owner) ou 2 (colaborador). Follow-up:
filtrar os estados terminais dentro das `org*Tx` (vale também para os grupos legados).

- **UUID no `href`:** com `focus`, o `href` de `cat_notices_pending` e
  `risk_change_exams_pending` leva o id do trabalhador (`/employees/{id}`) em `providers[]` e em
  `/notifications`. É o mesmo público que já recebe o nome dele nos grupos legados; o nome nunca
  vai no provedor.
- **Comunicação sem Medicina:** a comunicação continua pendente quando a empresa desliga a
  Medicina e mantém o PGR (RLS `medicineOrPgr`), como no grupo legado.

**Grupos médicos legados e a área `health` (decisão M4):** ficam como estão, sem filtro de área no
núcleo. A RLS já aplica a área ao colaborador com escopo: as policies `*_module_access` leem
`company_modules`, cuja linha `medicine` só é visível a quem tem `health` na empresa — CAT, termo,
imunização e mudança de riscos somem para o colaborador só de Segurança (teste de integração). A
comunicação ao PGR continua visível a ele de propósito (é quem responde). Um filtro no núcleo seria
redundante para quatro grupos e errado para a comunicação.

**`GET /api/v1/notifications`** — a mesma fonte. A REST só ganha campos: as chaves, títulos,
destinos e gravidades de antes continuam (`pgrs_expired`, `controls_overdue`,
`trainings_expired`, `trainings_due_soon`, `epis_low_stock`, `epis_ca_expired`,
`epis_ca_due_soon`), e o "lido" guardado no navegador com essas chaves continua valendo. Novas:
`pgrs_due_soon` e uma por provedor novo (chave = a do provedor). Campos novos: `status`
(`ok`\|`error`; provedor com falha vira aviso `{key}:error`, nunca some), `audience`, `count` e
`providerKey`.

**Mudança explícita (decisão para o Carlos):** o aviso `epis_pending_return` ("EPI(s) a devolver")
foi **removido**. EPI entregue e não devolvido é EPI em uso, sem prazo: não é pendência. A tela
`/epi-returns` continua.

**`GET /api/v1/notifications/badge`** — leitura mínima do sino: `{ keys, failed }`. `keys` são as
mesmas chaves de `/notifications` com pendência, lidas num único `select exists(…)` (sem contagens);
`failed: true` quando não foi possível verificar (o sino mostra "!", nunca "sem avisos").

## Seletor com busca (F8 · P11) — `search*OptionsAction` + `GET /api/v1/<recurso>?q=`

Seletores de formulário com busca no servidor (componente `_ui/combobox.tsx`, padrão WAI-ARIA
"combobox with listbox popup"). Contrato em `domains/platform/select-options.ts`; consulta em
cada repositório (`search*Options`), dentro de `withOrg` — tenant da sessão e escopo do
colaborador pelas policies `*_actor_scope`, como na listagem. **Sem rota nova:** as sete
listagens abaixo respondem no modo seletor quando a URL traz `q` (mesmo vazio); sem `q`, a
listagem paginada continua igual.

- **Entrada:** `q` (texto, até 100 caracteres; vazio = primeiras opções), `id` (UUID: resolve o
  rótulo de um valor já escolhido) e os filtros de contexto da tabela. O contexto **só
  restringe** (`AND` com o tenant e o escopo); UUID inválido → `422 VALIDATION`.
- **Busca:** `ILIKE` com `%`, `_` e `\` do usuário escapados (texto literal, nunca curinga),
  valor sempre como parâmetro; sem normalização de acento (o repositório não tinha). A
  `?search=` das mesmas listagens passou a escapar os curingas também.
- **Saída (200):** `{ items: { value, label, description }[], hasMore }`, no máximo 20 itens em
  ordem alfabética; `hasMore: true` quando há mais (o seletor pede para refinar, nunca corta em
  silêncio). Outro tenant ou fora do escopo → lista vazia (sem `404`). `client` → `403`.

| Action (`officeAction`, só leitura)               | REST (`GET`, com `q`) | Contexto                           | Busca em                          | `description`                               |
| ------------------------------------------------- | --------------------- | ---------------------------------- | --------------------------------- | ------------------------------------------- |
| `pgr/companies.searchCompanyOptionsAction`        | `/api/v1/companies`   | `module` (`pgr`\|`medicine`)       | razão social, nome fantasia, CNPJ | nome fantasia · cidade/UF                   |
| `pgr/employees.searchEmployeeOptionsAction`       | `/api/v1/employees`   | `module`, `companyId`, `gesId`     | nome, matrícula (**nunca CPF**)   | `Matrícula N` · função (sem CPF, sem saúde) |
| `pgr/ges.searchGesOptionsAction`                  | `/api/v1/ges`         | `companyId`, `workUnitId`          | nome                              | unidade de obra                             |
| `pgr/work-units.searchWorkUnitOptionsAction`      | `/api/v1/work-units`  | `companyId`                        | nome, nº do contrato              | contrato · empresa (sem `companyId`)        |
| `pgr/risks.searchRiskOptionsAction`               | `/api/v1/risks`       | `companyId`, `workUnitId`, `gesId` | descrição                         | GES · grupo do agente                       |
| `inspections/vehicles.searchVehicleOptionsAction` | `/api/v1/vehicles`    | `companyId`                        | placa, marca, modelo              | marca modelo                                |
| `safety/accidents.searchIncidentOptionsAction`    | `/api/v1/incidents`   | `companyId`                        | nº (`INC-0007`), local, área, CAT | empresa · local (sem funcionário/saúde)     |

Exemplos: `GET /api/v1/ges?q=solda&companyId={id}` (só GES da empresa) ·
`GET /api/v1/employees?q=&id={id}` (rótulo do funcionário escolhido) ·
`GET /api/v1/companies?q=&module=pgr` · `GET /api/v1/incidents?q=INC-0007`. Funcionário: sem
`companyId`, o `label` é `Nome — Razão social` (distingue homônimos; nunca CPF); com `companyId`,
só o nome. Incidentes (§18): rótulo `INC-0007 · Típico — 2026-03-10` (data no fuso
`America/Sao_Paulo`), ordem do nº mais recente (não alfabética); a busca textual da
listagem de incidentes continua em `?search=`. Testes: `__tests__/integration/platform/select-options.test.ts`
(tenant, escopo, contexto, curingas, limite, sigilo e REST = Action).

## Rotas de UI (superfície HTTP navegável)

Área autenticada `(protected)` — layout aplica `requireTenantContext`; cada página de CRUD
aplica `requireOfficeStaffPage()` (papel `client` → `forbidden()`); detalhe/edição por id
inexistente ou de outro escritório → `notFound()`.

| Rota                                                                         | Descrição                                                                                                                                             |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/dashboard`                                                                 | Painel (área autenticada)                                                                                                                             |
| `/team/[userId]/access`                                                      | Escopos de acesso do membro por empresa, obra e área (só owner; NOB-175)                                                                              |
| `/companies` · `/companies/new` · `/companies/[id]/edit`                     | Empresa (lista paginada / criar / detalhe=edição)                                                                                                     |
| `/companies/{id}/modules`                                                    | GET (habilitações + histórico), PUT (owner)                                                                                                           |
| `/companies/{id}/medical-risk-sources`                                       | GET (fontes/riscos paginados), POST (registrar fonte pendente)                                                                                        |
| `/companies/{id}/machines`                                                   | GET/POST; `/{machineId}` GET/PUT/DELETE lógico; `/options` GET                                                                                        |
| `/pgr/{id}/readiness`                                                        | GET conferência de preenchimento/consistência; aviso `medical_communications_open` (§13)                                                              |
| `/pgr/{id}/reviews`                                                          | GET/POST amostras; `/{sampleId}` GET; `/{sampleId}/decisions` POST                                                                                    |
| `/pgr/{id}/approval`                                                         | GET estado da revisão por documento; POST ativa; `/reviewer`, `/decisions` e cancelamento via POST                                                    |
| `/pgr-basic-offers`                                                          | GET/POST versões; `/{id}` GET; `/{id}/publication` PUT                                                                                                |
| `/work-units` · `/work-units/new` · `/work-units/[id]/edit`                  | Unidade de obra (+ copiar endereço da empresa)                                                                                                        |
| `/job-roles` · `/job-roles/new` · `/job-roles/[id]/edit`                     | Função                                                                                                                                                |
| `/ges` · `/ges/new` · `/ges/[id]/edit`                                       | GES (lista + card "Total"; edição gerencia vínculos e expostos)                                                                                       |
| `/employees` · `/employees/new` · `/employees/[id]` · `/employees/[id]/edit` | Funcionário (lista filtrável / criar / ficha / editar)                                                                                                |
| `/pgr` · `/pgr/new` · `/pgr/[id]` · `/pgr/[id]/edit`                         | PGR (lista + filtro Empresa→Obra / criar com aceite NR-01 / **editor em abas**: Informações + GES + Revisões + Consolidada + Assinatura / editar)     |
| `/signature-requests/[token]`                                                | **Pública** (sem Clerk) — captura de assinatura do PGR pelo token; exibe só o snapshot mínimo (`no-store`)                                            |
| `/risks` · `/risks/new` · `/risks/[id]` · `/risks/[id]/edit`                 | Riscos do GES (lista + filtro Empresa→Obra→GES / criar / detalhe / editar / reutilizar por prefill)                                                   |
| `/risks/[id]/assessments` · `.../new` · `.../[assessmentId]/edit`            | Avaliações 5×5 do risco (histórico + vigente / criar com preview / editar) — atalho no detalhe do risco                                               |
| `/risks/[id]/control-measures` · `.../new` · `.../[measureId]/edit`          | Medidas de controle 5W2H por nível NR-01 (lista + estado derivado/vencida + contexto/avaliação vigente / criar / editar) — atalho no detalhe do risco |
| `/categories` · `/categories/new` · `/categories/[id]/edit`                  | Categoria (catálogo `epi`/`machine`; detalhe=edição)                                                                                                  |
| `/medicos` · `/medicos/new` · `/medicos/[id]/edit`                           | Médicos do trabalho (lista + busca nome/CRM + filtro status / criar / detalhe=edição)                                                                 |
| `/medicine`                                                                  | Painel da Medicina (empresas com Medicina, contagem pela validade informada do último exame, funcionários por empresa)                                |
| `/medicine/procedures` · `/companies/[id]/exam-proposal`                     | Catálogo de procedimentos (Tabela 27, consulta) · proposta de exames da empresa (só leitura, sem aprovar) — NOB-147                                   |
| `/medicine/ntep`                                                             | Consulta à Lista C (NTEP) por CID-10, classe CNAE ou empresa (só leitura, informativa) — NOB-113                                                      |
| `/companies/[id]/pcmso-readiness`                                            | Conferência dos dados do PCMSO (pendências, etapas inexistentes e avisos; só leitura) — NOB-148                                                       |
| `/companies/[id]/interpretation-criteria`                                    | Critérios de interpretação e condutas por exame do plano aprovado (versões; só o coordenador vinculado registra) — NOB-153                            |
| `/companies/[id]/pcmso-text`                                                 | Texto-base do PCMSO: blocos fixos e editáveis, histórico (`?historico=<bloco>`); só o coordenador em vigor edita — NOB-109                            |
| `/companies/[id]/health-campaigns(/new\|/[campaignId])`                      | Campanhas de saúde: plano por mês, sugestão do catálogo, criar, editar, realização, histórico, excluir (só planejada) — NOB-108                       |
| `/companies/[id]/pcmso-action-schedule(/[cycleId](/actions/…))`              | Cronograma anual de ações do PCMSO: ciclos, plano 5W1H, mês a mês, pendências, indicadores, histórico — NOB-110 F5a                                   |
| `/companies/[id]/fatigue-program(/checkins)`                                 | Programa de fadiga: configuração (coordenador), agregados; `/checkins` = área clínica — NOB-142                                                       |
| `/companies/[id]/analytical-report`                                          | Relatório analítico anual do PCMSO (contexto do período, elaboração pelo coordenador, prévia e versões) — NOB-154                                     |
| `/health-exams` · `/health-exams/new` · `/health-exams/[id]/edit`            | Gestão de Saúde/ASO (lista + busca + filtros tipo/empresa/funcionário; erro ≠ vazio / criar, `?employeeId=` pré-seleciona / editar)                   |
| `/health-exams/[id]/aso`                                                     | Conferência do ASO (NR-7 7.5.19.1), exames realizados com data e prévias arquivadas — NOB-152                                                         |
| `/health-exams/[id]/clinical-record`                                         | Prontuário clínico do exame (só o médico vinculado) e comunicação de restrição ao RH — NOB-155                                                        |
| `/absences/[id]/clinical`                                                    | Área clínica do afastamento (atestado e CID), só o coordenador do PCMSO — NOB-139                                                                     |
| `/form-controls` · `/form-controls/new` · `/form-controls/[id]/edit`         | Controle de formulário (ISO); form com preview em tempo real do cabeçalho                                                                             |

## Invariantes de isolamento (multi-tenant)

- Tenant ativo sempre da sessão; nunca de input do cliente.
- Detalhe/edição/exclusão de id de outro escritório → `NOT_FOUND` (nunca dado alheio).
- Papel `client` → `FORBIDDEN`/`forbidden()` em qualquer operação.
- `UNIQUE(org_id, cpf)` / `(org_id, cnpj)`: mesmo valor aceito entre escritórios, bloqueado no
  mesmo escritório.
- Nº de expostos do GES é derivado e somente leitura.

## Protocolo de testes com cURL (para o time)

Roteiro reproduzível para validar endpoints **sem** UI. Regra: teste sempre o **status HTTP** e o
**corpo** (`ActionResult`). Server Actions **não** são testáveis por cURL (POST-only + header
`Next-Action`); teste sempre pelo **espelho REST** `/api/v1`.

### 0. Pré-requisitos

```bash
npm run dev                 # sobe em http://localhost:3000 (lê .env.local)
# jq opcional, só p/ ler o corpo bonito. Em .env.local (local/homolog):
#   APP_ENV=local                 # obrigatório: sem APP_ENV o bypass fica desligado
#   DEV_API_AUTH_BYPASS=true      # libera /api/v1 sem sessão Clerk
#   DEV_TENANT_ID=<orgId de teste>
export BASE=http://localhost:3000
```

### 1. `/api/v1` (CRUD) — via **bypass DEV** (sem login)

O tenant/papel vêm dos headers `x-dev-*`. Padronize um helper:

```bash
api() { curl -s -w '\n[HTTP %{http_code}]\n' \
  -H 'content-type: application/json' \
  -H 'x-dev-tenant: org_a' -H 'x-dev-role: owner' "$@"; }

# Fluxo CRUD completo (esperado ao lado):
api "$BASE/api/v1/companies"                                   # 200 { rows, total }
api -X POST "$BASE/api/v1/companies" \
  -d '{"razaoSocial":"Teste Ltda","riskGrade":3}'             # 201 (recurso)
api "$BASE/api/v1/companies/<id>"                              # 200
api -X PUT "$BASE/api/v1/companies/<id>" \
  -d '{"razaoSocial":"Teste 2","riskGrade":2}'                # 200
api -X DELETE "$BASE/api/v1/companies/<id>"                    # 204 (sem corpo)
```

**Casos obrigatórios** (todo CRUD): valide os 4xx canônicos, não só o caminho feliz:

```bash
# 422 VALIDATION (zod)      — campo fora do domínio
api -X POST "$BASE/api/v1/companies" -d '{"razaoSocial":"X","riskGrade":9}'
# 409 DUPLICATE             — repete valor único no mesmo tenant (ex.: cnpj)
# 404 NOT_FOUND cross-tenant — id de OUTRO escritório:
api -H 'x-dev-tenant: org_a' "$BASE/api/v1/companies/<id_do_org_b>"   # 404
# 403 FORBIDDEN             — papel client:
curl -s -o /dev/null -w '%{http_code}\n' \
  -H 'x-dev-tenant: org_a' -H 'x-dev-role: client' "$BASE/api/v1/companies"  # 403
```

> **Isolamento** é o caso crítico: trocar `x-dev-tenant` NUNCA pode devolver dado de outro escritório
> (id alheio → 404, list → só o tenant do header).

### 2. `/api/integrations/*` — exige **sessão Clerk real**

Não há bypass aqui (o `proxy.ts` protege e não há dado de tenant). Sem sessão → **307/redirect** para
o sign-in (nunca é proxy aberto). Para testar o caminho feliz, copie o cookie `__session` do navegador
logado (DevTools → Application → Cookies) e mande no header:

```bash
SESSION='<valor do cookie __session>'
curl -s -w '\n[HTTP %{http_code}]\n' -H "cookie: __session=$SESSION" \
  "$BASE/api/integrations/cep/01001000"      # 200 ok(endereço)
curl -s -o /dev/null -w '%{http_code}\n' "$BASE/api/integrations/cep/99999999"  # 404 (autenticado) / 307 (sem sessão)
curl -s -o /dev/null -w '%{http_code}\n' "$BASE/api/integrations/cep/123"       # 422 formato / 307 sem sessão
```

### 3. Provedores externos direto (isola "é a API deles ou o nosso código?")

```bash
curl -s "https://viacep.com.br/ws/01001000/json/" | jq .
# BrasilAPI 403 sem User-Agent → sempre mande um:
curl -s -A 'sst-manager/1.0' "https://brasilapi.com.br/api/cnpj/v1/00000000000191" | jq '.razao_social'
```

### 4. Checklist antes de abrir PR de CRUD

- [ ] `/api/v1/<resource>` responde GET/POST e `/[id]` responde GET/PUT/DELETE (201/204 corretos).
- [ ] 422 / 409 / 404 cross-tenant / 403 (papel client) reproduzidos por cURL.
- [ ] Recurso documentado neste arquivo (tabelas "Recursos" + "Sumário").
- [ ] Requests adicionados ao `sst-manager.postman_collection.json` (pasta do recurso).

## Serviços por empresa — NOB-100

GET `/api/v1/companies/{id}/modules?page=1&pageSize=20` retorna `{modules,history:{rows,total}}`. A consulta exige equipe interna. PUT usa `{module:"pgr"|"medicine",enabled:boolean,reason:string}` (motivo obrigatório, até 500 caracteres), exige owner e retorna as habilitações. Ambas as superfícies usam o mesmo core das Actions `getCompanyModuleOverviewAction` e `changeCompanyModuleAction`. Empresa fora do tenant → NOT_FOUND; colaborador tentando alterar → FORBIDDEN; entrada inválida → VALIDATION.

**Serviços no cadastro (reextração da #137, SEG-05; a #137 não tem card NOB próprio, e o commit saiu com o prefixo `NOB-119`):** `POST /api/v1/companies` e `createCompanyAction` aceitam `initialModules` (`["pgr"|"medicine"]`, opcional, sem repetição) e `moduleReason` (obrigatório com seleção, até 500 caracteres). Mesmo core nas duas superfícies (`server/platform/company-registration-core.ts`). Empresa, serviços e histórico (`company_module_events` com ator e motivo) gravam numa transação só: falha em qualquer parte desfaz o cadastro. Só o owner habilita: colaborador que envia `initialModules` recebe `403 FORBIDDEN` e nada é criado, o mesmo padrão do `PUT …/modules` (recusa explícita, nunca ignorar). Sem seleção, a empresa nasce sem serviços, como antes. Na tela, só o owner vê a escolha; a edição não a mostra.

**Consistência e proteção no banco (NOB-170/171):**

- **Uma única fonte de verdade:** `company_modules` com `enabled = true`. A listagem (`pgrEnabled`/`medicineEnabled`), a página de serviços, os seletores (`listCompanyOptionsAction(module)`) e as policies usam o mesmo predicado `companyModuleScope`, que qualifica as colunas pela tabela.
  - Antes, no SELECT da listagem, o drizzle omitia o nome da tabela, e a subconsulta comparava `company_modules` com ela mesma. Resultado: "Sem módulos" para empresas habilitadas.
- **Owner também no banco (migration `0078_company_module_owner_writes`):** policies restritivas aceitam INSERT/UPDATE em `company_modules` e INSERT em `company_module_events` só quando o ator da sessão (`app.current_actor`) é administrador do escritório (`owner`/`org:admin`).
  - O evento registra o próprio ator em `changed_by`.
  - O core passa o ator à sessão.
- **Falhas de leitura** aparecem como erro com "Tentar novamente", nunca como "Desabilitado" ou "Nenhuma empresa".
- **Tela `/companies/{id}/services`:**
  - um cartão por serviço, com status "Habilitado"/"Desabilitado" (texto e ícone);
  - a ação conforme o estado, só para o owner;
  - um diálogo de confirmação com empresa, estado atual e novo, consequência e motivo obrigatório (até 500 caracteres);
  - o estado vem do servidor após a resposta, sem atualização otimista;
  - histórico recolhível, em que eventos de migration aparecem como "Sistema".
- **Listagem `/companies`:** "PGR ativo/desabilitado", "Medicina ativa/desabilitada" ou "Nenhum serviço habilitado".

A mudança de estado e o evento são transacionais. Repetir o estado atual não duplica histórico. Desabilitar preserva registros; RLS bloqueia uso de PGR/exames para a empresa. Não altera Pro, trial, preços ou Stripe. UI: `/companies/{id}/services`, acessível na lista de empresas. Medicina sem PGR e o registro externo são integrados na NOB-98.

## Fontes de riscos para Medicina — NOB-98

GET `/api/v1/companies/{id}/medical-risk-sources?page=1&pageSize=20` retorna `{rows,total,validationAvailable,validationNotice}`. Cada fonte inclui origem/referência/versão/fingerprint, registro por usuário/data, situação de atualização (`current`, `changed`, `unavailable`, `superseded`, `external_reference`), avisos e riscos com estado de revisão. Não exige PCMSO cadastrado.

POST externo: `{kind:"external",title,reference (≥ 5 caracteres),version,documentDate?,preparedBy?,reviewDueOn?,risks:[{agentType,description,exposureGroup,jobRole?,possibleInjuries?,exposureDescription?,noxiousAgentCode?}],supersedesSourceId?}`. POST interno: `{kind:"internal",pgrId,supersedesSourceId?}`. Retorno 201 com os metadados da fonte. Ambos validam empresa/tenant e Medicina habilitada. A origem interna também respeita acesso ao PGR. Apenas funcionários internos owner/collaborator; cliente → 403.

Importação nunca aceita status, aprovador ou dados clínicos não previstos. Os riscos começam pendentes e não são liberados automaticamente para PCMSO. A revisão exige autorização profissional ativa por empresa, conforme o fluxo abaixo.

### PGR externo em empresa só com Medicina — NOB-111

O fluxo da NOB-98 já permitia, com **Medicina habilitada e PGR desabilitado**:

- registrar o PGR de terceiros como fonte externa;
- validar cada risco pelo profissional autorizado pela empresa-cliente;
- usar só os riscos validados no plano e no PCMSO.

A NOB-111 completa as lacunas desse fluxo (migration `0079_external_pgr_provenance`, aditiva):

- **Proveniência do documento.** `documentDate`, `preparedBy` e `reviewDueOn` (colunas em `medical_risk_sources`), só como o documento informa e sempre opcionais.
  - O CHECK as limita a fontes externas e exige revisão ≥ data do documento.
  - Data do documento futura → `422`.
  - A referência exige ≥ 5 caracteres.
  - Avisos: data do documento não informada; data de revisão informada já vencida (nesse caso, registrar a versão revisada como nova fonte).
- **Código do agente nocivo informado na origem.** `noxiousAgentCode` (formato da Tabela 24, `NN.NN.NNN`), pendente de validação como o resto do risco.
  - A proposta de exames passa a aplicar as regras também aos riscos externos validados. Antes, todo risco externo caía em "sem código".
  - Sem código, o coordenador define os exames; nada é inventado.
- **Situação da fonte (derivada, não gravada):** `registered_without_risks`, `awaiting_validation`, `validated`, `rejected`, `superseded`, `origin_changed`. Ausência de riscos nunca é ausência comprovada.
- **Origem no PCMSO.** `riskBasis.origin` ("PGR interno", "PGR externo validado" ou ambos) e, por fonte, `origin`, `reference`, `documentDate`, `preparedBy`, `validatedRisks` e `lastValidatedOn`.
  - Fonte externa sem risco validado nunca recebe o rótulo de validada.
  - Prévias já arquivadas não mudam.
- **Permissões.** O recurso é do escopo Medicina (RLS `medical_sources_module_access`).
  - O módulo PGR continua fechado para a empresa: `pgr_module_access` recusa leitura e escrita de PGR interno.
  - Owner, colaborador e médico coordenador não validam riscos pelo papel.
  - O plano continua dependendo da decisão e aprovação do médico (NOB-150).
- **Fora do escopo.**
  - Upload do arquivo do PGR externo: a referência é textual e não há bucket.
  - Extração automática de PDF e IA.
  - Revogação de fonte sem nova versão: a invalidação é feita por rejeição dos riscos pelo profissional autorizado ou por nova versão. Quem poderia revogar uma fonte inteira não está definido, então o fluxo falha fechado.

## Autorização profissional e revisão de riscos — NOB-98

Área `/risk-authorizations` e `/risk-authorizations/{companyId}`. Reutiliza contas e vínculos existentes na organização. A indicação **da empresa-cliente** é feita pelo representante da própria empresa (NOB-176) ou registrada pelo owner, sempre com referência à evidência e motivo; o indicado utiliza login próprio para autorizar ou revogar profissionais naquela empresa. Owner/colaborador não recebem esses poderes automaticamente. Os demais endpoints continuam restritos à equipe do escritório.

| Recurso                                                  | Métodos                                                                                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/companies/{id}/risk-authorizations?page=1&pageSize=20` | GET: capacidades, candidatos permitidos, autorizações, histórico e inventário; PUT: indicação/revogação pelo representante da empresa ou pelo owner |
| `/companies/{id}/risk-authorizations/professionals`      | PUT: concessão/revogação somente pelo autorizador atual                                                                                             |
| `/companies/{id}/medical-risks/{entryId}/review`         | POST: decisão pelo profissional com autorização ativa e Medicina habilitada; retorna 201                                                            |

Essas rotas usam tenant/usuário da sessão e verificam vínculo e escopo da empresa no core/repositório. Atores e datas são definidos no servidor. GET permite owner, representante da empresa, autorizador e profissional ativo, e devolve também `appointmentOrigin` (`office_owner`, `company_representative` ou `null`), que diz em que condição a conta pode indicar. Profissional vê apenas suas próprias autorizações/eventos/decisões, além dos riscos da empresa. Candidatos pertencem à organização e têm vínculo compatível, disponíveis somente a owner/representante/autorizador. A lista visual limita-se a 1.000 contas com aviso de truncamento; histórico/fontes paginados.

PUT indicação: `{userId: "conta-existente" | null, evidence: "referência à indicação da empresa", reason: "motivo"}`. `null` revoga a indicação. Substituir o autorizador remove seu poder imediatamente; concessões profissionais vigentes persistem até revogação explícita. Remover o vínculo com a organização encerra as concessões atuais por FK; histórico permanece. Evidência é referência textual, sem upload novo ou verificação externa de autenticidade.

Quem indica (NOB-176, SEG-20): o owner do escritório, em qualquer empresa, ou o representante da empresa, que é a conta `client` vinculada àquela empresa por `scoped_company_id` ou por escopo de acesso (`member_access_scopes`, NOB-175). O representante não indica a própria conta, e a conta que já é o autorizador atual ou tem autorização profissional ativa na empresa não indica (`403 FORBIDDEN`). Empresa fora do vínculo → `403`, ou `404` quando o escopo de acesso esconde a empresa. O corpo não muda; campo extra, como um ator informado pelo cliente, → `422`. Cada evento do histórico grava em `details.origin` quem indicou (`company_representative` ou `office_owner`), além do ator, da data, da evidência e do motivo. As mesmas regras valem no banco (policies `risk_authorizers_owner_insert`/`_update`, migration `0084`). Matriz e pendências: `docs/planning/nob-176-autorizador-e-riscos-alterados.md`.

PUT profissional ativo: `{userId, active:true, identity:{fullName, profession, registration:{kind:"registered",council,number,region?}}, reason}`. Registro não aplicável: `registration:{kind:"not_applicable",reason}`. Declaração pelo cliente/responsável, sem inferir profissão ou conselho obrigatório. Revogação: `{userId,active:false,reason}`. Não se criam contas/convites ou regras comerciais neste fluxo.

POST revisão: `{status:"validated"|"rejected",reason,expectedStatus:"pending"|"validated"|"rejected",expectedReviewedAt:ISO8601|null}`. Utilizar status/data da leitura. Concorrência ou origem interna alterada, indisponível ou substituída na validação → `422 VALIDATION`; conta sem poder → `403 FORBIDDEN`; recurso fora do tenant → `404 NOT_FOUND`. Rejeição pode registrar problema em fonte antiga. Importação sempre inicia pendente; uma nova versão exige nova revisão. Sem aprovação em lote ou inferência técnica automática. Nova decisão registra histórico adicional.

Estado e histórico são transacionais. A decisão guarda usuário, instante, motivo, identificação profissional vigente e fingerprint da fonte. Conteúdo importado é imutável; `app_runtime` atualiza somente os quatro campos de revisão. Eventos/decisões não permitem UPDATE/DELETE pelo runtime. Migration aditiva `0056_company_risk_authorizations`, sem backfill de autorizações técnicas, a aplicar pelo processo normal após revisão.

### Declaração de inexistência de riscos — NOB-156

Em `domains/medicine/risk-absence.ts`, `server/medicine/risk-absence-core.ts` e `repositories/risk-absence-declarations.ts`. Migrations `0068_medical_risk_absence_declarations` e `0080` (função pelo id, NOB-112/NOB-110).

**Quem declara.**

- Só o profissional com autorização ativa de validação de riscos nesta empresa (a mesma desta seção), dentro do escopo da conta. A RLS repete a regra, com o ator da sessão.
- Owner, colaborador, cliente sem autorização e outro tenant → `403`.

**O que declara.** Que o GES, para uma função ou para o grupo todo (função vazia), não tem exposição a riscos que exijam controle médico, numa versão da fonte, com justificativa (mínimo de 20 caracteres).

**Função (NOB-112).**

- A função vai pelo id: `jobRoleId` de uma função cadastrada desta empresa, deste tenant, vinculada ao GES escolhido (`ges_job_roles`). Id de outro GES, de outra empresa, de outro tenant ou inexistente → `422` com a mensagem em `fields.jobRoleId`, e nada é gravado. Sem `jobRoleId` (ou vazio) = grupo todo.
- `jobRole` (texto) não é mais aceito no POST → `422` com a dica em `fields.jobRole`. Texto livre não identifica a função: digitação errada nunca valia, e renomear a função invalidava a declaração.
- O GET devolve `groups[].jobRoles` (`id`, `title`) para quem pode declarar; a tela escolhe a função numa lista do GES e envia o `id`.
- A declaração grava `job_role_id` e, como texto histórico, o título no momento da declaração (`job_role`). O GET devolve `jobRole` (título declarado), `jobRoleId` e `currentJobRole` (título atual, se renomeada; `null` sem id).
- Banco: FK composta `(job_role_id, org_id, company_id)` → `job_roles (id, org_id, company_id)` (mesmo tenant e mesma empresa); `ON DELETE SET NULL (job_role_id)`: excluir a função zera só o id, e a declaração deixa de valer. CHECK: grupo todo nunca tem id. Policy de inclusão: título vazio sem id, ou id vinculado ao GES com o título atual da função; texto sem id não entra mais. Uma declaração por fonte, GES e função (pelo id), mesmo depois de renomeada.

**Nunca automática.**

- Cadastro vazio nunca vira inexistência.
- Fonte substituída, mudada em relação ao PGR ou indisponível → `422`.
- Grupo/função com risco pendente ou validado nessa fonte → `422` (para o grupo todo, risco de qualquer função impede).
- Repetir o escopo na mesma fonte → `422`.

**Vigência.**

- Vale só para a versão da fonte em que foi feita: nova fonte exige nova declaração.
- `medical_risk_absence_declarations` é só inclusão (`app_runtime` com SELECT e INSERT), com autor, data e justificativa.

**ASO (conteúdo v2).**

- Com declaração vigente para o GES/função do funcionário e nenhum risco pendente ou validado, o item c traz `risksAbsence` (texto fixo de inexistência, fonte, versão, autor e data) e não bloqueia.
- Riscos pendentes continuam bloqueando.
- Com riscos validados, valem os riscos, e o aviso `risk_absence_conflict` aparece.
- Sem declaração: `risks_absence_not_declared` ou `risk_source`, como antes.
- A função casa pelo id da função cadastrada do funcionário, e ela precisa continuar vinculada ao GES da declaração. Renomear a função não muda nada. Funcionário trocado de função, ou função desvinculada do GES → não vale, e a mensagem de `risks_absence_not_declared` explica.
- Declarações antigas (só título): a migração `0080` preenche `job_role_id` só quando é inequívoco (exatamente uma função da mesma empresa com exatamente aquele título, vinculada ao GES da declaração). As demais ficam sem id, não valem e a mensagem pede regularização: o profissional autorizado declara de novo escolhendo a função do GES. Nada é associado por semelhança de texto, apagado ou reescrito (autor, data e justificativa ficam).

Telas: seção "Declarações de inexistência de riscos" em `/companies/{id}/medical-risks` e em `/risk-authorizations/{id}`, onde o profissional valida os riscos.

Actions em `actions/medicine/risk-authorizations.ts`: listRiskAuthorizationCompaniesAction, getRiskAuthorizationWorkspaceAction, appointCompanyAuthorizerAction, authorizeCompanyProfessionalAction e decideCompanyRiskAction. Action e REST compartilham core.

Esse registro não verifica conselho profissional nem substitui assinatura do documento, parecer técnico humano ou homologação autenticada.

As fontes são imutáveis; novo registro pode substituir uma fonte anterior da mesma empresa. Fonte repetida → DUPLICATE/409; fonte anterior fora da empresa → FK_NOT_FOUND/422; PGR ausente/de outro tenant → NOT_FOUND/404; Medicina não habilitada → FORBIDDEN/403; JSON/entrada inválidos → VALIDATION/422. Até 500 riscos por fonte. Fonte sem riscos gera aviso explícito e não equivale a ausência de exposição. O fingerprint inclui inventário e avaliação vigente, sem depender apenas do número da revisão. Fonte externa exige referência manual a sua origem; não há extração de PDF, prescrição médica ou geração de PCMSO nesta entrega.

## Catálogo de procedimentos e proposta de exames — NOB-147

Fatia da NOB-109, **sem migration**. Catálogo = **Tabela 27 do eSocial** (S-1.3, NT 07/2026 rev. 20/10/2026), importada verbatim do anexo oficial por `scripts/medicine/import-esocial-table-27.ts` para `domains/medicine/procedures/esocial-table-27.json`, com URL, versão e SHA-256 da fonte. Código fora da tabela → `VALIDATION`/`404`; `9999` ("Outros") exige descrição (`procedureSelectionSchema`). O catálogo não guarda resultado clínico; a linha do ASO leva só indicação e data (`toAsoProcedureLine`).

### Lista C — NTEP (NOB-113, MED-16)

**Sem migration.** É um catálogo global de referência, sem dado de pessoa, **distinto da Tabela 27** (procedimentos, NOB-147).

- **Fonte.** Decreto nº 3.048/1999, Anexo II, **Lista C**, incluída pelo Decreto nº 6.957/2009.
  - Fonte primária: o texto atualizado da Câmara dos Deputados.
  - Conferências: o anexo compilado do Planalto (`D3048anexoii-iii-iv.htm`) e o Decreto 6.957/2009 original (Planalto). As três matrizes são idênticas.
  - A única anotação de redação dentro da Lista C é a inclusão de 2009.
- **Importação.** `scripts/medicine/import-ntep-lista-c.ts` gera `domains/medicine/ntep/lista-c.json` verbatim, sem nada digitado à mão. O arquivo registra:
  - versão, URL e `sha256` da fonte;
  - as conferências, cada uma com seu `sha256`;
  - a data de extração, as contagens e o `normalizedSha256`.
  - Divergência entre as fontes, token inesperado, duplicata, sobreposição ou falta da nota interrompem a importação.
  - Reimportar a mesma fonte gera o mesmo arquivo.
- **Semântica.** Cada linha relaciona um intervalo CID-10 às classes CNAE da própria linha, nunca em produto cartesiano. A Nota 1 inclui "todas as subclasses cujos quatro dígitos iniciais sejam comuns": a subclasse (`4120-4/00`) e a classe com DV (`41.20-4`) valem pelos 4 dígitos iniciais.
- **Consulta (`lookupNtep`).** O snapshot é revalidado ao carregar (formato, contagens e hash).
  - Distingue `match`, `no_match`, código malformado (`422`), `unavailable`, `unvalidated` e `version_not_available`.
  - Nenhum problema de catálogo vira "sem correspondência".
  - O CID-10 é conferido só no formato; a classe, só nos 4 dígitos, sem DV.
- **Limites clínicos.** A resposta traz `notice`: a correspondência é epidemiológica e informativa. Não estabelece nexo individual, doença ocupacional, incapacidade, aptidão, necessidade de CAT nem resultado pericial. Nada é gravado; PCMSO, ASO e prontuário não são alterados.
- **Empresa.** `GET /api/v1/companies/{id}/ntep` usa o CNAE cadastrado (tenant da sessão, Medicina habilitada). Sem CNAE → `missing_cnae`; sem classe identificável → `invalid_cnae`.
- **Atualização futura.**
  1. Baixar as páginas oficiais e rodar o importador com nova `versão`.
  2. Revisar o diff de intervalos e classes.
  3. Uma mudança normativa vira novo snapshot versionado no Git, nunca edição manual.
  - O histórico das versões fica no Git (`lista-c.json`).

| Action                 | Entrada                     | Retorno                                              |
| ---------------------- | --------------------------- | ---------------------------------------------------- |
| `lookupNtepAction`     | `{ cid?, cnae?, version? }` | `NtepLookup` (`kind`, `matches`, `source`, `notice`) |
| `getCompanyNtepAction` | `companyId`                 | `{ company, cnaeClass, status, result }`             |

Tela: `/medicine/ntep`, com link no painel de Medicina.

Proposta (`domains/medicine/exam-proposal.ts`): lê **todas** as fontes do inventário da Medicina (NOB-98). Só riscos `validated` de fonte `current`/`external_reference` geram sugestão. Pendentes, rejeitados e de fonte desatualizada saem em `excluded`, e riscos sem código da Tabela 24 ou sem regra saem em `withoutRule`. Nenhum desses gera exame. Regras (`domains/medicine/exam-rules.ts`), só com respaldo literal da NR-7:

| Agente (Tabela 24)                                                     | Procedimento (Tabela 27)                       | Referência                             |
| ---------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------- |
| `02.01.001` Ruído                                                      | `0281` Audiometria tonal ocupacional           | NR-7, Anexo II, itens 2 e 4            |
| `01.18.001` Sílica · `01.02.001` Asbestos · `01.07.001` Carvão mineral | `1078` Radiografia de tórax padrão OIT         | NR-7, Anexo III, item 1, a, e Quadro 1 |
| idem                                                                   | `1057` Prova de função pulmonar (espirometria) | NR-7, Anexo III, itens 1, b, e 3.1     |

`ExamProposal`: `{ requiresMedicalReview: true, rulesVersion, clinicalExam, basis[], groups[{ exposureGroup, jobRole, suggestions[{ procedureCode, procedureDescription, reference, condition, periodicity, notes, triggeredBy[] }], withoutRule[] }], excluded{pending,rejected,outdated}, warnings[] }`. A periodicidade é **citada** da norma, não calculada. Inventário vazio nunca vira "sem riscos".

| Action                   | Entrada                      | Retorno (`data`)                       |
| ------------------------ | ---------------------------- | -------------------------------------- |
| `searchProceduresAction` | `search, { page, pageSize }` | `{ rows: Procedure[], total, source }` |
| `getProcedureAction`     | `code`                       | `Procedure & { source }` (`NOT_FOUND`) |
| `getExamProposalAction`  | `companyId`                  | `ExamProposal`                         |

Fora desta fatia: revisão/aprovação do plano pelo médico coordenador (persistência nova + identidade do médico, NOB-121) e geração do PCMSO.

## Conferência dos dados do PCMSO — NOB-148

Fatia da NOB-109, **sem migration**. `checkPcmsoReadiness` (`domains/medicine/pcmso-readiness.ts`) confere o que falta para o PCMSO de uma empresa poder ser gerado, nos moldes da conferência do PGR (NOB-105). Ela não gera, não aprova e não assina.

| Situação        | Itens                                                                                                                                                                                                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `blocking`      | razão social/CNPJ, CNAE, ramo de atividade e grau de risco da empresa (MED-08); coordenador do PCMSO vigente hoje, e sem sobreposição (NR-7 7.4.1 c; NOB-109); fonte de riscos (7.5.1); nenhum risco validado em fonte vigente (7.5.1; não comprova ausência de riscos); risco validado em fonte que mudou (7.5.5); nenhum médico ativo (MED-08; 7.5.4 d) |
| `warning`       | sem funcionário ativo (cronograma vazio); coordenador sem RQE (exceção 7.5.2, mostra a justificativa); riscos pendentes; risco sem possível agravo (7.5.4 a); risco sem regra de exame (7.5.4 b)                                                                                                                                                          |
| `not_available` | plano de exames aprovado pelo coordenador (7.5.4 b; MED-15), critérios de interpretação e condutas (7.5.4 c), clínicas (MED-08), campanhas de saúde (MED-08), relatório analítico (7.5.4 e; 7.6.2). São etapas que o sistema ainda não tem; nunca são simuladas                                                                                           |

Retorno: `{ ready, items[{ code, severity, message, reference, href }], counts }`. `ready` só fica `true` sem `blocking` e sem `not_available`.

O core reúne empresa, inventário (`loadProposalSources`, da NOB-147), coordenador (NOB-144), funcionários ativos ou afastados e médicos ativos. Empresa de outro tenant → `NOT_FOUND`; sem Medicina → `FORBIDDEN`.

**Coordenador conferido (NOB-109):** é o **vigente na data da conferência** (hoje em America/Sao_Paulo, calculado no servidor, nunca vindo do cliente), pelo período `starts_on ≤ hoje ≤ ends_on` (ou `ends_on` nulo):

- designação que só começa no futuro não conta (`coordinator`, bloqueio);
- designação encerrada antes de hoje não conta;
- encerramento agendado mantém a coordenadora vigente até a data final;
- mais de uma designação vigente no mesmo dia → `coordinator_overlap` (bloqueio), sem escolher uma. O app impede períodos sobrepostos; a sobreposição só surge por escrita fora do app.

| Action                    | Entrada     | Retorno (`data`) |
| ------------------------- | ----------- | ---------------- |
| `getPcmsoReadinessAction` | `companyId` | `PcmsoReadiness` |

## Máquinas por obra e ambiente — NOB-104

| Recurso                                | Métodos                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `/companies/{id}/machines`             | GET paginado, POST criar vínculo (201)                                          |
| `/pgr/{id}/readiness`                  | GET conferência; aviso `medical_communications_open` (não bloqueia, §13)        |
| `/pgr/{id}/reviews`                    | GET/POST amostras; `/{sampleId}` GET; `/{sampleId}/decisions` POST              |
| `/pgr-basic-offers`                    | GET/POST versões; `/{id}` GET; `/{id}/publication` PUT                          |
| `/companies/{id}/machines/options`     | GET opções compatíveis (obra, GES e catálogo machine)                           |
| `/companies/{id}/machines/{machineId}` | GET detalhe e histórico paginado, PUT alterar, DELETE retirar logicamente (204) |

Somente owner/colaborador; tenant e ator vêm da sessão. PGR deve estar habilitado para a empresa. UI em `/companies/{id}/machines`, acessível por Serviços da empresa.

Entrada estrita: `{workUnitId,gesId:null|uuid,catalogId,mode:"individual"|"group",quantity,identifier?,description,operatingConditions?,safetyMeasures?,maintenanceNotes?,responsible?,reason}`. Individual exige quantidade 1 e identificação; grupo aceita quantidade inteira positiva. Campos de segurança são fatos declarados; não se presume certificação ou neutralização.

PUT recebe `{expectedVersion,data}`; DELETE recebe `{expectedVersion,reason}`. Versão divergente retorna 422 VALIDATION. Referências devem ter mesmo tenant, empresa e obra; catálogo aceita apenas machine global ou da mesma empresa. EPI, GES divergente e referências cruzadas retornam 422 FK_NOT_FOUND. GET aceita page/pageSize; lista aceita includeInactive=true. Retirada preserva catálogo, vínculo e eventos; não há exclusão física pelo runtime.

Anexos da máquina (NOB-178): arquivos do GED com `relatedEntityType=machine_installation`, listados na tela do vínculo e por `GET /documents?relatedEntityType=machine_installation&relatedEntityId={machineId}`. Tipos e regras de acesso em Documentos (GED). O DOCX do PGR ainda não lista esses arquivos.

Estado e evento são transacionais, com snapshot antes/depois, ator, motivo e data. RLS reforça tenant, módulo e contexto; eventos não permitem UPDATE/DELETE. Migration 0057 aditiva, sem atribuição automática de máquinas legadas a ambientes. O DOCX inclui somente vínculos ativos da obra e dos GES selecionados para aquele PGR.

Actions: `actions/pgr/machine-installations.ts`, core compartilhado `server/pgr/machine-installation-core.ts`. Lista de opções limitada a 100 por cadastro, com aviso explícito se houver mais. Histórico paginado.

## Conferência e geração consistente — NOB-105

GET `/api/v1/pgr/{id}/readiness` (Action `getPgrReadinessAction`) retorna `{ready,blockingCount,warningCount,issues:[{code,severity,message,context,href}],sourceSha256,notice}`. Staff apenas, PGR habilitado. Verifica preenchimento e consistência de identificação, vigência, GES/funções, avaliação, produto probabilidade/severidade, classificação na metodologia vigente e cobertura do plano. Ausência de riscos gera aviso, não declaração de levantamento concluído. Os critérios são operacionais do software, não lista normativa exaustiva.

Consolidado, extras (inclusive máquinas) e metodologia são lidos em uma transação repeatable-read/read-only. O token sourceSha256 identifica esses dados. A conferência não grava parecer nem assinatura.

Downloads DOCX/PDF existentes permanecem disponíveis como prévias, com aviso explícito no documento. POST `/api/v1/pgr/{id}/docx` aceita adicionalmente `{purpose:"issue",expectedSourceSha256:"token-da-conferencia",format:"docx"|"pdf",overrides?}`. Releitura transacional e comparação do token impedem gerar usando uma conferência antiga; pendências bloqueantes ou tags sem mapeamento retornam 422 VALIDATION. A geração conferida também não equivale a aprovação técnica ou assinatura.

Headers preservados de template/origem/arquivo e instante. Novo X-Pgr-Snapshot-Sha256 corresponde ao token da conferência; X-Pgr-Source-Sha256 anterior inclui também overrides e hash do logo. X-Pgr-Purpose identifica preview/issue. Nenhum dado sensível é incluído nos headers. A rota binária é exceção documentada ao envelope REST; a conferência tem Action+REST. UI no editor do PGR, aba de documentos.

## Oferta de PGR básico — NOB-106

| Recurso                              | Métodos                                                                      |
| ------------------------------------ | ---------------------------------------------------------------------------- |
| `/pgr-basic-offers`                  | GET versões/histórico paginados; POST nova versão imutável em rascunho (201) |
| `/pgr-basic-offers/{id}`             | GET versão                                                                   |
| `/pgr-basic-offers/{id}/publication` | PUT publicar ou retirar versão                                               |

Owner apenas. UI `/pgr-basic-offer`; Actions `actions/pgr/basic-offers.ts` compartilham core com REST. Não é checkout/contratação: nenhuma operação altera Stripe, Pro, serviços da empresa ou contratos vigentes. Não há oferta inicial/preço predefinido nem isenção por porte.

POST recebe `{name,eligibility,technicalScope,servicesIncluded,limitations,priceCents:null|inteiro,currency:"BRL",billingPeriod:null|"one_time"|"monthly"|"annual",maxEmployees:null|inteiroPositivo,maxWorkUnits:null|inteiroPositivo,maxRevisions:null|inteiroNaoNegativo,reason}`. Campos de texto podem ficar vazios em rascunho. Cada gravação cria nova versão; versões/eventos não aceitam UPDATE/DELETE pelo runtime. Limites são condições comerciais declaradas, sem suprimir o levantamento ou dados do documento.

Publicação PUT: `{active:true,expectedActiveVersionId:uuid|null,commercialApprovalReference,technicalApprovalReference,reason}`. Exige público, escopo, serviços, limitações, preço e periodicidade definidos e referências de aprovação específicas da versão. A evidência é registrada pelo owner; não representa validação automática de autenticidade ou parecer emitido pelo software. Retirada: `{active:false,expectedActiveVersionId:uuid,reason}`. Mudança concorrente retorna 422 VALIDATION. Nova versão em rascunho não substitui publicação vigente.

Numeração e publicação serializadas por tenant; estado/evento transacionais. RLS reforça tenant, vínculo de versões e owner na escrita. Migration 0058 aditiva e sem backfill comercial. Sem exclusão física e sem alterações retroativas. Contratação/cobrança segue na NOB-114 e demais issues comerciais.

## Amostras e pareceres recebidos do PGR — NOB-107

| Recurso                                  | Métodos                                                      |
| ---------------------------------------- | ------------------------------------------------------------ |
| `/pgr/{id}/reviews`                      | GET amostras paginadas; POST gerar e preservar amostra (201) |
| `/pgr/{id}/reviews/{sampleId}`           | GET detalhe e histórico paginado                             |
| `/pgr/{id}/reviews/{sampleId}/decisions` | POST registrar parecer recebido (201), somente owner         |

Actions `actions/pgr/document-reviews.ts`, mesmo core da API. UI `/pgr/{id}/reviews`, acessível na aba Documentos. Staff opera amostras; apenas owner registra recebimento de parecer externo. Esse papel administrativo não concede competência técnica: avaliador declarado, identidade profissional, data e evidência do parecer ficam separados do usuário que registrou o recebimento. Não há aprovação, assinatura ou envio automático ao profissional.

POST amostra `{reason,supersedesSampleId:null|uuid}` gera DOCX real de prévia usando um snapshot transacional, grava os bytes no Storage privado e cria documento GED/amostra/snapshot em transação. Erro no banco compensa o upload. Amostra guarda hashes de dados, template e arquivo; registro não aceita conteúdo ou hashes fornecidos pelo cliente. O arquivo exato fica protegido contra exclusão; versões antigas e pareceres não são reescritos. Revalidação gera nova amostra ligada à anterior, sem substituir o original.

POST parecer `{expectedLatestDecisionId:null|uuid,status:"accepted"|"changes_requested",reviewer:{fullName,profession,registration},reviewedAt:ISO8601,evidenceReference,reason,findings:[{key,location,description,severity:"blocking"|"observation",resolution:"open"|"resolved",correctionReference:null|string}]}`. Registro profissional segue a mesma identificação declarada das autorizações de riscos, com justificativa se não aplicável. Data futura é rejeitada; ator/data de registro vêm do servidor. Evidência é referência a documento/parecer recebido, sem validação externa de autenticidade.

Parecer favorável registrado não aceita achado impeditivo aberto. Correção exige referência. Revalidação mantém códigos dos achados anteriores e não pode omitir impeditivos nem escondê-los reduzindo severidade. Cada parecer é append-only; token esperado e lock por amostra protegem concorrência. Mudanças atuais do PGR não invalidam ou reescrevem o parecer histórico: a UI sinaliza dados diferentes e oferece nova amostra. Decisões referem-se sempre ao arquivo preservado, inclusive quando o cadastro já mudou.

Migration 0059 aditiva. RLS tenant/módulo e referências, FK composta para amostra anterior do mesmo PGR, restrição owner na inserção de parecer. Runtime não atualiza/exclui amostras/decisões. Histórico e snapshots protegidos no banco; nenhuma evidência de cliente real foi criada por esta execução.

## Revisão por documento e emissão final do PGR — NOB-179

| Recurso                                            | Métodos                                                          |
| -------------------------------------------------- | ---------------------------------------------------------------- |
| `/pgr/{id}/approval`                               | GET estado, versão atual, histórico e emissões; POST ativa (201) |
| `/pgr/{id}/approval/reviewer`                      | POST designa ou troca o revisor (201), somente administrador     |
| `/pgr/{id}/approval/reviewer/revocation`           | POST revoga o revisor (201), somente administrador               |
| `/pgr/{id}/approval/decisions`                     | POST parecer do revisor designado (201)                          |
| `/pgr/{id}/approval/issues/{issueId}/cancellation` | POST cancela uma emissão final (201), somente administrador      |
| `/pgr/{id}/docx` com `purpose:"issue"`             | POST emissão final; com a revisão ativa arquiva no GED           |

Actions `actions/pgr/document-approval.ts`, mesmo núcleo da API (`server/pgr/document-approval-core.ts`). UI em `/pgr/{id}/reviews`. Regras, máquina de estados e pendências em `docs/planning/nob-179-revisao-por-documento.md`.

A revisão é opcional por PGR e começa desligada. `POST /approval {reason}` ativa, só pelo administrador, uma vez e sem volta. Sem ativação, emissão e assinatura seguem como antes.

`GET /approval` devolve `{status, version:{snapshotSha256,templateSha256}, authorUserId, assignmentId, reviewer, decision, history, issues, permissions}`. `status`: `not_required`, `awaiting_reviewer`, `awaiting_review`, `rejected`, `approved` ou `stale` (dados ou modelo mudaram depois do parecer). O estado é derivado dos eventos e dos hashes atuais; nenhum evento é alterado ou apagado.

`POST /approval/reviewer {reviewerUserId, authorUserId?, reviewer:{fullName,profession,registration}, reason}`. O revisor é membro do escritório (administrador ou colaborador) com acesso ao PGR pelos escopos da NOB-175 e diferente do elaborador. O elaborador é quem criou o PGR; `authorUserId` só é aceito quando o PGR não tem criador registrado. Nova designação ou revogação descarta o parecer anterior.

`POST /approval/decisions {assignmentId, snapshotSha256, verdict:"approved"|"rejected", reason?}`. Só o revisor designado registra; `reason` é obrigatório na rejeição. `snapshotSha256` é a versão que o revisor abriu: se os dados mudaram, responde 422. Quem não é o revisor recebe 403.

Com a revisão ativa, `POST /pgr/{id}/docx` com `purpose:"issue"` exige `status = approved` (422 nos demais), grava o arquivo no GED (`docType` "PGR — emissão final") e registra a emissão com os hashes de dados, modelo e arquivo, o parecer, o elaborador, o revisor e quem emitiu. Headers extras: `X-Pgr-Issue-Id` e `X-Pgr-Document-Id`. Uma nova emissão aponta a anterior como substituída. `POST /approval/issues/{issueId}/cancellation {reason}` registra o cancelamento; o arquivo e o histórico ficam. A prévia (sem `purpose`) continua livre.

Com a revisão ativa, `POST /pgr/{id}/signature` responde 422 sem parecer favorável vigente. O fluxo de assinatura em si não mudou.

Erros: `403` papel sem permissão ou parecer de quem não é o revisor; `404` PGR de outro escritório ou fora do escopo do membro; `422` transição inválida, revisor igual ao elaborador ou fora do escopo, versão desatualizada.

Migration `0086_pgr_document_approvals` aditiva: tabela de eventos só de inserção, RLS por escritório e por escopo do PGR, `CHECK` elaborador ≠ revisor, policy que exige ator = revisor e ator ≠ criador do PGR no parecer, e trigger que valida a sequência dos eventos.

## Escopos de acesso por empresa, obra e área — NOB-175

| Recurso                                  | Métodos                                           |
| ---------------------------------------- | ------------------------------------------------- |
| `/team/{userId}/access-scopes`           | GET escopos do membro; POST conceder escopo (201) |
| `/team/{userId}/access-scopes/{scopeId}` | DELETE revogar escopo (204)                       |

Actions `actions/platform/access-scopes.ts`, mesmo core da API (`server/platform/access-scope-core.ts`). UI `/team/{userId}/access`, acessível em "Configurar" na lista da equipe, só para o owner. Matriz de papéis e roteiro de migração: `docs/planning/nob-175-matriz-de-acesso.md`.

GET retorna a lista `[{id,userId,companyId,companyName,workUnitId,workUnitName,area,grantedBy,grantedAt}]`. O owner consulta qualquer membro; os demais só os próprios escopos (outro membro → FORBIDDEN).

POST recebe `{companyId:uuid,workUnitId?:uuid,area:"safety"|"health"}` e exige owner. Sem `workUnitId`, o escopo vale para todas as obras da empresa. Campo fora do contrato → VALIDATION; membro que não pertence ao escritório → NOT_FOUND; alvo owner → VALIDATION; empresa ou obra de outro escritório, ou obra de outra empresa → FK_NOT_FOUND; escopo repetido → DUPLICATE; colaborador tentando conceder → FORBIDDEN.

DELETE exige owner; escopo inexistente, de outro membro ou de outro escritório → NOT_FOUND.

Regras:

- **Sem nenhum escopo, o membro acessa tudo, como antes.** O primeiro escopo passa a limitar; remover o último devolve o acesso completo.
- O owner (`owner` ou `org:admin`) nunca é limitado.
- `safety` usa o serviço `pgr` e `health` usa o serviço `medicine` de `company_modules`: o escopo filtra a leitura do serviço e, por ele, as tabelas que já dependem de `companyModuleScope`.
- O filtro é aplicado no banco. `withOrg` grava o usuário da sessão em `app.current_actor` (via `officeAction`, `restHandler`, páginas com `requireTenantContext` e as rotas binárias de PDF/DOCX/relatório), e as policies restritivas `<tabela>_actor_scope` cortam empresa e obra. Registro fora do escopo responde como inexistente (NOT_FOUND / 404), inclusive por URL direta.
- A mudança vale na requisição seguinte; o menu mostra só os grupos das áreas concedidas (`getOwnAccessAreasAction`).
- **Ordens de serviço por empresa (NOB-110, migration `0123_os_isolamento_por_empresa`).** A OS ganhou `company_id` (exposto como `companyId`, só leitura). Ele é derivado no banco por gatilho, a partir da obra ou do funcionário, e nunca vem do cliente. Antes, uma OS sem obra passava pelo escopo de qualquer colaborador. Agora:
  - **Visibilidade:** OS com empresa segue o escopo de empresa e obra do ator. OS sem empresa (sem obra e sem funcionário) só é visível a quem não tem escopo. Os itens seguem a OS-mãe. Fora do escopo, lista, detalhe, `PUT`, `/status`, `DELETE` e `/signature` respondem `404`.
  - **Coerência da empresa:** obra e funcionário de empresas diferentes → `422 VALIDATION`. Num `PUT`, a OS que já tem empresa não volta a ficar sem empresa, e o funcionário é conferido no escritório (`FK_NOT_FOUND`).
  - **Exclusão da empresa:** com OS → `409 IN_USE` ("inative a empresa"), porque a FK é `ON DELETE RESTRICT` e OS assinada é registro legal. `GET /companies/{id}/dependents` ganha `serviceOrders`.
  - **Assinatura genérica (`/signatures`):** criar, consultar o estado e assinar manualmente conferem se o alvo (`pgr`, `inspection` ou `service_order`) é visível ao ator. Alvo fora do escopo → `404`.
  - **Limitação:** se o funcionário mudar de empresa depois, a OS antiga mantém a empresa de origem (a revalidação acontece só quando obra ou funcionário da OS mudam).
- **Arquivos do GED vinculados a registro de empresa (NOB-129, migration `0126_documents_escopo_do_vinculo`).** A policy restritiva `documents_linked_entity_scope` só deixa ver ou gravar o documento quando o registro vinculado é visível ao ator: `pgr` e `responsible_technician` (ART; o id é o do PGR) pelo PGR, `ges` pelo GES e `risk` pelo risco. A visibilidade vem da RLS do próprio registro: escritório, escopo de empresa e obra e, no PGR e no risco, o serviço `pgr` da empresa. `machine_installation` já tinha a sua policy. Fora do escopo ou com o serviço desligado, lista, detalhe e `/download` respondem `404`. Upload com vínculo fora do escopo → `403 FORBIDDEN`, e o objeto já enviado ao Storage é removido. Documento sem vínculo continua visível a todo o escritório. Tipo de vínculo sem regra própria fica invisível até ganhar a sua (`else false`). No worker de lote, o descarte de um documento cujo serviço foi desligado não vê a linha: ela fica em `generating` até o serviço voltar, e o worker registra `discard_skipped`.

Migration `0084_member_access_scopes`, aditiva e sem backfill. RLS: isolamento por tenant, leitura das próprias linhas ou pelo owner, INSERT e DELETE só pelo owner (com `granted_by` igual ao ator); o runtime não tem UPDATE. FKs compostas garantem membro, empresa e obra do mesmo escritório, com CASCADE.

No bypass de desenvolvimento, envie `x-dev-user` com um usuário que seja owner em `org_memberships`: a regra de owner é conferida no banco, não só pelo header `x-dev-role`.

## Textos padrão do PGR — NOB-177

| Recurso                | Métodos                                                      |
| ---------------------- | ------------------------------------------------------------ |
| `/pgr/{id}/docx-texts` | GET versões salvas e textos vigentes; POST nova versão (201) |

Actions `actions/pgr/pgr-docx-texts.ts`, mesmo núcleo da API (`server/pgr/pgr-docx-texts-core.ts`). UI em `/pgr/{id}/texts`. Roteiro e pendências em `docs/planning/nob-177-layout-e-amostras.md`.

`GET` devolve `{rows:[{id,version,overrides,textsSha256,reason,createdBy,createdAt}],total,currentOverrides,currentTextsSha256}`, da versão mais nova para a mais antiga. PGR sem versão salva devolve `currentOverrides: {}` e o hash dos textos padrão.

`POST {reason, overrides:{titles?,texts?,labels?,campaigns?}}` grava uma versão nova. `overrides` segue o mesmo contrato do `POST /pgr/{id}/docx`; valor igual ao padrão é descartado, então mandar `overrides: {}` volta ao padrão. `reason` é obrigatório (até 1000 caracteres). Resposta 201 `{id,version,textsSha256}`.

Toda geração (`GET`/`POST /pgr/{id}/docx`) usa a versão salva mais recente e devolve o header `X-Pgr-Texts-Sha256`, o hash dos textos efetivos. Esse hash entra no hash dos dados do PGR: salvar um texto muda a versão do documento, e parecer ou amostra anteriores ficam desatualizados. `POST /pgr/{id}/docx` com `purpose:"issue"` e `overrides` não vazio responde 422: a emissão final usa só os textos salvos.

Erros: `403` papel `client`; `404` PGR de outro escritório ou fora do escopo do membro; `409` PGR publicado ou assinado (`ALREADY_SIGNED`); `422` chave desconhecida ou motivo vazio.

Migration `0087_pgr_docx_text_versions` aditiva: tabela só de inserção (`app_runtime` sem `UPDATE`/`DELETE`), RLS por escritório e por escopo do PGR, policy que exige autor = ator da sessão.

## Guarda, exportação e descarte — NOB-182

| Recurso                        | Métodos                                                        |
| ------------------------------ | -------------------------------------------------------------- |
| `/retention-policy`            | GET estado, versão vigente e histórico; POST nova versão (201) |
| `/retention-policy/simulation` | GET datas de guarda, avisos e trava de descarte (só cálculo)   |
| `/pgr/{id}/retention-exports`  | GET histórico das exportações; POST gera o pacote `.zip` (200) |

Actions `actions/retention/retention.ts`, mesmo núcleo da API (`server/retention/retention-core.ts` e `retention-export-core.ts`). O pacote binário sai só por REST, como `/pgr/{id}/docx`. UI em `/retention` e `/pgr/{id}/retention-export`. Política proposta, formato do pacote, verificação de integridade e pendências em `docs/planning/nob-182-guarda-exportacao-descarte.md`.

**Nenhuma rota desta seção exclui dado.** A política ainda não foi aprovada; prazos e avisos são dado da versão registrada e só alimentam a simulação.

`GET /retention-policy` devolve `{state, current, rows, total, proposal, canRecord}`. `state` é `{status:"not_approved", reason:"no_policy"|"latest_version_proposed"}` ou `{status:"approved", version, termsSha256, healthRecordsBelowFloor?}` (`true` só em versão aprovada antes da 0109 com registros de saúde abaixo do piso; a versão não é reescrita). Vale a versão mais recente: uma proposta registrada depois de uma aprovação volta o estado para não aprovada.

`POST /retention-policy` recebe `{status:"proposed"|"approved", terms, approval?}`. `terms` = `{categories:[{category, retentionMonths, startingPoint}], noticeDaysBefore:[90,60,30], postClosureAccess, discardAuthorization}`, com as cinco categorias (`pgr_documents`, `pgr_review_records`, `signature_evidence`, `sst_records`, `health_records`) uma vez cada e marco inicial entre `contract_end`, `company_closure`, `document_issue` e `employee_termination`. `approval` = `{approverName, approverRole, approvedOn, reference}`, obrigatório quando `status` é `approved`; data futura responde 422. **Piso dos registros de saúde (NOB-110 F2a, migration `0109_retencao_piso_saude`, NR-7 7.6.1.1):** `health_records` exige `retentionMonths >= 240` e `startingPoint: employee_termination`; abaixo disso → `422` (o gatilho `retention_health_records_floor` também recusa, `23514`, qualquer papel). Exceções dos Anexos não entram na política: são calculadas por trabalhador em `GET /employees/{id}/health-record-guard` (cancerígenos, Anexo V 4.1: 40 anos; radiação ionizante, 5.4: até os 75 anos e no mínimo 30 após o desligamento; vale a data mais tardia entre as bases, incluindo 20 anos do último registro, Lei 13.787/2018 art. 6º). Padrões conservadores pendentes (D2.1, D2.3): exposição não informada conta como exposta; sem data de nascimento o prazo fica indeterminado. Resposta 201 `{id, version, status, termsSha256}`.

`GET /retention-policy/simulation` devolve `{state, provisional, termsSource:"registered"|"proposal", today, rows:[{category, startingPoint, retentionMonths, startedOn, eligibleOn, notices:[{daysBefore,on}], discard:{allowed, reason?}}]}`. `discard.reason`: `policy_not_approved`, `starting_point_unknown`, `retention_period_running` ou `below_normative_floor` (registros de saúde de versão legada abaixo do piso). A linha `health_records` usa no mínimo 240 meses a partir de `employee_termination`, mesmo em versão legada.

`POST /pgr/{id}/retention-exports` não tem corpo. Resposta 200 `application/zip` com `manifest.json`, `records/*.json` (PGR, revisões, documentos, amostras, pareceres, eventos de revisão e emissão, versões de texto, pedidos e capturas de assinatura) e `files/{grupo}/v{versão}-{documento}.{ext}`. Headers: `X-Retention-Export-Id`, `X-Retention-Export-Status` (`complete` ou `incomplete`) e `X-Retention-Export-Sha256` (hash do conjunto, igual em toda repetição do mesmo estado). Arquivo ausente no Storage ou com hash diferente do registrado na emissão aparece no manifesto (`missing`, `hash_mismatch`) e marca o pacote como `incomplete`. Dado de saúde não entra no pacote.

`GET /pgr/{id}/retention-exports` devolve `{rows:[{id,status,contentSha256,itemCount,missingCount,hashMismatchCount,failureReason,exportedBy,createdAt}],total}`, da mais nova para a mais antiga, incluindo tentativas `failed`.

Erros: `403` papel `client`, ou não-owner em `POST /retention-policy`; `404` PGR de outro escritório ou fora do escopo do membro (NOB-175); `422` entrada inválida; `503` `EXPORT_UNAVAILABLE` quando o Storage não responde (nenhum pacote, tentativa registrada).

No bypass de desenvolvimento, envie `x-dev-user` com um usuário que seja owner em `org_memberships`: o registro da política e o autor da exportação são conferidos no banco.

Migration `0090_retention_policy_and_exports` aditiva: `retention_policy_versions` e `retention_exports`, as duas só de inserção (`app_runtime` sem `UPDATE`/`DELETE`), RLS por escritório; versão da política só por owner com autor = ator da sessão; exportação restrita ao PGR visível para o ator.

## Comercial — clientes, catálogo versionado e contratação — NOB-114

| Recurso                      | Métodos                                                                  |
| ---------------------------- | ------------------------------------------------------------------------ |
| `/commercial-offers`         | GET catálogo à venda (versão vigente por código)                         |
| `/commercial-plans-overview` | GET leitura agregada da tela de planos (NOB-134)                         |
| `/commercial-customers`      | GET lista paginada; POST cadastra consultoria ou cliente direto (201)    |
| `/commercial-customers/{id}` | GET; PUT e-mail de cobrança, situação e identidade da consultoria        |
| `/commercial-contracts`      | GET lista paginada; POST registra a contratação com cópia imutável (201) |
| `/commercial-contracts/{id}` | GET contratação com itens e empresas que usam                            |

Actions `actions/commercial/commercial.ts`, mesmo núcleo da API (`server/commercial/commercial-core.ts`). Sem tela nesta etapa: as telas são das NOB-134 a 137. Modelo de dados e decisões em `docs/planning/nob-115-plano-comercial.md` e `docs/planning/nob-131-oferta-e-provedor.md`.

**Nenhuma rota desta seção cobra, chama o Stripe ou altera licença.** `orgs.plan`, os campos `stripe_*` e `company_modules` não são lidos nem gravados aqui. A contratação é só o registro comercial; cobrança e liberação de serviço são das NOB-132 e NOB-133.

**Desligado por padrão.** Sem `COMMERCIAL_CATALOG_ENABLED=true` toda rota e toda action respondem `403`. Com a flag ligada, oferta fictícia (`fictitious: true`, código com prefixo `ficticio-`) só aparece e só é contratável com `APP_ENV` definido e diferente de `production`. Em produção vale só oferta com referência de aprovação comercial.

**Catálogo da plataforma, global e só de leitura no runtime.** `commercial_offer_versions` e `commercial_offer_items` não têm `org_id` (terceira exceção ao isolamento por escritório, depois de `caepi_certificates` e `platform_leads`): o preço é o mesmo para todos e o pagador não pode gravar o próprio preço. O `app_runtime` tem só `SELECT`, e só de versão publicada. Escrita só pela conexão owner, com `COMMERCIAL_CATALOG_OPERATOR=<quem executa> npx tsx scripts/commercial-catalog.ts <comando>`: `seed-fictitious`, `list`, `create <arquivo.json>`, `publish <id>`, `deactivate <id> <motivo>`. Não há painel de administração da plataforma (NOB-137).

`GET /commercial-offers` devolve `[{id, code, version, name, description, scope:"organization"|"company", currency:"BRL", billingPeriod:"monthly"|"annual"|"one_time", quotas:[{metric,limit}], validFrom, validUntil, fictitious, approvalReference, publishedAt, items:[{service:"pgr"|"medicine"|"pro"|"one_off", label, unit:"organization"|"company"|"employee"|"document", unitAmountCents}]}]`. Entra a versão publicada mais nova de cada código que não foi desativada e está dentro da vigência hoje (fuso de São Paulo, datas inclusivas). Versão agendada não substitui a vigente antes do início. Desativar a mais nova devolve a anterior, se ela continuar à venda.

Versão publicada é imutável: um gatilho recusa alterar conteúdo, itens e exclusão, inclusive pela conexão owner. Preço novo é sempre versão nova.

`POST /commercial-customers` recebe `{kind:"office", legalName, taxId, billingEmail}` (a consultoria paga; uma por escritório) ou `{kind:"company", companyId, billingEmail}` (cliente direto: a empresa cadastrada paga; razão social e CNPJ vêm do cadastro da empresa). `PUT /commercial-customers/{id}` recebe `{billingEmail, status:"active"|"inactive", legalName?, taxId?}`; `legalName` e `taxId` só para a consultoria. Tipo e empresa do cliente não mudam (o banco não concede `UPDATE` nessas colunas) e não há exclusão.

`POST /commercial-contracts` recebe `{customerId, offerVersionId, companyIds:[...], termStart, termEnd|null}`. Preço nunca vem do cliente: o servidor copia da versão vigente pagador (tipo, razão social, documento), código e número da versão, nome, escopo, moeda, periodicidade, cotas, marca de fictício e cada item com valor unitário. Quem paga é `customerId`; quem usa são `companyIds`: cliente direto contrata só para a própria empresa; a consultoria informa uma ou mais empresas do escritório; oferta de escopo `organization` é contratada pela consultoria sem empresas. Contratos, itens e empresas são só de inclusão (`app_runtime` sem `UPDATE`/`DELETE`), então preço novo publicado não alcança contrato anterior.

Erros: `403` flag desligada, papel `client`, ou não-owner em clientes e contratos; `404` cliente ou contrato de outro escritório; `409` segunda consultoria ou empresa já cadastrada como cliente; `422` entrada inválida, versão fora de venda, cliente inativo, empresa pagadora sem CNPJ, combinação pagador × empresas inválida, e `FK_NOT_FOUND` para cliente ou empresa inexistente no escritório.

No bypass de desenvolvimento, envie `x-dev-user` com um usuário que seja owner em `org_memberships`: as policies conferem o ator no banco.

Migration `0091_commercial_catalog_and_contracts` aditiva, seis tabelas novas e nenhuma alteração em tabela existente. Catálogo: RLS de leitura só de versão publicada, `SELECT` para o `app_runtime`, gatilhos de imutabilidade. Clientes, contratos, itens e empresas do contrato: RLS por escritório com `USING` e `WITH CHECK`, mais policy restritiva de administrador (`owner`/`org:admin`) e autor = ator da sessão na inclusão. As duas tabelas com `company_id` (`commercial_customers` e `commercial_contract_companies`) também levam a policy restritiva de escopo de acesso por empresa (NOB-175).

## Comercial — interesse comercial por empresa e caixa interna — NOB-119

| Recurso                           | Métodos                                                                                              |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/commercial-interests`           | GET lista paginada (`?companyId`, `?status=open\|seen`, `page`/`pageSize`), só owner · POST registra |
| `/commercial-interests/{id}/seen` | POST marca como visto (idempotente), só owner                                                        |

`POST /commercial-interests` recebe `{companyId, service:"pgr"|"medicine"|"pro"|"one_off", message?}`; `message` é opcional, aparada, tem no máximo 500 caracteres e vazia vira ausente. O payload não aceita nenhum outro campo: canal externo (`channel`, `whatsapp`, `email`, `sms`) dá `422`. Resposta `{interest, created}`: `201` quando cria e `200` quando já existe um interesse aberto da mesma empresa para o mesmo serviço, que é devolvido sem alterar a mensagem original. Depois de visto, um novo registro cria outro interesse aberto.

`GET /commercial-interests` devolve `{rows:[{id, companyId, service, message, createdBy, createdAt, seenAt, seenBy}], total}`, do mais novo para o mais antigo. `status=open` traz os não vistos e `status=seen` os vistos. `POST /commercial-interests/{id}/seen` devolve o interesse; a segunda chamada não altera `seenAt` nem `seenBy`.

Papéis: `owner` e `collaborator` registram; só `owner` lista e marca como visto; `client` recebe `403` em tudo. Mesma flag `COMMERCIAL_CATALOG_ENABLED` do catálogo: desligada, toda rota e toda action respondem `403`.

Caixa interna apenas: nada é enviado por WhatsApp, e-mail ou SMS, e o campo de mensagem não deve carregar dado clínico. A mensagem não vai para log nem para a trilha de auditoria. Erros: `404` interesse de outro escritório; `422` entrada inválida ou `FK_NOT_FOUND` para empresa de outro escritório ou fora do escopo do membro (NOB-175).

Tabela `commercial_interests` (RLS por escritório com `USING` e `WITH CHECK`, escopo restritivo por empresa, autor = ator da sessão no insert, `UNIQUE` parcial `(org_id, company_id, service) WHERE seen_at IS NULL`).

## Comercial — período de teste por empresa e restrição de emissão — NOB-118

| Recurso                          | Métodos                                                                                                   |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `/commercial-trials`             | GET lista paginada (`page`/`pageSize`; `owner` e `collaborator`) · POST abre o teste da empresa (`owner`) |
| `/commercial-trials/{companyId}` | GET janela de teste da empresa (`owner` e `collaborator`); `404` quando a empresa não tem teste           |

`POST /commercial-trials` recebe só `{companyId}`; início, fim e duração vêm do servidor (política provisória de 15 dias, sem cartão, pendente de decisão em `docs/planning/nob-131-oferta-e-provedor.md`). Resposta `{trial, created}`: `201` quando abre e `200` quando a empresa já tem janela, devolvida sem reiniciar. `trial` traz `{id, companyId, startedAt, endsAt, days, startedBy, convertedAt, status}` com `status` derivado na leitura: `active`, `expired` ou `converted`. Empresa de outro escritório dá `404`.

Regra de emissão (só com `COMMERCIAL_CATALOG_ENABLED` ligada; desligada, nada muda): empresa sem registro de teste emite como hoje; com direito pago ativo de PGR da própria empresa (`commercial_entitlements.service='pgr'`, `status='active'`) emite; teste ativo ou expirado sem esse direito bloqueia a emissão final (`purpose=issue`) e, por consequência, o arquivamento no GED, com `402 EMISSION_BLOCKED`. Direito só de Medicina ou de Pro do escritório não libera o PGR. A prévia (download sem `purpose`) e o lote de PDF seguem livres.

Papéis: `client` recebe `403`. Tabela `commercial_trials` (RLS por escritório com `USING` e `WITH CHECK`, escopo restritivo por empresa, autor = ator da sessão no insert, `UNIQUE(org_id, company_id)`, `CHECK ends_at > started_at`).

## Comercial — checkout, assinatura, licenças e faturas — NOB-132, NOB-133, NOB-116

| Rota                                        | Operações                                                    |
| ------------------------------------------- | ------------------------------------------------------------ |
| `/commercial-contracts/{id}/checkout`       | POST abre o checkout hospedado da contratação (201)          |
| `/commercial-contracts/{id}/billing`        | GET checkout, assinatura espelhada e direitos de uso         |
| `/commercial-subscription-sheet`            | GET ficha da assinatura: pagamento, acesso e ações (NOB-135) |
| `/commercial-contracts/{id}/portal-session` | POST URL temporária do portal do provedor (NOB-136)          |
| `/commercial-invoices`                      | GET faturas espelhadas, paginadas, com valor por serviço     |
| `/commercial-invoices/{id}`                 | GET fatura com itens por serviço                             |

Telas (NOB-135, NOB-136): `/plans/subscription` e `/plans/invoices`, só owner, com as actions `getCommercialSubscriptionSheetAction` e `createCommercialPortalSessionAction` (`server/commercial/subscription-sheet-core.ts`, `portal-session-core.ts`). Mudança de plano, cancelamento e reativação acontecem no portal do provedor; o efeito chega pelos eventos. Fatura de cobrança não é nota fiscal.

Actions `startCommercialCheckoutAction`, `getCommercialBillingAction`, `listCommercialInvoicesAction` e `getCommercialInvoiceAction` em `actions/commercial/commercial.ts`, mesmo núcleo da API (`server/commercial/checkout-core.ts`, `billing-events-core.ts`, `invoices-core.ts`). Sem tela nesta etapa. Estados, tabela evento → efeito, regra do legado e o que falta para o modo de teste do provedor em `docs/planning/nob-132-133-116-checkout-eventos-licencas.md`.

**Nenhuma cobrança real.** O checkout só chama o provedor com chave de teste (`sk_test_`/`rk_test_`); sem chave ou com chave de produção responde `503 BILLING_UNAVAILABLE`. Evento do provedor com `livemode: true` não entra no fluxo comercial. A tabela item → preço do provedor nasce vazia e é preenchida só pela conexão owner: `COMMERCIAL_CATALOG_OPERATOR=<quem executa> npx tsx scripts/commercial-catalog.ts map-price <id-da-versao> <posicao-do-item> <id-do-preco-no-provedor>`.

**Desligado por padrão.** Sem `COMMERCIAL_CATALOG_ENABLED=true` as quatro rotas respondem `403` e o webhook `/api/webhooks/stripe` se comporta como antes. O checkout do Pro (`createProCheckoutSession`) e o espelho de `orgs.plan` do fluxo antigo não mudaram.

`POST /commercial-contracts/{id}/checkout` recebe só `{idempotencyKey}` (16 a 100 caracteres: letras, números, hífen ou sublinhado; qualquer outro campo → `422`) e devolve `{id, contractId, status:"open"|"completed"|"expired", url, expiresAt, completedAt}`. Preço e quantidade nunca vêm do cliente: o servidor usa os itens copiados no contrato, o preço do provedor cadastrado para cada item e a quantidade pela unidade (`organization` = 1; `company` = empresas do contrato). Repetir a mesma chave devolve a mesma sessão sem chamar o provedor. Erros: `409` contratação com checkout aberto ou assinatura já registrada; `422` chave usada em outra contratação, item sem preço no provedor, unidade `employee`/`document` (regra comercial pendente), contratação avulsa sem pedido avulso ou com item que não seja `one_off`, catálogo fictício em produção, vigência encerrada ou contrato sem empresa; `404` contratação de outro escritório.

`GET /commercial-contracts/{id}/billing` devolve `{contractId, checkout:{id,status,expiresAt,completedAt}|null, subscription:{status,currentPeriodStart,currentPeriodEnd,cancelAtPeriodEnd,canceledAt,updatedAt}|null, entitlements:[{companyId|null, service:"pgr"|"medicine"|"pro", status:"active"|"inactive", reason, applied, updatedAt}], delinquencyPolicy:{graceDays}}`. `subscription.status` é o estado informado pelo provedor (`incomplete`, `trialing`, `active`, `past_due`, `unpaid`, `paused`, `canceled`, `incomplete_expired`). `applied: true` diz que a licença foi ligada por esta contratação; `applied: false` com direito ativo diz que a licença já estava ligada antes (legado ou cortesia) e não será revogada por ela.

`GET /commercial-invoices` (`?contractId`, `page`, `pageSize`) devolve `{rows:[{id, contractId, status:"open"|"paid"|"void"|"uncollectible", currency, totalCents, dueAt, paidAt, periodStart, periodEnd, createdAt, totalsByService:{pgr, medicine, pro, one_off, unclassified}}], total}`, da mais nova para a mais antiga. `GET /commercial-invoices/{id}` devolve o mesmo cabeçalho mais `items:[{position, service, label, quantity, amountCents}]`. O serviço de cada item vem do preço do provedor da linha; linha de preço desconhecido e diferença entre as linhas e o total (imposto, crédito) ficam em `unclassified`, então a soma de `totalsByService` é sempre `totalCents`. Nenhum identificador do provedor sai nas respostas.

Erros comuns: `403` flag desligada ou não-owner; `404` contratação ou fatura de outro escritório; `422` id inválido.

**Webhook.** Mesmo endpoint e mesma verificação de assinatura. Com a flag ligada, evento em modo de teste com vínculo registrado (id do checkout no `metadata` ou assinatura já espelhada) é tratado pelo fluxo comercial: caixa de eventos com `UNIQUE(provider, provider_event_id)`, espelho da assinatura, direito de uso e reconciliação da licença. O escritório vem do vínculo gravado no banco, nunca do evento. Qualquer outro evento segue o fluxo antigo.

## Comercial — painel administrativo de assinaturas — NOB-137

| Rota                                                  | Operações                                                                                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `/admin/billing/subscriptions`                        | GET lista paginada entre escritórios (`?orgId`, `?companyId`, `?service`, `?status`, `?from`, `?to`, `?search`, `page`/`pageSize`) |
| `/admin/billing/subscriptions/{contractId}`           | GET ficha (`?orgId` obrigatório): preço contratado, identificadores, direitos, eventos e reconciliações                            |
| `/admin/billing/subscriptions/{contractId}/reconcile` | POST `{orgId, reason}` reconcilia e audita (200)                                                                                   |

Actions `listAdminSubscriptionsAction`, `getAdminSubscriptionAction` e `reconcileSubscriptionAction` (`masterAction`), mesmo núcleo da API (`server/commercial/admin-subscriptions-core.ts`). Telas `/admin-global/subscriptions` e `/admin-global/subscriptions/{contractId}?orgId=`.

**Perfil (provisório, pendente de aprovação).** Só o superadmin da plataforma (`users.is_master`). `owner`, `collaborator` e `client` de qualquer escritório recebem `403`. O gate confere `is_master` no banco do usuário da sessão real (Clerk); o dev bypass de REST não vira superadmin (sem sessão `401`, não superadmin `403`). Flag `COMMERCIAL_CATALOG_ENABLED` desligada: rotas `403` e páginas `404`.

Filtros (validados no servidor, valor inválido → `422`): `service` ∈ `pgr|medicine|pro`; `status` ∈ estados da assinatura; `from`/`to` (`AAAA-MM-DD`) sobre o período atual; `search` casa parte do identificador da assinatura ou do cliente no provedor. Cada linha traz `{orgId, contractId, offerName, offerCode, billingPeriod, items:[{position, service, label, unit, unitAmountCents}], providerSubscriptionId, status, currentPeriodStart, currentPeriodEnd, cancelAtPeriodEnd, lastEvent:{type,outcome,occurredAt}|null, divergence:"none"|"entitlement_mismatch"|"no_entitlements"|"never_synced"}`. Nomes de empresa e do pagador não saem.

`POST .../reconcile` exige `reason` com ao menos 10 caracteres depois do trim (`422`). Devolve `{id, result:"no_change"|"corrected"|"source_unavailable", source:"provider"|"mirror", detail}` e grava uma linha em `commercial_reconciliations` (só inclusão). Contratação inexistente ou de outro `orgId` → `404`. Nunca cria cobrança, checkout nem fatura e nunca revoga licença legada. Regra e tabela resultado → efeito em `docs/planning/nob-132-133-116-checkout-eventos-licencas.md`, seção "Painel administrativo e reconciliação (NOB-137)".

## Comercial — pedido avulso — NOB-117

| Rota                                            | Operações                                                                                            |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/commercial-one-off-orders`                    | GET lista paginada (`?companyId`, `?status`, `page`/`pageSize`) · POST cria o pedido (201)           |
| `/commercial-one-off-orders/{id}`               | GET pedido com oferta, empresa, estado e pagamento                                                   |
| `/commercial-one-off-orders/{id}/authorization` | GET `{orderId, companyId, status, purchased}`; `?companyId` confere se o pedido cobre aquela empresa |

Actions `createCommercialOneOffOrderAction`, `listCommercialOneOffOrdersAction`, `getCommercialOneOffOrderAction` e `getCommercialOneOffAuthorizationAction`, mesmo núcleo da API (`server/commercial/one-off-order-core.ts`). Sem tela nesta etapa. Regra, estados e pendências em `docs/planning/nob-132-133-116-checkout-eventos-licencas.md`, seção "Pedido avulso (NOB-117)".

`POST` recebe só `{offerId, companyId}` e usa a oferta `one_time` vigente com todos os itens `one_off` e escopo por empresa; o pagador é o cliente do escritório (cadastrado antes) e o preço é copiado no contrato como nas demais contratações. Não exige Pro nem assinatura e vale também para empresa que já assina. O checkout usa `POST /commercial-contracts/{id}/checkout` (`contractId` do pedido), em modo de pagamento único, com a mesma chave de idempotência e só com chave de teste do provedor. O pagamento confirmado muda o pedido de `pending` para `paid` uma única vez e libera somente aquele pedido: não liga `company_modules`, não altera `orgs.plan` e não cria direito de uso.

Papéis: `owner` cria, lista e lê; `collaborator` só consulta a autorização; `client` recebe `403`. Erros: `403` flag desligada ou papel sem permissão; `404` pedido de outro escritório; `422` oferta que não é avulsa, cliente do escritório ausente ou entrada inválida; `409` pedido já pago no checkout. Tabela `commercial_one_off_orders` (RLS por escritório com `USING` e `WITH CHECK`, escopo restritivo por empresa, autor = ator da sessão no insert de `owner`, `UPDATE` só em transação sem usuário — webhook —, `UNIQUE(org_id, contract_id)`).

Migration `0092_commercial_billing` aditiva: oito tabelas novas (`billing_provider_prices`, `billing_provider_customers`, `billing_checkout_sessions`, `billing_subscriptions`, `billing_events`, `commercial_entitlements`, `billing_invoices`, `billing_invoice_items`) e a função `commercial_reconcile_grant`. Nenhuma tabela ou policy existente alterada. Espelhos só aceitam escrita em transação sem usuário (webhook); owner e `org:admin` leem. `commercial_entitlements` leva a policy de escopo por empresa (NOB-175).
