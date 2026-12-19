import type { DomainRole } from "@/shared/tenant/roles";

import type { AccessArea } from "./access-scopes";

/**
 * Modelo da Trilha de Sucesso (F8 · §3.3) — domínio puro, sem I/O. Primeiro corte (P2):
 * atores, estados e `deriveTrail`, aplicados ao recorte Escritório (`onboarding.ts`). Os
 * recortes Empresa e Serviço (P4) e a trilha da Medicina (M1) reusam o mesmo modelo.
 */

/** Quem conclui a etapa. */
export type TrailActor =
  | "office"
  | "owner"
  | "coordinator"
  | "examiner"
  | "platform"
  | "risk_authorizer"
  | "linked_doctor"
  /** Revisor designado para aprovar o PGR (F8 · P4, P10a). */
  | "reviewer"
  /** Elaborador do PGR (quem o criou): corrige depois de um parecer rejeitado. */
  | "author";

export type TrailStepStatus =
  | "done"
  | "todo"
  | "blocked"
  | "waiting"
  | "not_applicable"
  | "restricted"
  | "error";

export type TrailTrack = "office" | "pgr" | "medicine";
export type TrailGroup = "essential" | "optional";

/**
 * Grupo de fatos lido de forma independente. A falha de um grupo marca como `error` só as
 * etapas que dependem dele; as outras seguem com os próprios fatos (regra 1).
 */
export type TrailFactGroup = string;

/**
 * Fatos persistidos (só contagens) + os grupos cuja leitura falhou. Contagem ausente de um
 * grupo que falhou nunca vira 0: a etapa fica `error` antes de olhar a contagem.
 */
export type TrailFacts = {
  counts: Readonly<Record<string, number | undefined>>;
  failed: readonly TrailFactGroup[];
  /**
   * Ids que só servem para montar o link da etapa (ex.: o PGR de referência da empresa).
   * Nunca decidem o estado: o estado vem só de `counts` e `failed`.
   */
  refs?: Readonly<Record<string, string | null | undefined>>;
};

/** Grupo de fatos implícito das etapas com `area`: o escopo de acesso do viewer. */
export const ACCESS_FACT_GROUP = "access";

export type TrailStepDef = {
  /** Estável: usado em testes, REST e Postman. */
  key: string;
  track: TrailTrack;
  group: TrailGroup;
  title: string;
  actor: TrailActor;
  /** Área de acesso do serviço; sem área, a etapa vale para toda a staff (regra 6). */
  area?: AccessArea;
  /** Grupos de fatos que a etapa lê (regra 1). */
  facts: readonly TrailFactGroup[];
  /** Chaves da mesma trilha que precisam estar concluídas antes (regra 4). */
  dependsOn: readonly string[];
  /**
   * Requisitos de fato além das dependências (regra 4): quando `met` é falso, a etapa fica
   * bloqueada por `blockedBy` (a etapa que resolve), com `reason`. Ex.: risco exige o
   * serviço PGR, não qualquer serviço.
   */
  requires?: readonly TrailRequirement[];
  href: (companyId?: string, facts?: TrailFacts) => string;
  ctaLabel: string;
  /** Falso ⇒ `not_applicable`, com `notApplicableReason` (regra 2). */
  appliesWhen?: (facts: TrailFacts) => boolean;
  notApplicableReason?: string;
  doneWhen: (facts: TrailFacts) => boolean;
};

export type TrailRequirement = {
  met: (facts: TrailFacts) => boolean;
  blockedBy: string;
  reason: string;
};

export type TrailViewer = {
  role: DomainRole;
  areas: readonly AccessArea[];
  isOwner: boolean;
  linkedMedicoId: string | null;
  /** Ids das empresas em que o viewer é o médico coordenador. */
  coordinatorOf: readonly string[];
  /**
   * Ids das empresas em que o viewer é o revisor designado do PGR de referência (e não o
   * elaborador, que não aprova o próprio PGR). Ausente = nenhuma.
   */
  reviewerOf?: readonly string[];
  /** Ids das empresas em que o viewer é o elaborador do PGR de referência. */
  authorOf?: readonly string[];
};

export type TrailCta = { href: string; label: string };

export type TrailStepView = {
  key: string;
  status: TrailStepStatus;
  actor: TrailActor;
  waitingFor?: TrailActor;
  blockedBy?: string[];
  /** Só em `todo`: nenhuma outra situação leva a uma ação (princípio 5). */
  cta: TrailCta | null;
  reason?: string;
};

export const TRAIL_WAITING_LABELS: Record<TrailActor, string> = {
  office: "Aguardando a equipe do escritório",
  owner: "Aguardando o administrador do escritório",
  coordinator: "Aguardando o médico coordenador",
  examiner: "Aguardando o médico examinador",
  platform: "Aguardando a verificação pela plataforma",
  risk_authorizer: "Aguardando o responsável pela autorização de riscos",
  linked_doctor: "Aguardando o médico vinculado",
  reviewer: "Aguardando o revisor designado",
  author: "Aguardando o elaborador do PGR",
};

export const TRAIL_ERROR_REASON =
  "Não foi possível verificar esta etapa agora. Isso não significa que ela está pendente.";
export const TRAIL_RESTRICTED_REASON = "Fora do seu acesso.";
export const TRAIL_UNVERIFIED_DEPENDENCY_REASON =
  "Não foi possível verificar uma etapa anterior. Isso não significa que esta está pendente.";

/**
 * O viewer pode concluir a etapa? Conservador: ator que o recorte ainda não sabe
 * identificar (plataforma, autorizador de riscos) nunca é o viewer.
 */
export function canActAs(
  viewer: TrailViewer,
  actor: TrailActor,
  companyId?: string,
): boolean {
  switch (actor) {
    case "office":
      return viewer.role === "owner" || viewer.role === "collaborator";
    case "owner":
      return viewer.isOwner;
    case "coordinator":
      return companyId !== undefined && viewer.coordinatorOf.includes(companyId);
    case "examiner":
    case "linked_doctor":
      return viewer.linkedMedicoId !== null;
    case "reviewer":
      return companyId !== undefined && (viewer.reviewerOf ?? []).includes(companyId);
    case "author":
      return companyId !== undefined && (viewer.authorOf ?? []).includes(companyId);
    case "platform":
    case "risk_authorizer":
      return false;
  }
}

const SATISFIED: ReadonlySet<TrailStepStatus> = new Set(["done", "not_applicable"]);

/**
 * Estado de cada etapa, na ordem das definições. Regras, nesta ordem:
 * 1. a leitura do escopo do viewer falhou (etapa com área) → `error`;
 * 2. a área do viewer não inclui o serviço → `restricted` (não aparece nem conta);
 * 3. a leitura de um grupo de fatos da etapa falhou → `error`;
 * 4. `appliesWhen` falso → `not_applicable`, com o motivo;
 * 5. `doneWhen` verdadeiro → `done`;
 * 6. alguma dependência em `error` → `error` ("não verificada"; nunca próximo passo);
 *    alguma dependência não concluída ou requisito não cumprido → `blocked`, com `blockedBy`;
 * 7. o viewer não pode agir como o ator → `waiting`, sem CTA;
 * 8. senão → `todo`, com CTA.
 * Desvio deliberado da ordem literal do §3.3 (revisão da P2): a área vem antes de tudo o que
 * não é falha de leitura, para que uma etapa fora do acesso nunca apareça como bloqueada,
 * aguardando ou concluída nem conte no total (princípio 5 e §3.2). Uma dependência
 * `not_applicable` conta como concluída.
 */
export function deriveTrail(
  defs: readonly TrailStepDef[],
  facts: TrailFacts,
  viewer: TrailViewer,
  companyId?: string,
): TrailStepView[] {
  const failed = new Set(facts.failed);
  const byKey = new Map<string, TrailStepView>();

  const derive = (def: TrailStepDef): TrailStepView => {
    const base = { key: def.key, actor: def.actor, cta: null };
    if (def.area && failed.has(ACCESS_FACT_GROUP))
      return { ...base, status: "error", reason: TRAIL_ERROR_REASON };
    if (def.area && !viewer.areas.includes(def.area))
      return { ...base, status: "restricted", reason: TRAIL_RESTRICTED_REASON };
    if (def.facts.some((group) => failed.has(group)))
      return { ...base, status: "error", reason: TRAIL_ERROR_REASON };
    if (def.appliesWhen && !def.appliesWhen(facts))
      return { ...base, status: "not_applicable", reason: def.notApplicableReason };
    if (def.doneWhen(facts)) return { ...base, status: "done" };

    const deps = def.dependsOn.map((key) => ({ key, view: byKey.get(key) }));
    if (deps.some(({ view }) => view?.status === "error"))
      return { ...base, status: "error", reason: TRAIL_UNVERIFIED_DEPENDENCY_REASON };
    const unmet = (def.requires ?? []).filter((req) => !req.met(facts));
    const blockedBy = [
      ...deps
        .filter(({ view }) => !view || !SATISFIED.has(view.status))
        .map((d) => d.key),
      ...unmet.map((req) => req.blockedBy),
    ].filter((key, i, all) => all.indexOf(key) === i);
    if (blockedBy.length > 0)
      return {
        ...base,
        status: "blocked",
        blockedBy,
        ...(unmet.length > 0 ? { reason: unmet.map((req) => req.reason).join(" ") } : {}),
      };
    if (!canActAs(viewer, def.actor, companyId))
      return {
        ...base,
        status: "waiting",
        waitingFor: def.actor,
        reason: TRAIL_WAITING_LABELS[def.actor],
      };
    return {
      ...base,
      status: "todo",
      cta: { href: def.href(companyId, facts), label: def.ctaLabel },
    };
  };

  for (const def of defs) byKey.set(def.key, derive(def));
  return defs.map((def) => byKey.get(def.key)!);
}

/**
 * Próximo passo: a primeira etapa essencial `todo`; se não houver, a primeira `waiting`;
 * se também não houver, a primeira `blocked` (a UI mostra o que a bloqueia). `null` quando
 * nenhuma essencial está pendente nesses estados.
 */
export function nextTrailStep<V extends TrailStepView>(
  essentials: readonly V[],
): V | null {
  for (const status of ["todo", "waiting", "blocked"] as const) {
    const found = essentials.find((step) => step.status === status);
    if (found) return found;
  }
  return null;
}

export type TrailSummary = {
  completed: number;
  total: number;
  percent: number;
  allDone: boolean;
};

/**
 * Conclusão das essenciais: `percent` conta só as aplicáveis ao viewer — `not_applicable`
 * e `restricted` saem da conta; `error` continua na conta e nunca conclui.
 */
export function summarizeTrail(essentials: readonly TrailStepView[]): TrailSummary {
  const counted = essentials.filter(
    (step) => step.status !== "not_applicable" && step.status !== "restricted",
  );
  const completed = counted.filter((step) => step.status === "done").length;
  const total = counted.length;
  return {
    completed,
    total,
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
    allDone: completed === total,
  };
}
