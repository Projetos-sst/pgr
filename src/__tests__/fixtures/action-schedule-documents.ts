/**
 * Fixtures puras dos documentos do cronograma anual (NOB-110, F5b): PDF de acompanhamento, PCMSO
 * conteúdo v8 e anexo do relatório analítico v6. Dados 100 % fictícios, marcados "EXEMPLO"; nada
 * lido do banco. Usadas pelos unitários e por `scripts/medicine/render-action-schedule-samples.ts`.
 *
 * O cenário do ciclo é descrito em meses relativos ao mês inicial (m0 = mês inicial), para o mesmo
 * roteiro servir a um ciclo de março (PDF e PCMSO) e aos dois ciclos de julho do anexo do relatório.
 */
import {
  addMonthKey,
  type ActionInput,
  type CycleInput,
  type CycleStatus,
  type EventInput,
  type ScheduleFacts,
  type TargetInput,
} from "@/shared/domains/medicine/action-schedule";
import type {
  PcmsoActionCycleSource,
  PcmsoCompositionInput,
} from "@/shared/domains/medicine/pcmso-composition";

export const DOC_SAMPLE_MARK = "EXEMPLO";

/** Entrada do PCMSO (prévia) de uma empresa fictícia, data-base em março de 2027. */
export function samplePcmsoInput(
  over: Partial<PcmsoCompositionInput> = {},
): PcmsoCompositionInput {
  const plan = {
    id: "plan-exemplo",
    version: 3,
    approvedAt: "2027-02-10T12:00:00.000Z",
    approvedByName: "Dra. EXEMPLO Coordenadora",
    items: [
      {
        exposureGroup: "GES 01 Produção (EXEMPLO)",
        jobRole: "Operador (EXEMPLO)",
        gesId: "ges-1",
        procedureCode: "0295",
        otherDescription: null,
        decision: "kept" as const,
        periodicity: "Anual",
        origin: "suggested" as const,
        examTypes: ["admissional", "periodic", "return_to_work", "dismissal"] as const,
        periodicityMonths: 12,
        clinicName: "Clínica EXEMPLO",
      },
      {
        exposureGroup: "GES 01 Produção (EXEMPLO)",
        jobRole: "Operador (EXEMPLO)",
        gesId: "ges-1",
        procedureCode: "0281",
        otherDescription: null,
        decision: "kept" as const,
        periodicity: "Anual",
        origin: "suggested" as const,
        examTypes: ["admissional", "periodic"] as const,
        periodicityMonths: 12,
        clinicName: "Clínica EXEMPLO",
      },
    ],
  };
  return {
    cycleStart: "2027-03-01",
    company: {
      razaoSocial: "Metalúrgica EXEMPLO Ltda.",
      cnpj: "00000000000000",
      cnae: "2511-0",
      mainActivity: "Fabricação de estruturas metálicas (EXEMPLO)",
      riskGrade: 3,
      activeEmployees: 6,
    },
    coordinator: {
      name: "Dra. EXEMPLO Coordenadora",
      crm: "00000",
      registrationUf: "XX",
      rqe: "000",
      rqeExceptionReason: null,
      startsOn: "2027-01-01",
    },
    riskSources: [
      {
        id: "src-1",
        kind: "internal",
        origin: "PGR interno",
        title: "PGR EXEMPLO",
        version: "Revisão 1",
        validatedRisks: 1,
        lastValidatedOn: "2027-01-20",
      },
    ],
    risks: [
      {
        exposureGroup: "GES 01 Produção (EXEMPLO)",
        jobRole: "Operador (EXEMPLO)",
        description: "Ruído contínuo (EXEMPLO)",
        agentType: "physical",
        possibleInjuries: "Perda auditiva induzida por ruído",
      },
    ],
    plan: {
      ...plan,
      items: plan.items.map((i) => ({ ...i, examTypes: [...i.examTypes] })),
    },
    scheduleSources: {
      companyId: "company-exemplo",
      today: "2027-02-20",
      employees: [
        {
          id: "emp-01",
          name: "Trabalhador EXEMPLO Um",
          status: "active",
          gesId: "ges-1",
          gesName: "GES 01 Produção (EXEMPLO)",
          jobRoleTitle: "Operador (EXEMPLO)",
          admissionDate: "2024-04-10",
        },
        {
          id: "emp-02",
          name: "Trabalhador EXEMPLO Dois",
          status: "active",
          gesId: "ges-1",
          gesName: "GES 01 Produção (EXEMPLO)",
          jobRoleTitle: "Operador (EXEMPLO)",
          admissionDate: "2025-06-02",
        },
      ],
      examsByEmployee: {
        // F6a: o exame é o admissional na empresa (só ele tira a linha do admissional).
        "emp-01": [
          {
            performedAt: "2026-04-12",
            companyId: "company-exemplo",
            examType: "admissional" as const,
          },
        ],
        "emp-02": [
          {
            performedAt: "2026-06-20",
            companyId: "company-exemplo",
            examType: "admissional" as const,
          },
        ],
      },
      proceduresByEmployee: {
        "emp-01": [
          {
            procedureCode: "0281",
            otherDescription: null,
            performedAt: "2026-04-12",
            companyId: "company-exemplo",
          },
        ],
      },
    },
    examiners: [{ name: "Dr. EXEMPLO Examinador", registration: "CRM 00000/XX" }],
    interpretationCriteria: [],
    analyticalReport: {
      id: "report-exemplo",
      version: 1,
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
      contentSha256: "b".repeat(64),
      finalizedOn: "2027-01-25",
    },
    healthCampaigns: [
      {
        catalogCode: null,
        theme: "Campanha EXEMPLO de saúde auditiva",
        periodStart: "2027-05-01",
        periodEnd: "2027-05-31",
        targetAudience: "Todos os trabalhadores (EXEMPLO)",
        responsibleName: "Equipe EXEMPLO",
        status: "planned",
      },
    ],
    identification: {
      nomeFantasia: "Metalúrgica EXEMPLO",
      phone: null,
      address: {
        street: "Rua EXEMPLO",
        number: "100",
        complement: null,
        district: "Centro",
        city: "Cidade EXEMPLO",
        state: "XX",
        zipCode: "00000000",
      },
    },
    structure: {
      workUnits: [
        {
          name: "Unidade EXEMPLO",
          type: null,
          status: "active",
          city: null,
          state: null,
        },
      ],
      ges: [
        {
          id: "ges-1",
          name: "GES 01 Produção (EXEMPLO)",
          workUnitName: "Unidade EXEMPLO",
        },
      ],
      gesJobRoles: [
        {
          gesId: "ges-1",
          jobRoleTitle: "Operador (EXEMPLO)",
          workerCount: 2,
          workSchedule: "44 h semanais",
        },
      ],
    },
    signedRevisions: [],
    pendingSections: [],
    ...over,
  };
}

// ── Cenário do ciclo (meses relativos ao mês inicial) ──────────────────────

export type CycleScenario = {
  cycle: CycleInput;
  actions: ActionInput[];
  events: EventInput[];
  targets: TargetInput[];
  facts: ScheduleFacts;
  basis: { factsBefore: string; activeOn: string } | null;
  /** Data de referência sugerida: dia 15 do 8º mês do ciclo. */
  asOf: string;
};

/**
 * Ciclo multissetorial fictício (desenho §10, amostra 2), com mês inicial livre (`AAAA-MM`). Na
 * referência (dia 15 do 8º mês), os números esperados são (prova manual, usada nos testes e na
 * inspeção das amostras):
 * - I1 = 66,7 % (4 ÷ 6): slots originais até o mês 8 = 7, menos 1 cancelado (inspeção);
 * - I2 = 50,0 % (3 ÷ 6): revisão do PCMSO, imunização e educativa do mês 3 no mês;
 * - I3 = 66,7 % (4 ÷ 6): a ação acrescentada (mês 9) ainda não entra;
 * - I4 = 66,7 % (2 ÷ 3) com 1 meta de desligado à parte; I5 = 50,0 % (1 ÷ 2);
 * - I6 = 100,0 % (1 ÷ 1); I7 = 100,0 % (2 ÷ 2); I8 = 1; I9 = 1 reprogramação, 1 mês;
 * - pendências: 1 atraso sem justificativa, 1 com justificativa, 2 metas de exame vencidas;
 * - realizados não programados: 2 clínicos (admissionais), 0 complementares.
 */
export function cycleScenario(
  startMonth: string,
  options: { status?: CycleStatus; cycleId?: string } = {},
): CycleScenario {
  const status = options.status ?? "baselined";
  const id = options.cycleId ?? `cycle-${startMonth}`;
  const m = (k: number) => `${addMonthKey(startMonth, k)}-01`;
  const d = (k: number, day: number) =>
    `${addMonthKey(startMonth, k)}-${String(day).padStart(2, "0")}`;
  let n = 0;
  const action = (over: Partial<ActionInput>): ActionInput => {
    n += 1;
    return {
      id: `${id}-a${n}`,
      itemNumber: n,
      category: "other",
      sourceKind: "manual",
      examType: null,
      examScope: null,
      healthCampaignId: null,
      what: "EXEMPLO",
      who: "Equipe EXEMPLO",
      how: "EXEMPLO",
      where: "Unidade EXEMPLO",
      why: "EXEMPLO",
      responsibleUserId: null,
      plannedMonths: [],
      addedAfterBaseline: false,
      notes: null,
      ...over,
    };
  };
  const review = action({
    category: "pcmso_review",
    sourceKind: "pcmso_signature",
    what: "Revisão anual do PCMSO (EXEMPLO)",
    who: "Médica coordenadora EXEMPLO",
    how: "Revisão e assinatura do documento",
    why: "NR-7 7.5.1: revisão do programa",
    plannedMonths: [m(0)],
  });
  const clinical = action({
    category: "occupational_exams",
    sourceKind: "nominal_exams",
    examType: "periodic",
    examScope: "clinical",
    what: "Exames clínicos periódicos (EXEMPLO)",
    who: "Clínica EXEMPLO",
    how: "Agendamento pelo RH",
    why: "NR-7 7.5.8",
  });
  const complementary = action({
    category: "complementary_exams",
    sourceKind: "nominal_exams",
    examType: "periodic",
    examScope: "complementary",
    what: "Audiometrias periódicas (EXEMPLO)",
    who: "Clínica EXEMPLO",
    how: "Agendamento pelo RH",
    why: "NR-7 7.5.8; Anexo I",
  });
  const onDemand = (["admissional", "return_to_work", "dismissal"] as const).map((t) =>
    action({
      category: "occupational_exams",
      sourceKind: "on_demand_exams",
      examType: t,
      what: `Exames ${t === "admissional" ? "admissionais" : t === "dismissal" ? "demissionais" : "de retorno ao trabalho"} (EXEMPLO)`,
      who: "Clínica EXEMPLO",
      how: "Sob demanda",
      why: "NR-7 7.5.9 a 7.5.11",
    }),
  );
  const campaign = action({
    category: "campaign",
    sourceKind: "health_campaign",
    healthCampaignId: `${id}-camp1`,
    what: "Campanha EXEMPLO de saúde auditiva",
    who: "SESMT EXEMPLO",
    how: "Palestra e material",
    why: "Prevenção de perda auditiva",
    plannedMonths: [m(2)],
  });
  const immunization = action({
    category: "immunization",
    sourceKind: "health_campaign",
    healthCampaignId: `${id}-camp2`,
    what: "Vacinação contra influenza (EXEMPLO)",
    who: "Unidade de saúde EXEMPLO",
    how: "Vacinação no local",
    why: "Campanha anual",
    plannedMonths: [m(1)],
  });
  const educational = action({
    category: "educational",
    what: "Palestras de ergonomia (EXEMPLO)",
    who: "Fisioterapeuta EXEMPLO",
    how: "Palestra de 30 minutos",
    why: "Ação educativa (NR-7 7.3.2 l)",
    plannedMonths: [m(2), m(6)],
  });
  const inspection = action({
    category: "inspection",
    what: "Visita ao setor de solda (EXEMPLO)",
    who: "Médica coordenadora EXEMPLO",
    how: "Visita técnica",
    why: "Conhecer os riscos do setor",
    plannedMonths: [m(5)],
  });
  const other = action({
    category: "other",
    what: "Revisão do kit de primeiros socorros (EXEMPLO)",
    who: "Enfermagem EXEMPLO",
    how: "Conferência do kit",
    why: "Primeiros socorros (NR-7)",
    plannedMonths: [m(4)],
  });
  const report = action({
    category: "analytical_report",
    sourceKind: "analytical_report_finalized",
    what: "Elaboração do relatório analítico (EXEMPLO)",
    who: "Médica coordenadora EXEMPLO",
    how: "Relatório no sistema",
    why: "NR-7 7.6.2",
    plannedMonths: [m(10)],
  });
  const presentation = action({
    category: "report_presentation",
    sourceKind: "analytical_report_presented",
    what: "Apresentação do relatório à CIPA (EXEMPLO)",
    who: "Médica coordenadora EXEMPLO",
    how: "Reunião da CIPA",
    why: "NR-7 7.6.5",
    plannedMonths: [m(11)],
  });
  const added = action({
    category: "educational",
    what: "Ação educativa acrescentada (EXEMPLO)",
    who: "SESMT EXEMPLO",
    how: "Palestra",
    why: "Demanda da CIPA",
    plannedMonths: [m(8)],
    addedAfterBaseline: status !== "draft",
  });
  const actions = [
    review,
    clinical,
    complementary,
    ...onDemand,
    campaign,
    immunization,
    educational,
    inspection,
    other,
    report,
    presentation,
    added,
  ];
  let e = 0;
  const event = (over: Partial<EventInput> & Pick<EventInput, "kind">): EventInput => {
    e += 1;
    return {
      id: `${id}-e${String(e).padStart(3, "0")}`,
      actionId: null,
      slotMonth: null,
      fromMonth: null,
      toMonth: null,
      performedOn: null,
      evidenceReference: null,
      reason: null,
      voidsId: null,
      recordedBy: "user-exemplo",
      recordedAt: `${d(0, 1)}T12:00:${String(e).padStart(2, "0")}.000Z`,
      ...over,
    };
  };
  const events: EventInput[] =
    status === "draft"
      ? []
      : [
          event({ kind: "baselined" }),
          event({
            kind: "rescheduled",
            actionId: campaign.id,
            slotMonth: m(2),
            fromMonth: m(2),
            toMonth: m(3),
            reason: "Fornecedor EXEMPLO remarcou o material da campanha.",
          }),
          event({
            kind: "performed",
            actionId: educational.id,
            slotMonth: m(2),
            performedOn: d(2, 12),
            evidenceReference: "Lista de presença EXEMPLO nº 12",
          }),
          event({
            kind: "cancelled",
            actionId: inspection.id,
            slotMonth: m(5),
            reason: "Setor EXEMPLO desativado; visita sem objeto.",
          }),
          event({
            kind: "justified",
            actionId: other.id,
            slotMonth: m(4),
            reason: "Kit EXEMPLO em reposição pelo fornecedor.",
          }),
          event({ kind: "action_added", actionId: added.id }),
        ];
  let t = 0;
  const target = (over: Partial<TargetInput>): TargetInput => {
    t += 1;
    return {
      id: `${id}-t${t}`,
      actionId: clinical.id,
      employeeId: "emp-01",
      examType: "periodic",
      procedureCode: "0295",
      otherDescription: null,
      occurrence: 0,
      dueMonth: m(1),
      basis: "last_exam",
      basisDate: d(-11, 12),
      carriedOver: false,
      ...over,
    };
  };
  const targets: TargetInput[] =
    status === "draft"
      ? []
      : [
          target({ employeeId: "emp-01", dueMonth: m(1), basisDate: d(-11, 12) }),
          target({ employeeId: "emp-02", dueMonth: m(3), basisDate: d(-9, 5) }),
          target({ employeeId: "emp-03", dueMonth: m(6), basisDate: d(-6, 2) }),
          target({ employeeId: "emp-04", dueMonth: m(9), basisDate: d(-3, 8) }),
          target({ employeeId: "emp-06", dueMonth: m(5), basisDate: d(-7, 3) }),
          target({
            employeeId: "emp-05",
            dueMonth: m(-1),
            basisDate: d(-13, 10),
            carriedOver: true,
          }),
          target({
            actionId: complementary.id,
            employeeId: "emp-01",
            procedureCode: "0281",
            dueMonth: m(1),
            basisDate: d(-11, 12),
          }),
          target({
            actionId: complementary.id,
            employeeId: "emp-02",
            procedureCode: "0281",
            dueMonth: m(3),
            basisDate: d(-9, 5),
          }),
        ];
  const facts: ScheduleFacts = {
    exams: [
      { employeeId: "emp-01", examType: "periodic", performedAt: d(1, 12) },
      { employeeId: "emp-02", examType: "periodic", performedAt: d(4, 5) },
      { employeeId: "emp-05", examType: "periodic", performedAt: d(0, 20) },
      { employeeId: "emp-07", examType: "admissional", performedAt: d(2, 3) },
      { employeeId: "emp-08", examType: "admissional", performedAt: d(5, 9) },
      { employeeId: "emp-04", examType: "return_to_work", performedAt: d(4, 20) },
      { employeeId: "emp-06", examType: "dismissal", performedAt: d(2, 14) },
    ],
    procedures: [
      {
        employeeId: "emp-01",
        procedureCode: "0281",
        otherDescription: null,
        performedAt: d(1, 12),
      },
    ],
    campaigns: [
      {
        id: `${id}-camp1`,
        theme: "Saúde auditiva EXEMPLO",
        status: "done",
        performedOn: d(3, 18),
      },
      {
        id: `${id}-camp2`,
        theme: "Influenza EXEMPLO",
        status: "done",
        performedOn: d(1, 22),
      },
    ],
    pcmsoSignatures: [
      { signedOn: d(0, 10), replaces: true, changeKind: "clinical_revision" },
    ],
    pcmsoPreviews: [{ generatedOn: d(0, 5) }],
    reportFinalizations: [],
    reportPresentations: [],
    reportPreviews: [],
    employees: [
      ...["emp-01", "emp-02", "emp-03", "emp-04", "emp-05", "emp-07", "emp-08"].map(
        (eid) => ({ id: eid, status: "active", dismissalDate: null }),
      ),
      { id: "emp-06", status: "dismissed", dismissalDate: d(2, 15) },
    ],
  };
  return {
    cycle: {
      id,
      startMonth: m(0),
      endMonth: m(11),
      status,
      baselinedAt: status === "draft" ? null : `${d(-1, 25)}T14:00:00.000Z`,
      closedAt: null,
      baselineSha256: status === "draft" ? null : "e".repeat(64),
    },
    actions,
    events,
    targets,
    facts,
    basis: status === "draft" ? null : { factsBefore: d(-1, 26), activeOn: d(-1, 25) },
    asOf: d(7, 15),
  };
}

/** Fonte do PCMSO v8 a partir do cenário (só o que a composição recebe; sem fatos). */
export function pcmsoCycleSource(scenario: CycleScenario): PcmsoActionCycleSource {
  return {
    cycle: scenario.cycle,
    actions: scenario.actions,
    events: scenario.events,
    targets: scenario.targets,
    basis: scenario.basis,
    asOf: `${scenario.cycle.startMonth.slice(0, 7)}-01`,
  };
}
