import type { DashboardKpis } from "./dashboard";

/**
 * Contagens usadas pela Trilha de Sucesso: os KPIs núcleo do dashboard +
 * módulos "bônus" de alto uso que não fazem parte da cadeia obrigatória do PGR.
 */
export type OnboardingCounts = DashboardKpis & {
  epiCatalogItems: number;
  serviceOrders: number;
};

export type OnboardingGroup = "essential" | "bonus";

export type OnboardingStep = {
  key: keyof OnboardingCounts;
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
};

/**
 * Passos de primeiros-passos. O "concluído" é DERIVADO dos dados reais do
 * tenant (não há flag persistida): o passo está feito quando a contagem
 * correspondente é > 0. `href` carrega `?onboarding=1` para a página de
 * destino saber que deve exibir as `tips` como instrução (ver `OnboardingTip`)
 * — não basta levar o usuário até lá sem explicar o quê fazer.
 *
 * `essential` é a cadeia núcleo do PGR (empresa→funcionário→GES→risco→PGR) —
 * só ela conta para `percent`/`allDone`/o badge do tutorial. `bonus` cobre
 * módulos de alto uso fora dessa cadeia (estoque de EPI, ordem de serviço);
 * aparecem como "opcionais" e não bloqueiam a conclusão da trilha.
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
        text: "Uma empresa pode ter várias unidades de obra (obras, filiais). Cadastre-as em Unidades de obra antes de montar o GES.",
      },
    ],
    href: "/companies/new?onboarding=1",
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
        text: "GES e função são opcionais aqui. Depois de montar o GES (próximo passo), volte ao funcionário para vinculá-los.",
        optional: ["employees.gesId", "employees.jobRoleId"],
      },
    ],
    href: "/employees/new?onboarding=1",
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
        text: "O formulário do GES não cria unidade de obra: se a empresa ainda não tiver uma, cadastre-a antes em Unidades de obra.",
      },
      {
        text: "Um GES agrupa funções que compartilham o mesmo tipo de exposição a risco. Depois de salvar, abra a edição do GES para associar as funções e a quantidade de trabalhadores expostos.",
      },
    ],
    href: "/ges/new?onboarding=1",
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
        text: "Depois de criar o risco, abra o detalhe dele e use “Medidas de controle”.",
      },
    ],
    href: "/risks/new?onboarding=1",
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

export type OnboardingStepView = OnboardingStep & { done: boolean };

export type OnboardingProgress = {
  /** Cadeia núcleo do PGR — determina `percent`/`allDone`/o badge do tutorial. */
  steps: OnboardingStepView[];
  /** Módulos de alto uso fora da cadeia núcleo — não bloqueiam a conclusão. */
  bonusSteps: OnboardingStepView[];
  completed: number;
  total: number;
  percent: number;
  allDone: boolean;
};

export function deriveOnboardingProgress(counts: OnboardingCounts): OnboardingProgress {
  const toView = (step: OnboardingStep): OnboardingStepView => ({
    ...step,
    done: (counts[step.key] ?? 0) > 0,
  });

  const steps = ONBOARDING_STEPS.filter((s) => s.group === "essential").map(toView);
  const bonusSteps = ONBOARDING_STEPS.filter((s) => s.group === "bonus").map(toView);
  const completed = steps.filter((s) => s.done).length;
  const total = steps.length;

  return {
    steps,
    bonusSteps,
    completed,
    total,
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
    allDone: completed === total,
  };
}

/**
 * Próximo passo real da Trilha: o primeiro essencial ainda não concluído, na ordem da
 * cadeia. `null` quando todos os essenciais estão feitos.
 */
export function nextOnboardingStep(
  progress: OnboardingProgress,
): OnboardingStepView | null {
  return progress.steps.find((step) => !step.done) ?? null;
}
