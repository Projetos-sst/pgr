import {
  deriveTrail,
  nextTrailStep,
  summarizeTrail,
  type TrailFacts,
  type TrailGroup,
  type TrailStepDef,
  type TrailStepView,
  type TrailSummary,
  type TrailActor,
  type TrailTrack,
  type TrailViewer,
} from "./success-trail";

/**
 * Recortes Escritório, Empresa e Serviço da Trilha de Sucesso (F8 · P4, §3.2 e §3.4) —
 * domínio puro. As etapas usam o modelo de `success-trail.ts`; aqui ficam as definições
 * (chaves estáveis, usadas em testes, REST e Postman) e a montagem de cada trilha.
 *
 * - Escritório: primeira empresa → algum serviço habilitado → primeiro documento disponível
 *   (PGR publicado ou PCMSO assinado vigente); opcional: equipe (Pro).
 * - Serviço PGR de uma empresa: P1–P16. O fim é o PGR **publicado** (D-1): rascunho e PGR
 *   só assinado não concluem.
 * - Serviço Medicina: só a etapa "Habilitar" (a trilha M1–M24 é de outra entrega).
 *
 * Todo fato vem da própria empresa (o repositório filtra `company_id`): um fato da empresa A
 * nunca conclui etapa da B (princípio 2).
 */

/** Etapa com os textos que a tela mostra. */
export type TrailStepItem = TrailStepView & {
  title: string;
  description: string;
  group: TrailGroup;
};

/**
 * - `active`: o serviço está habilitado (ou é o Escritório) e a trilha completa aparece;
 * - `not_enabled`: só a etapa "Habilitar {serviço}" aparece;
 * - `restricted`: o serviço está fora da área de acesso do viewer (nenhuma etapa aparece);
 * - `error`: não foi possível saber se o serviço está habilitado (nunca vira "não habilitado").
 */
export type TrailTrackState = "active" | "not_enabled" | "restricted" | "error";

export type TrailTrackView = {
  key: TrailTrack;
  title: string;
  state: TrailTrackState;
  /** Etapas visíveis, na ordem da trilha (etapa fora do acesso não entra). */
  steps: TrailStepItem[];
  /**
   * Conclusão das essenciais visíveis. `null` quando a trilha não está ativa ou quando ela
   * ainda não tem etapas próprias nesta tela (Medicina).
   */
  summary: TrailSummary | null;
  /** Próximo passo (regra do §3.3), ou `null`. */
  next: TrailStepItem | null;
};

/** Resumo de uma trilha para a lista de empresas: sem a lista de etapas. */
export type TrailTrackBrief = Omit<TrailTrackView, "steps">;

type TrackStepDef = TrailStepDef & { description: string };

const count = (facts: TrailFacts, key: string) => facts.counts[key] ?? 0;
const has = (key: string) => (facts: TrailFacts) => count(facts, key) > 0;

function items(defs: readonly TrackStepDef[], views: TrailStepView[]): TrailStepItem[] {
  return views.map((view, i) => {
    const def = defs[i]!;
    return { ...view, title: def.title, description: def.description, group: def.group };
  });
}

const essentials = (steps: readonly TrailStepItem[]) =>
  steps.filter((step) => step.group === "essential");

// ---------------------------------------------------------------------------------------
// Escritório
// ---------------------------------------------------------------------------------------

/** Contagens do recorte Escritório (a partir dos fatos de `getOnboardingFacts`). */
export type OfficeTrackCounts = {
  companies: number;
  enabledServices: number;
  /** PGR com `published_at` não nulo. */
  publishedPgrs: number;
  /** PCMSO assinado vigente (não substituído). */
  currentSignedPcmsos: number;
  /** Membros do escritório (inclui quem pede). */
  members: number;
  /** 1 quando o plano permite gerir a equipe (Pro). */
  teamAvailable: number;
};

export const OFFICE_TRACK_DEFS: TrackStepDef[] = [
  {
    key: "company",
    track: "office",
    group: "essential",
    title: "Cadastrar a primeira empresa",
    description: "A empresa-cliente é a raiz de todos os serviços e documentos.",
    actor: "office",
    facts: ["registry"],
    dependsOn: [],
    href: () => "/companies/new?onboarding=1",
    ctaLabel: "Abrir formulário",
    doneWhen: has("companies"),
  },
  {
    key: "service_enabled",
    track: "office",
    group: "essential",
    title: "Habilitar um serviço",
    description:
      "Empresa nova começa sem serviços. O administrador do escritório habilita o PGR ou a Medicina do Trabalho nos Serviços da empresa.",
    actor: "owner",
    facts: ["services"],
    dependsOn: ["company"],
    href: () => "/companies?onboarding=1",
    ctaLabel: "Gerenciar serviços",
    doneWhen: has("enabledServices"),
  },
  {
    key: "first_document",
    track: "office",
    group: "essential",
    title: "Disponibilizar o primeiro documento",
    description:
      "Um PGR publicado ou um PCMSO assinado vigente. PGR em rascunho ou só assinado ainda não conta.",
    actor: "office",
    facts: ["documents"],
    dependsOn: ["service_enabled"],
    href: () => "/getting-started#empresas",
    ctaLabel: "Ver as trilhas das empresas",
    doneWhen: (facts) =>
      count(facts, "publishedPgrs") + count(facts, "currentSignedPcmsos") > 0,
  },
  {
    key: "team",
    track: "office",
    group: "optional",
    title: "Convidar a equipe",
    description:
      "Colaboradores do escritório trabalham nas mesmas empresas, cada um no seu acesso.",
    actor: "owner",
    facts: ["team"],
    dependsOn: [],
    href: () => "/team",
    ctaLabel: "Convidar",
    appliesWhen: has("teamAvailable"),
    notApplicableReason: "Disponível no plano Pro.",
    doneWhen: (facts) => count(facts, "members") > 1,
  },
];

/** Trilha do Escritório: sempre ativa; a etapa fora do acesso não entra. */
export function deriveOfficeTrack(
  facts: TrailFacts,
  viewer: TrailViewer,
): TrailTrackView {
  const steps = items(
    OFFICE_TRACK_DEFS,
    deriveTrail(OFFICE_TRACK_DEFS, facts, viewer),
  ).filter((step) => step.status !== "restricted");
  return {
    key: "office",
    title: "Escritório",
    state: "active",
    steps,
    summary: summarizeTrail(essentials(steps)),
    next: nextTrailStep(essentials(steps)),
  };
}

// ---------------------------------------------------------------------------------------
// Empresa → serviços
// ---------------------------------------------------------------------------------------

/**
 * Contagens de UMA empresa. `ref*` vêm do PGR de referência da empresa: o publicado mais
 * recente, se houver; senão o mais recente (um PGR publicado conclui a trilha, e uma revisão
 * posterior em rascunho não a "desconclui").
 */
export type CompanyTrailCounts = {
  pgrEnabled: number;
  medicineEnabled: number;
  workUnits: number;
  ges: number;
  /** GES com ao menos uma função vinculada (`ges_job_roles`). */
  gesWithRoles: number;
  employees: number;
  risks: number;
  measures: number;
  pgrs: number;
  /** GES vinculados (`pgr_ges`) ao PGR de referência. */
  refLinkedGes: number;
  /** 1 quando a última solicitação de assinatura do PGR de referência está `signed`. */
  refSigned: number;
  /** 1 quando o PGR de referência tem `published_at`. */
  refPublished: number;
  /**
   * 1 quando a última solicitação de assinatura do PGR de referência está em aberto (`pending`
   * e não expirada). Só o estado do documento no hub usa (F8 · P5).
   */
  refSignaturePending: number;
  /** 1 quando a aprovação do revisor é exigida no PGR de referência. */
  approvalRequired: number;
  /** 1 quando há revisor designado em vigor. */
  approvalAssigned: number;
  /**
   * 1 quando o parecer da designação em vigor é favorável — lido só dos eventos, SEM conferir
   * a versão do documento. Sozinho nunca conclui a P10a.
   */
  approvalDecidedApproved: number;
  /**
   * 1 quando o parecer favorável vale para a versão ATUAL do PGR (`deriveApprovalState` com a
   * versão corrente, o mesmo critério do gate da assinatura). Só o detalhe da empresa confere.
   */
  approvalApproved: number;
  /** 1 quando o parecer favorável ficou velho: o PGR mudou depois dele (`stale`). */
  approvalStale: number;
  /** 1 quando o parecer da designação em vigor é de reprovação. */
  approvalRejected: number;
  /** 1 quando o PGR de referência tem elaborador registrado (`created_by`). */
  refHasAuthor: number;
  actionPlans: number;
  epiItems: number;
  serviceOrders: number;
  trainings: number;
  inspections: number;
  /** Prévias do PCMSO da empresa (`pcmso_documents`). Só no detalhe (hub, F8 · P5). */
  pcmsoPreviews: number;
  /** PCMSO assinado vigente (não substituído) da empresa. Só no detalhe (hub, F8 · P5). */
  pcmsoCurrentSigned: number;
};

/** Grupos de fatos da empresa, cada um lido num savepoint próprio. */
export type CompanyTrailFactGroup =
  | "services"
  | "registry"
  | "risks"
  | "pgr"
  | "approval"
  /** Conferência da aprovação contra a versão atual do PGR (só no detalhe da empresa). */
  | "approval_version"
  | "safety"
  /** Estado do PCMSO da empresa (só no detalhe da empresa: o hub, F8 · P5). */
  | "documents"
  | "access";

/** Ref do PGR de referência em `TrailFacts.refs` (só para montar o link). */
export const PGR_REF = "pgrId";

/**
 * Leva a empresa para o destino. Só para páginas que leem `?companyId=` e só pré-selecionam
 * empresa da lista da sessão (revisão da P4, P2-3): nenhum link com parâmetro ignorado.
 */
const withCompany = (path: string, companyId?: string) =>
  companyId
    ? `${path}${path.includes("?") ? "&" : "?"}companyId=${encodeURIComponent(companyId)}`
    : path;

// Sem PGR de referência, a lista de PGRs (que não filtra por empresa pela URL).
const pgrPath = (facts: TrailFacts | undefined, suffix: string) => {
  const id = facts?.refs?.[PGR_REF];
  return id ? `/pgr/${id}${suffix}` : "/pgr";
};

const servicesHref = (companyId?: string) =>
  `/companies/${companyId ?? ""}/services?onboarding=1`;

/** Etapas P12–P16 (Segurança): opcionais, dependem só do serviço PGR. */
const SAFETY_STEPS: TrackStepDef[] = [
  {
    key: "safety.action_plan",
    title: "Registrar um plano de ação",
    description:
      "Plano 5W2H a partir de um risco, de uma medida de controle ou de um incidente da empresa.",
    // O plano nasce de uma origem (risco, medida, incidente), não de uma empresa: sem empresa.
    href: () => "/action-plans/new",
    ctaLabel: "Abrir formulário",
    count: "actionPlans",
  },
  {
    key: "safety.epi",
    title: "Cadastrar um EPI no catálogo",
    description: "Item do catálogo da empresa ou do catálogo geral do escritório.",
    href: (companyId?: string) => withCompany("/epi-catalog/new?onboarding=1", companyId),
    ctaLabel: "Abrir formulário",
    count: "epiItems",
  },
  {
    key: "safety.service_order",
    title: "Emitir uma Ordem de Serviço",
    description:
      "OS de uma obra ou de um funcionário da empresa (OS cancelada não conta).",
    href: () => "/service-orders/new?onboarding=1",
    ctaLabel: "Abrir formulário",
    count: "serviceOrders",
  },
  {
    key: "safety.training",
    title: "Registrar um treinamento",
    description: "O treinamento é registrado na ficha do funcionário da empresa.",
    href: (companyId?: string) => withCompany("/employees", companyId),
    ctaLabel: "Abrir funcionários",
    count: "trainings",
  },
  {
    key: "safety.inspection",
    title: "Registrar uma inspeção",
    description:
      "Inspeção de segurança, veicular ou de equipamento da empresa (cancelada não conta).",
    href: (companyId?: string) => withCompany("/safety-inspections/new", companyId),
    ctaLabel: "Abrir formulário",
    count: "inspections",
  },
].map(({ count: key, ...step }) => ({
  ...step,
  track: "pgr" as const,
  group: "optional" as const,
  actor: "office" as const,
  area: "safety" as const,
  facts: ["safety"],
  dependsOn: ["pgr.enable"],
  doneWhen: has(key),
}));

const closed = (facts: TrailFacts) =>
  count(facts, "refSigned") > 0 || count(facts, "refPublished") > 0;

export type ApprovalSituation = "unassigned" | "assigned" | "rejected" | "stale";

/** Situação da aprovação exigida que decide quem age na P10a (revisão da P4: P1 e P2-2). */
function approvalSituation(facts: TrailFacts): ApprovalSituation {
  if (count(facts, "approvalRejected") > 0) return "rejected";
  if (count(facts, "approvalStale") > 0) return "stale";
  return count(facts, "approvalAssigned") > 0 ? "assigned" : "unassigned";
}

const APPROVAL_STEP: Record<
  ApprovalSituation,
  { description: string; actor: TrailActor; suffix: string; ctaLabel: string }
> = {
  unassigned: {
    description:
      "A aprovação foi exigida: o administrador do escritório designa o revisor.",
    actor: "owner",
    suffix: "/reviews",
    ctaLabel: "Designar revisor",
  },
  assigned: {
    description: "O revisor designado registra o parecer sobre a versão atual do PGR.",
    actor: "reviewer",
    suffix: "/reviews",
    ctaLabel: "Registrar parecer",
  },
  // Parecer rejeitado: quem age é o elaborador (corrige os apontamentos); depois, o revisor
  // dá novo parecer na mesma designação.
  rejected: {
    description:
      "O revisor rejeitou o PGR. O elaborador corrige os apontamentos e pede novo parecer.",
    actor: "author",
    suffix: "",
    ctaLabel: "Corrigir o PGR",
  },
  // Aprovado e depois alterado: o gate da assinatura recusa a aprovação antiga.
  stale: {
    description:
      "Aprovação desatualizada. Peça nova aprovação: o PGR mudou depois do parecer, e o revisor designado registra um novo parecer sobre a versão atual.",
    actor: "reviewer",
    suffix: "/reviews",
    ctaLabel: "Registrar novo parecer",
  },
};

export type PgrApprovalStep = {
  situation: ApprovalSituation;
  description: string;
  actor: TrailActor;
  suffix: string;
  ctaLabel: string;
};

/**
 * Quem age na aprovação exigida do PGR de referência, e com que texto (P10a). Fonte única da
 * etapa `pgr.approval` da trilha e do estado do PGR no hub da empresa (F8 · P5): o badge e o
 * próximo passo nunca se contradizem.
 */
export function pgrApprovalStep(facts: TrailFacts): PgrApprovalStep {
  return pgrApprovalStepFor(approvalSituation(facts), count(facts, "refHasAuthor") > 0);
}

/**
 * A mesma regra de `pgrApprovalStep`, a partir da situação já conhecida (o editor do PGR lê a
 * aprovação do próprio PGR, não os fatos agregados da trilha): textos e atores idênticos.
 */
export function pgrApprovalStepFor(
  situation: ApprovalSituation,
  hasAuthor: boolean,
): PgrApprovalStep {
  // PGR sem elaborador registrado (dado antigo): qualquer pessoa da equipe corrige.
  const step =
    situation === "rejected" && !hasAuthor
      ? { ...APPROVAL_STEP.rejected, actor: "office" as const }
      : APPROVAL_STEP[situation];
  return { situation, ...step };
}

/**
 * Parecer favorável que ninguém conferiu contra a versão atual (a lista de empresas não monta
 * o snapshot do PGR, ou a conferência falhou no detalhe): a P10a fica "não verificada" — nunca
 * concluída. Com o PGR assinado ou publicado, a conferência não importa mais.
 */
export function withApprovalVersion(facts: TrailFacts): TrailFacts {
  const unverified =
    count(facts, "approvalDecidedApproved") > 0 &&
    count(facts, "approvalApproved") === 0 &&
    count(facts, "approvalStale") === 0 &&
    !closed(facts);
  return unverified && !facts.failed.includes("approval_version")
    ? { ...facts, failed: [...facts.failed, "approval_version"] }
    : facts;
}

/**
 * Etapas P1–P16 do serviço PGR de uma empresa (§3.4). A P10a (aprovação do revisor) só se
 * aplica quando a aprovação é exigida; quem age nela é o administrador (designar o revisor)
 * ou o revisor designado (dar o parecer).
 */
export function pgrTrackDefs(facts: TrailFacts): TrackStepDef[] {
  const approval = pgrApprovalStep(facts);
  const step = (
    def: Omit<TrackStepDef, "track" | "area" | "actor" | "group"> &
      Partial<Pick<TrackStepDef, "actor" | "group">>,
  ): TrackStepDef => ({
    track: "pgr",
    area: "safety",
    actor: "office",
    group: "essential",
    ...def,
  });
  return [
    step({
      key: "pgr.enable",
      title: "Habilitar o PGR",
      description:
        "Riscos e PGR só aceitam empresa com o serviço PGR habilitado. Só o administrador do escritório habilita, nos Serviços da empresa.",
      actor: "owner",
      facts: ["services"],
      dependsOn: [],
      href: servicesHref,
      ctaLabel: "Gerenciar serviços",
      doneWhen: has("pgrEnabled"),
    }),
    step({
      key: "pgr.work_unit",
      title: "Cadastrar uma unidade de obra",
      description:
        "Obra, filial ou frente de trabalho da empresa. Todo GES pertence a uma unidade.",
      facts: ["registry"],
      dependsOn: ["pgr.enable"],
      href: (companyId) => withCompany("/work-units/new?onboarding=1", companyId),
      ctaLabel: "Abrir formulário",
      doneWhen: has("workUnits"),
    }),
    step({
      key: "pgr.ges",
      title: "Montar um GES",
      description:
        "O Grupo de Exposição Similar reúne as funções com o mesmo tipo de exposição.",
      facts: ["registry"],
      dependsOn: ["pgr.work_unit"],
      href: (companyId) => withCompany("/ges/new?onboarding=1", companyId),
      ctaLabel: "Abrir formulário",
      doneWhen: has("ges"),
    }),
    step({
      key: "pgr.ges_roles",
      title: "Vincular funções ao GES",
      description:
        "No GES, em “Funções vinculadas”, associe as funções e a quantidade de trabalhadores expostos.",
      facts: ["registry"],
      dependsOn: ["pgr.ges"],
      href: (companyId) => withCompany("/ges", companyId),
      ctaLabel: "Abrir os GES",
      doneWhen: has("gesWithRoles"),
    }),
    step({
      key: "pgr.employees",
      title: "Cadastrar um funcionário",
      description:
        "Com o GES e as funções prontos, o funcionário já nasce vinculado a eles.",
      facts: ["registry"],
      dependsOn: ["pgr.ges_roles"],
      href: (companyId) => withCompany("/employees/new?onboarding=1", companyId),
      ctaLabel: "Abrir formulário",
      doneWhen: has("employees"),
    }),
    step({
      key: "pgr.risks",
      title: "Inventariar um risco",
      description:
        "Risco identificado num GES da empresa: agente, perigo e descrição da exposição.",
      facts: ["risks"],
      dependsOn: ["pgr.ges"],
      href: (companyId) => withCompany("/risks/new?onboarding=1", companyId),
      ctaLabel: "Abrir formulário",
      doneWhen: has("risks"),
    }),
    step({
      key: "pgr.measures",
      group: "optional",
      title: "Registrar uma medida de controle",
      description:
        "As medidas ficam no detalhe do risco e na ação “Medidas de controle” da lista.",
      facts: ["risks"],
      dependsOn: ["pgr.risks"],
      href: (companyId) => withCompany("/risks", companyId),
      ctaLabel: "Abrir os riscos",
      doneWhen: has("measures"),
    }),
    step({
      key: "pgr.draft",
      title: "Criar o documento PGR",
      description: "O PGR nasce em rascunho; rascunho ainda não é documento disponível.",
      facts: ["pgr"],
      dependsOn: ["pgr.risks"],
      href: (companyId) => withCompany("/pgr/new?onboarding=1", companyId),
      ctaLabel: "Abrir formulário",
      doneWhen: has("pgrs"),
    }),
    step({
      key: "pgr.ges_linked",
      title: "Vincular os GES ao PGR",
      description:
        "Os GES não entram sozinhos: vincule-os na etapa “Vínculos de GES” do editor.",
      facts: ["pgr"],
      dependsOn: ["pgr.draft"],
      href: (_companyId, facts) => pgrPath(facts, "?tab=ges"),
      ctaLabel: "Abrir o PGR",
      doneWhen: has("refLinkedGes"),
    }),
    step({
      key: "pgr.approval",
      title: "Aprovação do revisor",
      description: approval.description,
      actor: approval.actor,
      facts: ["pgr", "approval", "approval_version"],
      dependsOn: ["pgr.ges_linked"],
      href: (_companyId, facts) => pgrPath(facts, approval.suffix),
      ctaLabel: approval.ctaLabel,
      appliesWhen: has("approvalRequired"),
      notApplicableReason: "A aprovação por revisor não foi exigida para este PGR.",
      // Só o parecer favorável que vale para a versão ATUAL conclui (mesmo critério do gate da
      // assinatura). Assinado ou publicado, a aprovação já passou pelo gate: concluída.
      doneWhen: (facts) => count(facts, "approvalApproved") > 0 || closed(facts),
    }),
    step({
      key: "pgr.signed",
      title: "Assinar o PGR",
      description:
        "O responsável técnico assina pelo link enviado. Antes, confira o preenchimento do PGR.",
      facts: ["pgr"],
      // A P10a pode não se aplicar (conta como concluída): a P9 continua sendo pré-requisito.
      dependsOn: ["pgr.ges_linked", "pgr.approval"],
      href: (_companyId, facts) => pgrPath(facts, "?tab=signature"),
      ctaLabel: "Pedir assinatura",
      doneWhen: closed,
    }),
    step({
      key: "pgr.published",
      title: "Publicar o PGR",
      description:
        "Só o PGR publicado é documento disponível; publicar fecha o documento.",
      facts: ["pgr"],
      dependsOn: ["pgr.signed"],
      href: (_companyId, facts) => pgrPath(facts, "?tab=signature"),
      ctaLabel: "Publicar",
      doneWhen: has("refPublished"),
    }),
    ...SAFETY_STEPS,
  ];
}

export const MEDICINE_TRACK_DEFS: TrackStepDef[] = [
  {
    key: "med.enable",
    track: "medicine",
    group: "essential",
    title: "Habilitar a Medicina do Trabalho",
    description:
      "PCMSO, exames e ASO só ficam disponíveis para a empresa com o serviço habilitado. Só o administrador do escritório habilita.",
    actor: "owner",
    area: "health",
    facts: ["services"],
    dependsOn: [],
    href: servicesHref,
    ctaLabel: "Gerenciar serviços",
    doneWhen: has("medicineEnabled"),
  },
];

const TRACK_TITLES: Record<TrailTrack, string> = {
  office: "Escritório",
  pgr: "PGR / Segurança do Trabalho",
  medicine: "Medicina do Trabalho",
};

/**
 * Monta a trilha de um serviço a partir da primeira etapa ("Habilitar"):
 * fora do acesso → `restricted`, sem etapas; falha → `error`, só a etapa "Habilitar" (em
 * erro); não habilitado → só "Habilitar"; habilitado → a trilha inteira.
 */
function serviceTrack(
  key: TrailTrack,
  steps: TrailStepItem[],
  withSummary: boolean,
): TrailTrackView {
  const enable = steps[0]!;
  const base = { key, title: TRACK_TITLES[key] };
  if (enable.status === "restricted")
    return { ...base, state: "restricted", steps: [], summary: null, next: null };
  if (enable.status === "error")
    return { ...base, state: "error", steps: [enable], summary: null, next: null };
  if (enable.status !== "done")
    return {
      ...base,
      state: "not_enabled",
      steps: [enable],
      summary: null,
      next: nextTrailStep([enable]),
    };
  const visible = steps.filter((step) => step.status !== "restricted");
  return {
    ...base,
    state: "active",
    steps: visible,
    summary: withSummary ? summarizeTrail(essentials(visible)) : null,
    next: withSummary ? nextTrailStep(essentials(visible)) : null,
  };
}

/**
 * Trilhas dos serviços de UMA empresa (PGR e Medicina). `optional: false` (lista de empresas)
 * deriva só as essenciais: o resumo não depende das opcionais, e a lista não lê os fatos delas.
 */
export function deriveCompanyTracks(
  facts: TrailFacts,
  viewer: TrailViewer,
  companyId: string,
  options: { optional: boolean },
): TrailTrackView[] {
  const pick = (defs: TrackStepDef[]) =>
    options.optional ? defs : defs.filter((def) => def.group === "essential");
  const pgrFacts = withApprovalVersion(facts);
  const pgrDefs = pick(pgrTrackDefs(pgrFacts));
  const pgr = items(pgrDefs, deriveTrail(pgrDefs, pgrFacts, viewer, companyId));
  const medicine = items(
    MEDICINE_TRACK_DEFS,
    deriveTrail(MEDICINE_TRACK_DEFS, facts, viewer, companyId),
  );
  return [serviceTrack("pgr", pgr, true), serviceTrack("medicine", medicine, false)];
}

export function briefTrack(track: TrailTrackView): TrailTrackBrief {
  const { key, title, state, summary, next } = track;
  return { key, title, state, summary, next };
}

/**
 * Leitura de um grupo de fatos para várias empresas de uma vez (uma consulta com
 * `GROUP BY company_id`). `ok: false` = a leitura do grupo falhou: as etapas dele ficam
 * `error` em todas as empresas, nunca 0.
 */
export type GroupedFactRead =
  | {
      group: CompanyTrailFactGroup;
      ok: true;
      byCompany: ReadonlyMap<string, Partial<CompanyTrailCounts>>;
      refs?: ReadonlyMap<string, Record<string, string | null>>;
    }
  | { group: CompanyTrailFactGroup; ok: false };

/**
 * Fatos de UMA empresa a partir das leituras agrupadas: só a linha da própria empresa entra
 * (princípio 2). Empresa sem linha num grupo lido = nenhum fato (0); grupo que falhou entra
 * em `failed`.
 */
export function companyTrailFacts(
  companyId: string,
  reads: readonly GroupedFactRead[],
): TrailFacts {
  const counts: Record<string, number> = {};
  const refs: Record<string, string | null> = {};
  const failed: string[] = [];
  for (const read of reads) {
    if (!read.ok) {
      failed.push(read.group);
      continue;
    }
    Object.assign(counts, read.byCompany.get(companyId) ?? {});
    Object.assign(refs, read.refs?.get(companyId) ?? {});
  }
  return { counts, failed, refs };
}
