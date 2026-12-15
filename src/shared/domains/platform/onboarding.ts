import type { DomainRole } from "@/shared/tenant/roles";

import type { AccessArea } from "./access-scopes";
import type { DashboardKpis } from "./dashboard";
import {
  deriveTrail,
  nextTrailStep,
  summarizeTrail,
  type TrailActor,
  type TrailRequirement,
  type TrailStepDef,
  type TrailStepView,
  type TrailViewer,
} from "./success-trail";
import {
  deriveOfficeTrack,
  type OfficeTrackCounts,
  type TrailTrackView,
} from "./trail-tracks";

/**
 * Contagens usadas pela Trilha de Sucesso: os KPIs núcleo do dashboard, as empresas com
 * serviço habilitado e os módulos "bônus" de alto uso fora da cadeia obrigatória do PGR.
 */
export type OnboardingCounts = DashboardKpis & {
  /** Linhas de `company_modules` com `enabled = true` visíveis ao viewer. */
  enabledServices: number;
  /** Empresas com o serviço PGR habilitado visíveis ao viewer (pré-requisito de risco e PGR). */
  pgrEnabledCompanies: number;
  epiCatalogItems: number;
  serviceOrders: number;
} & Omit<OfficeTrackCounts, "companies" | "enabledServices">;

/**
 * Grupos de fatos do recorte Escritório, lidos de forma independente: a falha de um
 * não zera os outros (§3.3, regra 1). `access` é o escopo de área do colaborador.
 */
export type OnboardingFactGroup =
  | "registry"
  | "services"
  | "modules"
  | "documents"
  | "team"
  | "access";

export type OnboardingFacts = {
  /** Contagem ausente = grupo não lido (falhou); nunca é tratada como 0. */
  counts: Partial<OnboardingCounts>;
  failed: readonly OnboardingFactGroup[];
};

export type OnboardingStepKey =
  | "companies"
  | "service_enabled"
  | "workUnits"
  | "employees"
  | "ges"
  | "risks"
  | "pgrs"
  | "epiCatalogItems"
  | "serviceOrders";

export type OnboardingGroup = "essential" | "bonus";

export type OnboardingStep = {
  key: OnboardingStepKey;
  group: OnboardingGroup;
  title: string;
  description: string;
  /** Passos concretos mostrados na Trilha e injetados como dica na página de ação. */
  tips: string[];
  href: string;
};

/**
 * Formulário de destino de cada passo — prefixo das referências de campo das dicas.
 * O teste de coerência (`onboarding-tips-schema.test.ts`) liga cada um ao schema zod
 * que valida o formulário.
 */
export type OnboardingForm =
  | "companies"
  | "companyModules"
  | "workUnits"
  | "employees"
  | "ges"
  | "risks"
  | "pgr"
  | "epiCatalog"
  | "serviceOrders";

/** Campo de formulário citado por uma dica: `"<formulário>.<campo do schema>"`. */
export type OnboardingFieldRef = `${OnboardingForm}.${string}`;

/**
 * Dica com as afirmações de obrigatoriedade que ela faz. Toda dica que diz que um
 * campo é obrigatório declara o campo em `requires`; toda dica que diz que um campo é
 * opcional declara o campo em `optional`. O teste confere as duas listas contra os
 * schemas zod — assim a Trilha não volta a contradizer o formulário (U-04).
 */
export type OnboardingTipDef = {
  text: string;
  requires?: OnboardingFieldRef[];
  optional?: OnboardingFieldRef[];
};

type OnboardingStepDef = Omit<OnboardingStep, "tips"> & {
  form: OnboardingForm;
  tips: OnboardingTipDef[];
  /** Contagem que conclui o passo (> 0). */
  count: keyof OnboardingCounts;
  /** Quem conclui o passo: `owner` só o administrador; `office` toda a staff. */
  actor: TrailActor;
  /** Área de acesso do serviço; o colaborador sem ela vê o passo como fora do acesso. */
  area?: AccessArea;
  facts: OnboardingFactGroup[];
  /** Pré-requisitos reais: o passo não pode ser feito antes deles. */
  dependsOn: OnboardingStepKey[];
  /** Requisitos de fato além dos passos (ex.: o serviço PGR, não qualquer serviço). */
  requires?: TrailRequirement[];
  ctaLabel: string;
};

/**
 * Risco e PGR só aceitam empresa com o serviço PGR habilitado: com só a Medicina habilitada,
 * o passo do serviço está concluído, mas risco e PGR continuam bloqueados por ele.
 */
const PGR_SERVICE_REQUIREMENT: TrailRequirement = {
  met: (facts) => (facts.counts.pgrEnabledCompanies ?? 0) > 0,
  blockedBy: "service_enabled",
  reason: "Precisa do serviço PGR habilitado em ao menos uma empresa.",
};

/**
 * Passos de primeiros-passos (recorte Escritório). O "concluído" é DERIVADO dos dados
 * reais do tenant (não há flag persistida): o passo está feito quando a contagem
 * correspondente é > 0. `href` carrega `?onboarding=1` para a página de destino saber
 * que deve exibir as `tips` como instrução (ver `OnboardingTip`).
 *
 * `essential` é a cadeia núcleo do PGR — só ela conta para `percent`/`allDone`/o badge.
 * `bonus` cobre módulos de alto uso fora dessa cadeia (EPI, ordem de serviço).
 *
 * Ordem (F8 · P3, D-3/U-13): GES e funções antes do funcionário, para o funcionário já
 * nascer com GES e função. É só a ordem sugerida: o funcionário continua sem depender do GES.
 *
 * Estado de cada passo (F8 · P2): `deriveTrail` com o ator, a área e os pré-requisitos
 * abaixo. `dependsOn` lista só pré-requisitos reais (o formulário do passo não funciona
 * sem eles), não a ordem sugerida.
 */
export const ONBOARDING_STEP_DEFS: OnboardingStepDef[] = [
  {
    key: "companies",
    form: "companies",
    group: "essential",
    title: "Cadastrar a primeira empresa",
    description:
      "A empresa-cliente é a raiz da cadeia do PGR: unidades, GES, funcionários e o documento final dependem dela.",
    tips: [
      {
        text: "Razão social e Grau de Risco (NR-04) são obrigatórios; o resto pode ser completado depois.",
        requires: ["companies.razaoSocial", "companies.riskGrade"],
      },
      {
        text: "O CNPJ é opcional. Se você informá-lo, o sistema busca a razão social e o endereço ao sair do campo.",
        optional: ["companies.cnpj"],
      },
      {
        text: "A empresa nova começa sem serviços: ao salvar, o app abre os Serviços da empresa, onde o administrador do escritório habilita o PGR.",
      },
    ],
    href: "/companies/new?onboarding=1",
    count: "companies",
    actor: "office",
    facts: ["registry"],
    dependsOn: [],
    ctaLabel: "Abrir formulário",
  },
  {
    key: "service_enabled",
    form: "companyModules",
    group: "essential",
    title: "Habilitar um serviço para a empresa",
    description:
      "Empresa nova começa sem serviços. Riscos e PGR só aparecem para as empresas com o serviço PGR habilitado.",
    tips: [
      {
        text: "Só o administrador do escritório habilita serviços, nos Serviços da empresa (em Empresas, “Gerenciar serviços” na linha da empresa).",
      },
      {
        text: "Habilite o PGR para cadastrar riscos e criar o documento PGR da empresa. A Medicina do Trabalho é habilitada à parte.",
      },
      {
        text: "O serviço, a ação (habilitar) e o motivo da alteração são obrigatórios; o motivo fica registrado no histórico.",
        requires: [
          "companyModules.module",
          "companyModules.enabled",
          "companyModules.reason",
        ],
      },
    ],
    href: "/companies?onboarding=1",
    count: "enabledServices",
    actor: "owner",
    facts: ["services"],
    dependsOn: ["companies"],
    ctaLabel: "Gerenciar serviços",
  },
  {
    key: "workUnits",
    form: "workUnits",
    group: "essential",
    title: "Cadastrar uma unidade de obra",
    description:
      "Obra, filial ou frente de trabalho da empresa. Todo GES pertence a uma unidade de obra.",
    tips: [
      {
        text: "Empresa, nome e escopo do contrato são obrigatórios; endereço, datas e responsável podem ser completados depois.",
        requires: ["workUnits.companyId", "workUnits.name", "workUnits.description"],
      },
      {
        text: "Uma empresa pode ter várias unidades de obra (obras, filiais, frentes de trabalho).",
      },
    ],
    href: "/work-units/new?onboarding=1",
    count: "workUnits",
    actor: "office",
    facts: ["registry"],
    dependsOn: ["companies"],
    ctaLabel: "Abrir formulário",
  },
  {
    key: "ges",
    form: "ges",
    group: "essential",
    title: "Montar um GES",
    description:
      "O Grupo de Exposição Similar organiza a cadeia Empresa → Unidade de obra → GES → Funções associadas.",
    tips: [
      {
        text: "Empresa, unidade de obra e nome do GES são obrigatórios.",
        requires: ["ges.companyId", "ges.workUnitId", "ges.name"],
      },
      {
        text: "Se a empresa escolhida ainda não tiver unidade de obra, o formulário mostra o link para cadastrar uma; salvar a unidade traz você de volta ao GES.",
      },
      {
        text: "Um GES agrupa funções que compartilham o mesmo tipo de exposição a risco. Ao salvar, o GES abre direto em “Funções vinculadas”: associe as funções e a quantidade de trabalhadores expostos.",
      },
    ],
    href: "/ges/new?onboarding=1",
    count: "ges",
    actor: "office",
    facts: ["registry"],
    dependsOn: ["workUnits"],
    ctaLabel: "Abrir formulário",
  },
  {
    key: "employees",
    form: "employees",
    group: "essential",
    title: "Cadastrar um funcionário",
    description:
      "Os trabalhadores expostos da empresa-cliente. Cada funcionário fica ligado a uma empresa e, opcionalmente, a um GES e uma função.",
    tips: [
      {
        text: "Empresa, nome completo e CPF são obrigatórios; os demais dados pessoais podem ser completados depois.",
        requires: ["employees.companyId", "employees.fullName", "employees.cpf"],
      },
      {
        text: "GES e função são opcionais, mas com o GES e as funções já montados (passo anterior) o funcionário nasce vinculado a eles; dá para vincular depois.",
        optional: ["employees.gesId", "employees.jobRoleId"],
      },
    ],
    href: "/employees/new?onboarding=1",
    count: "employees",
    actor: "office",
    facts: ["registry"],
    dependsOn: ["companies"],
    ctaLabel: "Abrir formulário",
  },
  {
    key: "risks",
    form: "risks",
    group: "essential",
    title: "Inventariar um risco",
    description:
      "Risco identificado num GES: agente (físico, químico, ergonômico...), perigo e descrição da exposição — base do inventário NR-01/GRO.",
    tips: [
      {
        text: "O GES é obrigatório: o risco sempre pertence a um GES. Escolha a empresa para filtrar os GES dela.",
        requires: ["risks.gesId"],
      },
      {
        text: "Só aparecem as empresas com o serviço PGR habilitado (Empresas → Serviços).",
      },
      {
        text: "Grupo do agente e descrição são obrigatórios. Os grupos são: físico, químico, biológico, ergonômico, mecânico, acidentes e fatores psicossociais.",
        requires: ["risks.agentType", "risks.description"],
      },
      {
        text: "As medidas de controle de cada risco ficam no detalhe dele e na ação “Medidas de controle” da linha, na lista de riscos.",
      },
    ],
    href: "/risks/new?onboarding=1",
    count: "risks",
    actor: "office",
    area: "safety",
    facts: ["registry", "services"],
    dependsOn: ["ges", "service_enabled"],
    requires: [PGR_SERVICE_REQUIREMENT],
    ctaLabel: "Abrir formulário",
  },
  {
    key: "pgrs",
    form: "pgr",
    group: "essential",
    title: "Criar o documento PGR",
    description:
      "O Programa de Gerenciamento de Riscos consolida a empresa, seus GES e riscos inventariados num único documento (NR-01/GRO).",
    tips: [
      {
        text: "Escolha a empresa; só aparecem as empresas com o serviço PGR habilitado.",
        requires: ["pgr.companyId"],
      },
      {
        text: "Tipo de registro profissional, data de emissão e data de validade são obrigatórios. A criação também exige o aceite da Declaração de Ciência de Riscos.",
        requires: [
          "pgr.registrationType",
          "pgr.issuedAt",
          "pgr.validUntil",
          "pgr.declarationAccepted",
        ],
      },
      {
        text: "Os GES não entram sozinhos: depois de criar o PGR, vincule-os na etapa “Vínculos de GES” do editor.",
      },
    ],
    href: "/pgr/new?onboarding=1",
    count: "pgrs",
    actor: "office",
    area: "safety",
    facts: ["registry", "services"],
    dependsOn: ["service_enabled"],
    requires: [PGR_SERVICE_REQUIREMENT],
    ctaLabel: "Abrir formulário",
  },
  {
    key: "epiCatalogItems",
    form: "epiCatalog",
    group: "bonus",
    title: "Cadastrar um EPI no catálogo",
    description:
      "O catálogo de EPI/máquinas é a base do estoque e das entregas assinadas para os funcionários.",
    tips: [
      {
        text: "Tipo (EPI ou máquinas e equipamentos), categoria e nome são obrigatórios.",
        requires: ["epiCatalog.type", "epiCatalog.categoryId", "epiCatalog.name"],
      },
      {
        text: "O CA (Certificado de Aprovação) é opcional. Quando informado, é consultado na base do MTE.",
        optional: ["epiCatalog.ca"],
      },
      {
        text: "Depois de cadastrado, adicione o item ao estoque em Estoque de EPI → Adicionar ao estoque.",
      },
    ],
    href: "/epi-catalog/new?onboarding=1",
    count: "epiCatalogItems",
    actor: "office",
    area: "safety",
    facts: ["modules"],
    dependsOn: [],
    ctaLabel: "Abrir formulário",
  },
  {
    key: "serviceOrders",
    form: "serviceOrders",
    group: "bonus",
    title: "Emitir uma Ordem de Serviço",
    description:
      "A OS formaliza, por função/funcionário, os riscos e medidas de proteção — documento exigido pela NR-01.",
    tips: [
      {
        text: "Título e data de abertura são obrigatórios. O número da OS é gerado automaticamente ao salvar.",
        requires: ["serviceOrders.title", "serviceOrders.openedAt"],
      },
      {
        text: "O funcionário é opcional, mas sem ele não é possível coletar a assinatura depois.",
        optional: ["serviceOrders.assignedEmployeeId"],
      },
      {
        text: 'OS assinadas aparecem no card "OS Funcional" do dashboard.',
      },
    ],
    href: "/service-orders/new?onboarding=1",
    count: "serviceOrders",
    actor: "office",
    area: "safety",
    facts: ["modules"],
    dependsOn: [],
    ctaLabel: "Abrir formulário",
  },
];

/**
 * Forma pública dos passos (dicas como texto) — a mesma que a Trilha, o
 * `OnboardingTip` e a REST `GET /api/v1/onboarding` expõem desde antes.
 */
export const ONBOARDING_STEPS: OnboardingStep[] = ONBOARDING_STEP_DEFS.map((def) => ({
  key: def.key,
  group: def.group,
  title: def.title,
  description: def.description,
  tips: def.tips.map((tip) => tip.text),
  href: def.href,
}));

/**
 * Passo com o estado derivado. `done` (contrato antigo) = `status === "done"`; os demais
 * campos vêm de `TrailStepView` e só foram acrescentados. `href` continua sendo o
 * formulário do passo; o link que a tela oferece é `cta`, que só existe em `todo`.
 */
export type OnboardingStepView = OnboardingStep & {
  done: boolean;
} & Omit<TrailStepView, "key">;

export type OnboardingProgress = {
  /** Cadeia núcleo do PGR — determina `percent`/`allDone`/o badge do tutorial. */
  steps: OnboardingStepView[];
  /** Módulos de alto uso fora da cadeia núcleo — não bloqueiam a conclusão. */
  bonusSteps: OnboardingStepView[];
  /** Essenciais concluídas, entre as aplicáveis ao viewer. */
  completed: number;
  /** Essenciais aplicáveis ao viewer (sem `not_applicable` nem `restricted`). */
  total: number;
  percent: number;
  allDone: boolean;
  /** Chave do próximo passo (regra do §3.3); `null` quando não há essencial pendente. */
  next: OnboardingStepKey | null;
  /**
   * F8 · P4 (só acréscimo): recortes da Trilha. Aqui, só o Escritório (primeira empresa →
   * serviço habilitado → primeiro documento disponível; equipe opcional). As trilhas por
   * empresa e serviço vêm de `/api/v1/onboarding/companies`.
   */
  tracks: TrailTrackView[];
};

/** Viewer do recorte Escritório: papel e áreas da sessão; sem vínculo de médico. */
export function officeTrailViewer(
  role: DomainRole,
  areas: readonly AccessArea[],
): TrailViewer {
  return {
    role,
    areas,
    isOwner: role === "owner",
    linkedMedicoId: null,
    coordinatorOf: [],
  };
}

const TRAIL_DEFS: TrailStepDef[] = ONBOARDING_STEP_DEFS.map((def) => ({
  key: def.key,
  track: "office",
  group: def.group === "essential" ? "essential" : "optional",
  title: def.title,
  actor: def.actor,
  area: def.area,
  facts: def.facts,
  dependsOn: def.dependsOn,
  requires: def.requires,
  href: () => def.href,
  ctaLabel: def.ctaLabel,
  doneWhen: (facts) => (facts.counts[def.count] ?? 0) > 0,
}));

export function deriveOnboardingProgress(
  facts: OnboardingFacts,
  viewer: TrailViewer,
): OnboardingProgress {
  const views = deriveTrail(TRAIL_DEFS, facts, viewer);
  const all: OnboardingStepView[] = ONBOARDING_STEPS.map((step, i) => {
    const view = views[i]!;
    return { ...view, ...step, done: view.status === "done" };
  });

  const steps = all.filter((s) => s.group === "essential");
  const bonusSteps = all.filter((s) => s.group === "bonus");

  return {
    steps,
    bonusSteps,
    ...summarizeTrail(steps),
    next: nextTrailStep(steps)?.key ?? null,
    tracks: [deriveOfficeTrack(facts, viewer)],
  };
}

/**
 * Badge do header (D-11): aparece até o escritório ter o primeiro documento disponível (PGR
 * publicado ou PCMSO assinado vigente). Etapa em erro não esconde o badge.
 */
export function showOfficeTrailBadge(progress: OnboardingProgress): boolean {
  const office = progress.tracks.find((track) => track.key === "office");
  // Sem a trilha do Escritório (ou sem a etapa), não há o que apontar: sem badge.
  const firstDocument = office?.steps.find((step) => step.key === "first_document");
  return firstDocument !== undefined && firstDocument.status !== "done";
}

/**
 * Próximo passo real da Trilha (§3.3): o primeiro essencial `todo`; senão o primeiro
 * `waiting`; senão o primeiro `blocked`. `null` quando nenhum essencial está pendente.
 */
export function nextOnboardingStep(
  progress: OnboardingProgress,
): OnboardingStepView | null {
  return nextTrailStep(progress.steps);
}
