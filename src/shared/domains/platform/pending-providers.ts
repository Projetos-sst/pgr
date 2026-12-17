import { EPI_CA_DUE_WINDOW_DAYS } from "@/shared/domains/pgr/epi-relation";

import { ACCESS_AREAS, type AccessArea } from "./access-scopes";
import type { CompanyModule } from "./company-modules";
import type { TrailViewer } from "./success-trail";

/**
 * Pendências (F8 · P9, §8.1) — registro de provedores. Domínio puro, sem I/O: cada provedor diz
 * QUEM vê (`canSee`, checado ANTES de qualquer consulta), em que aba (`audience`) e como
 * descrever a contagem. A consulta de cada um fica no repositório (`repositories/pending-items.ts`,
 * mapa `Record<PendingProviderKey, …>`), lida numa transação `withOrg` com um savepoint por
 * provedor: a falha de um provedor vira `status: "error"` só nele, nunca 0 e nunca a página toda.
 *
 * Só existência, estado e contagem: nenhum provedor devolve nome de pessoa nem dado clínico.
 * Os provedores da Medicina (M4) reaproveitam as funções `org*Tx` dos repositórios
 * da Medicina (mesmos critérios dos grupos legados da REST); o rótulo é só contagem.
 */

export type PendingAudience = "mine" | "org";
export type PendingSeverity = "high" | "medium";

/** Contagem lida de um provedor: total e quantos já estão vencidos/atrasados. */
export type PendingCounts = {
  count: number;
  overdue: number;
  /**
   * M4: id do único alvo (empresa ou trabalhador) quando TODAS as linhas apontam para ele — o
   * destino vai direto para a tela dele. Só vira `href`; nunca é exposto de outro jeito.
   */
  focus?: string;
};

/** M4: uma linha de pendência lida em TypeScript (só a situação e o id do alvo). */
export type PendingRow = { overdue: boolean; focus?: string };

/** Contagem das linhas; `focus` só quando TODAS apontam para o mesmo alvo. */
export function countPendingRows(rows: readonly PendingRow[]): PendingCounts {
  const first = rows[0]?.focus;
  const focus =
    first !== undefined && rows.every((row) => row.focus === first) ? first : undefined;
  return {
    count: rows.length,
    overdue: rows.filter((row) => row.overdue).length,
    ...(focus ? { focus } : {}),
  };
}

export const PENDING_PROVIDER_KEYS = [
  "pgr_reviews_assigned",
  "companies_without_service",
  "pgr_validity",
  "controls_overdue",
  "trainings_validity",
  "epi_low_stock",
  "epi_ca_validity",
  "pgr_signatures_pending",
  "service_order_signatures_pending",
  // M4 — Medicina (área `health`): os 5 grupos médicos dos grupos legados da REST.
  "medical_communications_open",
  "cat_notices_pending",
  "custody_transfers_pending",
  "immunization_pending",
  "risk_change_exams_pending",
] as const;
export type PendingProviderKey = (typeof PENDING_PROVIDER_KEYS)[number];

/** Janela de "a vencer" do PGR e dos treinamentos (a mesma da tela de vencimentos). */
export const PENDING_DUE_WINDOW_DAYS = 30;
/** Janela de "a vencer" do CA de EPI (a mesma do dashboard e da relação de EPIs do PGR). */
export const PENDING_CA_DUE_WINDOW_DAYS = EPI_CA_DUE_WINDOW_DAYS;

export type PendingProvider = {
  key: PendingProviderKey;
  audience: PendingAudience;
  /** Área de acesso do serviço: o colaborador com escopo só vê a área dele. */
  area?: AccessArea;
  /** Serviço da empresa (a RLS `*_module_access` já filtra as empresas sem ele). */
  module?: CompanyModule;
  title: string;
  description: string;
  /** Checado ANTES da consulta: quem não vê não dispara a leitura. */
  canSee: (viewer: TrailViewer) => boolean;
  label: (counts: PendingCounts) => string;
  /** Destino. Todas as telas de destino usam `requireOfficeStaffPage` (owner/colaborador). */
  href: (counts: PendingCounts) => string;
  severity: (counts: PendingCounts) => PendingSeverity;
};

export const PENDING_ERROR_REASON =
  "Não foi possível verificar agora. Isso não significa que não há pendências.";

/** Papéis da equipe do escritório (o gate de todas as telas de destino). */
export function isPendingStaff(viewer: TrailViewer): boolean {
  return viewer.role === "owner" || viewer.role === "collaborator";
}

const staff = (viewer: TrailViewer) => isPendingStaff(viewer);
const staffInArea = (area: AccessArea) => (viewer: TrailViewer) =>
  isPendingStaff(viewer) && viewer.areas.includes(area);
const ownerOnly = (viewer: TrailViewer) => viewer.role === "owner" && viewer.isOwner;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "2 vencidos e 1 a vencer" / só um dos lados / "nenhum". */
function validityLabel(
  { count, overdue }: PendingCounts,
  noun: { one: string; many: string; none: string },
): string {
  const dueSoon = count - overdue;
  if (count === 0) return noun.none;
  if (overdue > 0 && dueSoon > 0)
    return `${plural(overdue, `${noun.one} vencido`, `${noun.many} vencidos`)} e ${dueSoon} a vencer`;
  if (overdue > 0) return plural(overdue, `${noun.one} vencido`, `${noun.many} vencidos`);
  return `${plural(dueSoon, noun.one, noun.many)} a vencer`;
}

const highWhenOverdue = ({ overdue }: PendingCounts): PendingSeverity =>
  overdue > 0 ? "high" : "medium";

/** Painel da Medicina: destino quando as pendências estão em mais de uma empresa/trabalhador. */
export const MEDICINE_PENDING_FALLBACK_HREF = "/medicine";
const focusOr =
  (to: (id: string) => string) =>
  ({ focus }: PendingCounts): string =>
    focus ? to(focus) : MEDICINE_PENDING_FALLBACK_HREF;

/**
 * Registro na ordem de exibição: "Minhas" primeiro (atos que só eu posso fazer), depois os
 * prazos da organização. A chave é estável (REST, Postman, testes e o "lido" das notificações).
 */
export const PENDING_PROVIDERS: readonly PendingProvider[] = [
  {
    key: "pgr_reviews_assigned",
    audience: "mine",
    module: "pgr",
    title: "Revisão de PGR atribuída a você",
    description: "PGRs em que você é o revisor designado e o parecer ainda não foi dado.",
    canSee: staff,
    label: ({ count }) =>
      count === 0
        ? "Nenhum PGR aguardando o seu parecer"
        : `${plural(count, "PGR aguardando", "PGRs aguardando")} o seu parecer`,
    href: () => "/pgr",
    severity: () => "high",
  },
  {
    key: "companies_without_service",
    audience: "mine",
    title: "Empresa sem serviço habilitado",
    description:
      "Empresas não inativas sem nenhum serviço ativo. Só o administrador do escritório habilita.",
    canSee: ownerOnly,
    label: ({ count }) =>
      count === 0
        ? "Todas as empresas têm um serviço"
        : `${plural(count, "empresa", "empresas")} sem nenhum serviço`,
    href: () => "/companies",
    severity: () => "medium",
  },
  {
    key: "pgr_validity",
    audience: "org",
    area: "safety",
    module: "pgr",
    title: "PGR vencido ou a vencer",
    description: `PGR publicado por último em cada empresa e obra, vencido ou a vencer em até ${PENDING_DUE_WINDOW_DAYS} dias.`,
    canSee: staffInArea("safety"),
    label: (counts) =>
      validityLabel(counts, {
        one: "PGR",
        many: "PGRs",
        none: "Nenhum PGR vencido ou a vencer",
      }),
    href: () => "/pgr",
    severity: highWhenOverdue,
  },
  {
    key: "controls_overdue",
    audience: "org",
    area: "safety",
    module: "pgr",
    title: "Medidas de controle em atraso",
    description: "Medidas aplicáveis com o prazo do plano de ação vencido.",
    canSee: staffInArea("safety"),
    label: ({ count }) =>
      count === 0
        ? "Nenhuma medida em atraso"
        : `${plural(count, "medida", "medidas")} com prazo vencido`,
    href: () => "/risks",
    severity: () => "high",
  },
  {
    key: "trainings_validity",
    audience: "org",
    area: "safety",
    title: "Treinamentos vencidos ou a vencer",
    description: `Último registro de cada treinamento por funcionário, vencido ou a vencer em até ${PENDING_DUE_WINDOW_DAYS} dias.`,
    canSee: staffInArea("safety"),
    label: (counts) =>
      validityLabel(counts, {
        one: "treinamento",
        many: "treinamentos",
        none: "Nenhum treinamento vencido ou a vencer",
      }),
    href: () => "/training-expiry",
    severity: highWhenOverdue,
  },
  {
    key: "epi_low_stock",
    audience: "org",
    area: "safety",
    title: "EPI abaixo do estoque mínimo",
    description: "Itens de estoque com saldo abaixo do mínimo cadastrado.",
    canSee: staffInArea("safety"),
    label: ({ count }) =>
      count === 0
        ? "Nenhum item abaixo do mínimo"
        : `${plural(count, "item", "itens")} abaixo do mínimo`,
    href: () => "/epi-stock",
    severity: () => "medium",
  },
  {
    key: "epi_ca_validity",
    audience: "org",
    area: "safety",
    title: "CA de EPI vencido ou a vencer",
    description: `EPIs com saldo em estoque e Certificado de Aprovação vencido ou a vencer em até ${PENDING_CA_DUE_WINDOW_DAYS} dias.`,
    canSee: staffInArea("safety"),
    label: (counts) =>
      validityLabel(counts, {
        one: "CA",
        many: "CAs",
        none: "Nenhum CA vencido ou a vencer",
      }),
    href: ({ overdue }) => (overdue > 0 ? "/epi-stock?caStatus=expired" : "/epi-stock"),
    severity: highWhenOverdue,
  },
  {
    key: "pgr_signatures_pending",
    audience: "org",
    area: "safety",
    module: "pgr",
    title: "Assinatura de PGR pendente",
    description:
      "PGRs cuja última solicitação de assinatura está aberta e dentro do prazo.",
    canSee: staffInArea("safety"),
    label: ({ count }) =>
      count === 0
        ? "Nenhum PGR aguardando assinatura"
        : `${plural(count, "PGR aguardando", "PGRs aguardando")} assinatura`,
    href: () => "/pgr",
    severity: () => "medium",
  },
  {
    key: "service_order_signatures_pending",
    audience: "org",
    area: "safety",
    title: "Assinatura de OS pendente",
    description:
      "Ordens de serviço não canceladas cuja última solicitação de assinatura está aberta e dentro do prazo.",
    canSee: staffInArea("safety"),
    label: ({ count }) =>
      count === 0
        ? "Nenhuma OS aguardando assinatura"
        : `${plural(count, "OS aguardando", "OS aguardando")} assinatura`,
    href: () => "/service-orders",
    severity: () => "medium",
  },
  // M4 — Medicina. Rótulo só com contagem: sem nome de trabalhador, sem CID, sem diagnóstico
  // nem texto do médico (o assunto da comunicação também fica de fora). Os 4 últimos são da área
  // `health`; a RLS também esconde deles o colaborador com escopo sem `health` (a linha
  // `medicine` de `company_modules` só é visível com a área), então canSee e banco concordam.
  //
  // A comunicação ao PGR é das DUAS áreas, como no grupo legado: quem dá ciência e responde é a
  // equipe do PGR (Segurança: a policy `medical_pgr_communication_events_insert` exige a área
  // `safety` do escopo); a Medicina é a autora. Por isso não tem `area`: a RLS
  // (`*_module_access` Medicina OU PGR + `*_actor_scope`) recorta as empresas de cada um.
  {
    key: "medical_communications_open",
    audience: "org",
    module: "medicine",
    title: "Comunicação da Medicina ao PGR em aberto",
    description:
      "Comunicações do coordenador do PCMSO aos responsáveis pelo PGR ainda não encerradas (sem ciência, com ciência, respondidas ou enviadas ao PGR externo).",
    canSee: staff,
    label: ({ count }) =>
      count === 0
        ? "Nenhuma comunicação em aberto"
        : `${plural(count, "comunicação", "comunicações")} em aberto`,
    href: focusOr((companyId) => `/companies/${companyId}/pgr-communications`),
    severity: () => "medium",
  },
  {
    key: "cat_notices_pending",
    audience: "org",
    area: "health",
    module: "medicine",
    title: "CAT indicada pelo médico sem desfecho",
    description:
      "Indicações de CAT do médico sem desfecho registrado pela organização (CAT registrada, não emitida ou cancelada).",
    canSee: staffInArea("health"),
    label: ({ count }) =>
      count === 0
        ? "Nenhuma indicação de CAT sem desfecho"
        : `${plural(count, "indicação", "indicações")} de CAT sem desfecho`,
    href: focusOr((employeeId) => `/employees/${employeeId}`),
    severity: () => "medium",
  },
  {
    key: "custody_transfers_pending",
    audience: "org",
    area: "health",
    module: "medicine",
    title: "Transferência de prontuários pendente",
    description:
      "Termos de transferência de prontuários aguardando o aceite do sucessor, a declaração de guarda, ou com prontuários não recebidos.",
    canSee: staffInArea("health"),
    label: ({ count }) =>
      count === 0
        ? "Nenhum termo de transferência pendente"
        : `${plural(count, "termo de transferência pendente", "termos de transferência pendentes")}`,
    href: focusOr((companyId) => `/companies/${companyId}/pcmso-coordinator`),
    severity: () => "medium",
  },
  {
    key: "immunization_pending",
    audience: "org",
    area: "health",
    module: "medicine",
    title: "Imunização pendente ou atrasada",
    description:
      "GES com trabalhadores de imunização pendente pelos requisitos do coordenador do PCMSO; atrasado = reforço atrasado. Só contagens por GES.",
    canSee: staffInArea("health"),
    label: ({ count, overdue }) =>
      count === 0
        ? "Nenhum GES com imunização pendente"
        : `${plural(count, "GES", "GES")} com imunização pendente${
            overdue > 0 ? `, ${overdue} com reforço atrasado` : ""
          }`,
    href: focusOr((companyId) => `/companies/${companyId}/immunization`),
    severity: highWhenOverdue,
  },
  {
    key: "risk_change_exams_pending",
    audience: "org",
    area: "health",
    module: "medicine",
    title: "Exame de mudança de riscos pendente",
    description:
      "Mudanças de função ou de GES com exame de mudança de riscos a avaliar, exigido ou atrasado; atrasado = prazo anterior a hoje.",
    canSee: staffInArea("health"),
    label: ({ count, overdue }) =>
      count === 0
        ? "Nenhum exame de mudança de riscos pendente"
        : `${plural(count, "exame de mudança de riscos pendente", "exames de mudança de riscos pendentes")}${
            overdue > 0 ? `, ${plural(overdue, "atrasado", "atrasados")}` : ""
          }`,
    href: focusOr((employeeId) => `/employees/${employeeId}`),
    severity: highWhenOverdue,
  },
];

/**
 * O que ler para este viewer. `load`: provedores visíveis. `unverifiable`: provedores com área
 * quando a leitura das áreas do colaborador falhou — viram erro (nunca somem nem viram 0).
 */
export type PendingPlan = {
  load: readonly PendingProvider[];
  unverifiable: readonly PendingProvider[];
};

export function planPendingProviders(
  viewer: TrailViewer,
  areasKnown: boolean,
  registry: readonly PendingProvider[] = PENDING_PROVIDERS,
): PendingPlan {
  const load: PendingProvider[] = [];
  const unverifiable: PendingProvider[] = [];
  for (const provider of registry) {
    if (provider.area && !areasKnown) {
      if (provider.canSee({ ...viewer, areas: ACCESS_AREAS }))
        unverifiable.push(provider);
      continue;
    }
    if (provider.canSee(viewer)) load.push(provider);
  }
  return { load, unverifiable };
}

/** Item de `providers[]` (REST e Server Action). Erro ⇒ `count`/`overdue` nulos, nunca 0. */
export type PendingProviderView = {
  key: PendingProviderKey;
  audience: PendingAudience;
  title: string;
  description: string;
  status: "ok" | "error";
  count: number | null;
  overdue: number | null;
  label: string;
  /** Só com `count > 0`. */
  severity: PendingSeverity | null;
  /** Destino; nulo em erro. */
  href: string | null;
};

export type PendingRead = { ok: true; value: PendingCounts } | { ok: false };

export function toPendingView(
  provider: PendingProvider,
  read: PendingRead,
): PendingProviderView {
  const base = {
    key: provider.key,
    audience: provider.audience,
    title: provider.title,
    description: provider.description,
  };
  if (!read.ok) {
    return {
      ...base,
      status: "error",
      count: null,
      overdue: null,
      label: PENDING_ERROR_REASON,
      severity: null,
      href: null,
    };
  }
  const counts = read.value;
  return {
    ...base,
    status: "ok",
    count: counts.count,
    overdue: counts.overdue,
    label: provider.label(counts),
    severity: counts.count > 0 ? provider.severity(counts) : null,
    href: provider.href(counts),
  };
}

/** Monta `providers[]` na ordem do registro, a partir do plano e das leituras. */
export function buildPendingViews(
  plan: PendingPlan,
  reads: ReadonlyMap<PendingProviderKey, PendingRead>,
  registry: readonly PendingProvider[] = PENDING_PROVIDERS,
): PendingProviderView[] {
  const included = new Set([...plan.load, ...plan.unverifiable].map((p) => p.key));
  return registry
    .filter((provider) => included.has(provider.key))
    .map((provider) => toPendingView(provider, reads.get(provider.key) ?? { ok: false }));
}

export type PendingTabSummary = {
  /** Soma das contagens lidas com sucesso. */
  count: number;
  overdue: number;
  /** Provedores com erro: o total é parcial (nunca "tudo em dia"). */
  failed: number;
};

export function summarizePendingTab(
  views: readonly PendingProviderView[],
  audience: PendingAudience,
): PendingTabSummary {
  return views
    .filter((view) => view.audience === audience)
    .reduce<PendingTabSummary>(
      (sum, view) =>
        view.status === "error"
          ? { ...sum, failed: sum.failed + 1 }
          : {
              ...sum,
              count: sum.count + (view.count ?? 0),
              overdue: sum.overdue + (view.overdue ?? 0),
            },
      { count: 0, overdue: 0, failed: 0 },
    );
}

export const PENDING_TABS: readonly PendingAudience[] = ["mine", "org"];
export const PENDING_TAB_LABELS: Record<PendingAudience, string> = {
  mine: "Minhas",
  org: "Da organização",
};

/**
 * Aba ativa: a da URL, se válida; senão "Minhas" quando ela tem algo a mostrar (pendência ou
 * erro), e "Da organização" quando "Minhas" está comprovadamente vazia.
 */
export function resolvePendingTab(
  requested: string | undefined,
  views: readonly PendingProviderView[],
): PendingAudience {
  if (requested === "mine" || requested === "org") return requested;
  const mine = summarizePendingTab(views, "mine");
  return mine.count > 0 || mine.failed > 0 ? "mine" : "org";
}
