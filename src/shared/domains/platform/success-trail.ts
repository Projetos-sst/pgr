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
  | "linked_doctor";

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
  href: (companyId?: string) => string;
  ctaLabel: string;
  /** Falso ⇒ `not_applicable`, com `notApplicableReason` (regra 2). */
  appliesWhen?: (facts: TrailFacts) => boolean;
  notApplicableReason?: string;
  doneWhen: (facts: TrailFacts) => boolean;
};

export type TrailViewer = {
  role: DomainRole;
  areas: readonly AccessArea[];
  isOwner: boolean;
  linkedMedicoId: string | null;
  /** Ids das empresas em que o viewer é o médico coordenador. */
  coordinatorOf: readonly string[];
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
};

export const TRAIL_ERROR_REASON =
  "Não foi possível verificar esta etapa agora. Isso não significa que ela está pendente.";
export const TRAIL_RESTRICTED_REASON = "Fora do seu acesso.";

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
    case "platform":
    case "risk_authorizer":
      return false;
  }
}

const SATISFIED: ReadonlySet<TrailStepStatus> = new Set(["done", "not_applicable"]);

/**
 * Estado de cada etapa, na ordem das definições. Regras, nesta ordem (§3.3):
 * 1. leitura de um grupo de fatos da etapa falhou → `error`;
 * 2. `appliesWhen` falso → `not_applicable`, com o motivo;
 * 3. `doneWhen` verdadeiro → `done`;
 * 4. alguma dependência não concluída → `blocked`, com `blockedBy`;
 * 5. o viewer não pode agir como o ator → `waiting`, sem CTA;
 * 6. a área do viewer não inclui o serviço → `restricted`;
 * 7. senão → `todo`, com CTA.
 * Uma dependência `not_applicable` conta como concluída.
 */
export function deriveTrail(
  defs: readonly TrailStepDef[],
  facts: TrailFacts,
  viewer: TrailViewer,
  companyId?: string,
): TrailStepView[] {
  const failed = new Set(facts.failed);
  const byKey = new Map<string, TrailStepView>();

  for (const def of defs) {
    const groups = def.area ? [...def.facts, ACCESS_FACT_GROUP] : def.facts;
    const base = { key: def.key, actor: def.actor, cta: null };
    let view: TrailStepView;

    if (groups.some((group) => failed.has(group))) {
      view = { ...base, status: "error", reason: TRAIL_ERROR_REASON };
    } else if (def.appliesWhen && !def.appliesWhen(facts)) {
      view = { ...base, status: "not_applicable", reason: def.notApplicableReason };
    } else if (def.doneWhen(facts)) {
      view = { ...base, status: "done" };
    } else {
      const blockedBy = def.dependsOn.filter((key) => {
        const dep = byKey.get(key);
        return !dep || !SATISFIED.has(dep.status);
      });
      if (blockedBy.length > 0) {
        view = { ...base, status: "blocked", blockedBy };
      } else if (!canActAs(viewer, def.actor, companyId)) {
        view = {
          ...base,
          status: "waiting",
          waitingFor: def.actor,
          reason: TRAIL_WAITING_LABELS[def.actor],
        };
      } else if (def.area && !viewer.areas.includes(def.area)) {
        view = { ...base, status: "restricted", reason: TRAIL_RESTRICTED_REASON };
      } else {
        view = {
          ...base,
          status: "todo",
          cta: { href: def.href(companyId), label: def.ctaLabel },
        };
      }
    }
    byKey.set(def.key, view);
  }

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
