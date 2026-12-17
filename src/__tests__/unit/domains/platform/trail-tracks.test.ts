/**
 * F8 · P4 — recortes Escritório, Empresa e Serviço da Trilha (§3.2, §3.4): derivação por
 * serviço habilitado e desabilitado, PGR em rascunho × assinado × publicado (D-1), aprovação
 * do revisor (P10a), erro isolado por serviço, área de acesso e "um fato da empresa A nunca
 * conclui etapa da B". Dados fictícios.
 */
import type { TrailFacts, TrailViewer } from "@/shared/domains/platform/success-trail";
import {
  briefTrack,
  companyTrailFacts,
  deriveCompanyTracks,
  deriveOfficeTrack,
  type CompanyTrailCounts,
  type GroupedFactRead,
  type TrailTrackView,
} from "@/shared/domains/platform/trail-tracks";

const OWNER: TrailViewer = {
  role: "owner",
  areas: ["safety", "health"],
  isOwner: true,
  linkedMedicoId: null,
  coordinatorOf: [],
};
const COLLABORATOR: TrailViewer = { ...OWNER, role: "collaborator", isOwner: false };

const A = "aaaaaaaa-0000-0000-0000-000000000001";
const B = "bbbbbbbb-0000-0000-0000-000000000002";
const PGR_A = "aaaaaaaa-0000-0000-0000-0000000000f1";

/** Cadeia do PGR completa até o rascunho com GES vinculado (antes de assinar). */
const DRAFT: Partial<CompanyTrailCounts> = {
  pgrEnabled: 1,
  workUnits: 1,
  ges: 1,
  gesWithRoles: 1,
  employees: 1,
  risks: 1,
  pgrs: 1,
  refLinkedGes: 1,
};

function facts(
  counts: Partial<CompanyTrailCounts> = {},
  failed: string[] = [],
  refs: Record<string, string | null> = { pgrId: PGR_A },
): TrailFacts {
  return { counts, failed, refs };
}

function tracks(f: TrailFacts, viewer: TrailViewer = OWNER, optional = true) {
  const [pgr, medicine] = deriveCompanyTracks(f, viewer, A, { optional });
  return { pgr: pgr!, medicine: medicine! };
}

const step = (track: TrailTrackView, key: string) =>
  track.steps.find((s) => s.key === key);
const status = (track: TrailTrackView, key: string) => step(track, key)?.status;

describe("serviço PGR desabilitado × habilitado", () => {
  it("desabilitado: só a etapa 'Habilitar o PGR', sem resumo; o administrador tem o CTA", () => {
    const { pgr } = tracks(facts({ workUnits: 3, ges: 2, pgrs: 1 }));
    expect(pgr.state).toBe("not_enabled");
    expect(pgr.steps.map((s) => s.key)).toEqual(["pgr.enable"]);
    expect(pgr.summary).toBeNull();
    expect(pgr.next).toMatchObject({
      key: "pgr.enable",
      status: "todo",
      cta: { href: `/companies/${A}/services?onboarding=1`, label: "Gerenciar serviços" },
    });
  });

  it("desabilitado, colaborador: 'Aguardando o administrador', sem CTA", () => {
    const { pgr } = tracks(facts(), COLLABORATOR);
    expect(pgr.steps[0]).toMatchObject({
      status: "waiting",
      cta: null,
      reason: "Aguardando o administrador do escritório",
    });
  });

  it("habilitado: P1–P16 na ordem do desenho, com a P10a; 'publicado' é o fim", () => {
    const { pgr } = tracks(facts({ pgrEnabled: 1 }));
    expect(pgr.state).toBe("active");
    expect(pgr.steps.map((s) => s.key)).toEqual([
      "pgr.enable",
      "pgr.work_unit",
      "pgr.ges",
      "pgr.ges_roles",
      "pgr.employees",
      "pgr.risks",
      "pgr.measures",
      "pgr.draft",
      "pgr.ges_linked",
      "pgr.approval",
      "pgr.signed",
      "pgr.published",
      "safety.action_plan",
      "safety.epi",
      "safety.service_order",
      "safety.training",
      "safety.inspection",
    ]);
    expect(pgr.next).toMatchObject({
      key: "pgr.work_unit",
      cta: { href: `/work-units/new?onboarding=1&companyId=${A}` },
    });
    // Opcionais (medidas e P12–P16) não contam no percentual (D-4).
    expect(pgr.summary).toEqual({ completed: 1, total: 10, percent: 10, allDone: false });
  });

  it("a lista (sem opcionais) deriva só as essenciais, com o mesmo resumo", () => {
    const full = tracks(facts({ pgrEnabled: 1 })).pgr;
    const list = tracks(facts({ pgrEnabled: 1 }), OWNER, false).pgr;
    expect(list.steps.every((s) => s.group === "essential")).toBe(true);
    expect(list.summary).toEqual(full.summary);
    expect(briefTrack(list)).not.toHaveProperty("steps");
  });

  it("GES antes do funcionário: o funcionário depende das funções vinculadas", () => {
    const { pgr } = tracks(facts({ pgrEnabled: 1, workUnits: 1, ges: 1 }));
    expect(step(pgr, "pgr.employees")).toMatchObject({
      status: "blocked",
      blockedBy: ["pgr.ges_roles"],
    });
    expect(status(pgr, "pgr.ges_roles")).toBe("todo");
  });
});

describe("PGR em rascunho, assinado e publicado (D-1)", () => {
  it("rascunho: P8 e P9 concluídas, P10 pendente, P11 bloqueada; a trilha não conclui", () => {
    const { pgr } = tracks(facts(DRAFT));
    expect(status(pgr, "pgr.draft")).toBe("done");
    expect(status(pgr, "pgr.ges_linked")).toBe("done");
    expect(status(pgr, "pgr.approval")).toBe("not_applicable");
    expect(step(pgr, "pgr.signed")).toMatchObject({
      status: "todo",
      cta: { href: `/pgr/${PGR_A}?tab=signature`, label: "Pedir assinatura" },
    });
    expect(status(pgr, "pgr.published")).toBe("blocked");
    expect(pgr.summary?.allDone).toBe(false);
    expect(pgr.next?.key).toBe("pgr.signed");
  });

  it("rascunho sem GES vinculado: a assinatura espera a P9 mesmo sem aprovação exigida", () => {
    const { pgr } = tracks(facts({ ...DRAFT, refLinkedGes: 0 }));
    expect(status(pgr, "pgr.ges_linked")).toBe("todo");
    expect(status(pgr, "pgr.approval")).toBe("not_applicable");
    expect(step(pgr, "pgr.signed")).toMatchObject({
      status: "blocked",
      blockedBy: ["pgr.ges_linked"],
    });
  });

  it("assinado sem publicação: fica 'Assinado' (P10), não conclui", () => {
    const { pgr } = tracks(facts({ ...DRAFT, refSigned: 1 }));
    expect(status(pgr, "pgr.signed")).toBe("done");
    expect(step(pgr, "pgr.published")).toMatchObject({
      status: "todo",
      cta: { label: "Publicar" },
    });
    expect(pgr.summary).toMatchObject({ allDone: false, completed: 9, total: 10 });
  });

  it("publicado: a trilha do PGR conclui (100%)", () => {
    const { pgr } = tracks(facts({ ...DRAFT, refSigned: 1, refPublished: 1 }));
    expect(status(pgr, "pgr.published")).toBe("done");
    expect(pgr.summary).toEqual({
      completed: 10,
      total: 10,
      percent: 100,
      allDone: true,
    });
    expect(pgr.next).toBeNull();
  });

  // Revisão P4 · P2-3: a lista de PGRs não lê `?companyId=`; o link não leva parâmetro ignorado.
  it("sem PGR de referência, o link do editor cai na lista de PGRs, sem parâmetro ignorado", () => {
    const { pgr } = tracks(facts({ ...DRAFT, refLinkedGes: 0 }, [], { pgrId: null }));
    expect(step(pgr, "pgr.ges_linked")?.cta?.href).toBe("/pgr");
  });
});

describe("P10a — aprovação do revisor", () => {
  const required = { ...DRAFT, approvalRequired: 1 };

  it("exigida, sem revisor: o administrador designa; o colaborador aguarda", () => {
    expect(step(tracks(facts(required)).pgr, "pgr.approval")).toMatchObject({
      status: "todo",
      actor: "owner",
      cta: { href: `/pgr/${PGR_A}/reviews`, label: "Designar revisor" },
    });
    expect(step(tracks(facts(required), COLLABORATOR).pgr, "pgr.approval")).toMatchObject(
      { status: "waiting", cta: null },
    );
    // A assinatura espera a aprovação.
    expect(step(tracks(facts(required)).pgr, "pgr.signed")).toMatchObject({
      status: "blocked",
      blockedBy: ["pgr.approval"],
    });
  });

  it("revisor designado: só ele tem o CTA, e só na empresa do PGR dele", () => {
    const assigned = facts({ ...required, approvalAssigned: 1 });
    const reviewer = { ...COLLABORATOR, reviewerOf: [A] };
    expect(step(tracks(assigned, reviewer).pgr, "pgr.approval")).toMatchObject({
      status: "todo",
      actor: "reviewer",
      cta: { label: "Registrar parecer" },
    });
    expect(step(tracks(assigned, OWNER).pgr, "pgr.approval")).toMatchObject({
      status: "waiting",
      reason: "Aguardando o revisor designado",
      cta: null,
    });
    const [pgrB] = deriveCompanyTracks(assigned, reviewer, B, { optional: false });
    expect(pgrB!.steps.find((s) => s.key === "pgr.approval")?.status).toBe("waiting");
  });

  it("parecer favorável conclui a P10a e libera a assinatura", () => {
    const { pgr } = tracks(
      facts({ ...required, approvalAssigned: 1, approvalApproved: 1 }),
    );
    expect(status(pgr, "pgr.approval")).toBe("done");
    expect(status(pgr, "pgr.signed")).toBe("todo");
  });

  // Revisão P4 · P1: aprovado e depois editado — o gate da assinatura recusa (`stale`).
  it("aprovação desatualizada: não conclui; o revisor dá novo parecer e a assinatura espera", () => {
    const stale = facts({
      ...required,
      approvalAssigned: 1,
      approvalDecidedApproved: 1,
      approvalStale: 1,
    });
    const owner = step(tracks(stale).pgr, "pgr.approval");
    expect(owner).toMatchObject({
      status: "waiting",
      actor: "reviewer",
      reason: "Aguardando o revisor designado",
      cta: null,
    });
    expect(owner?.description).toMatch(/Aprovação desatualizada\. Peça nova aprovação/);
    expect(step(tracks(stale).pgr, "pgr.signed")?.status).toBe("blocked");
    const reviewer = { ...COLLABORATOR, reviewerOf: [A] };
    expect(step(tracks(stale, reviewer).pgr, "pgr.approval")).toMatchObject({
      status: "todo",
      cta: { label: "Registrar novo parecer" },
    });
  });

  it("parecer favorável sem conferir a versão (lista): nunca conclui; fica 'não verificado'", () => {
    const { pgr } = tracks(
      facts({ ...required, approvalAssigned: 1, approvalDecidedApproved: 1 }, [
        "approval_version",
      ]),
    );
    expect(status(pgr, "pgr.approval")).toBe("error");
    expect(status(pgr, "pgr.signed")).toBe("error");
    expect(pgr.summary?.allDone).toBe(false);
  });

  it("a versão não conferida não importa com o PGR já assinado ou publicado", () => {
    const { pgr } = tracks(
      facts({ ...required, approvalDecidedApproved: 1, refSigned: 1, refPublished: 1 }),
    );
    expect(status(pgr, "pgr.approval")).toBe("done");
    expect(pgr.summary?.allDone).toBe(true);
  });

  // Revisão P4 · P2-2: com parecer rejeitado, quem age é o elaborador.
  it("parecer rejeitado: o elaborador corrige o PGR; o revisor aguarda", () => {
    const rejected = facts({
      ...required,
      approvalAssigned: 1,
      approvalRejected: 1,
      refHasAuthor: 1,
    });
    const author = { ...COLLABORATOR, authorOf: [A] };
    expect(step(tracks(rejected, author).pgr, "pgr.approval")).toMatchObject({
      status: "todo",
      actor: "author",
      cta: { href: `/pgr/${PGR_A}`, label: "Corrigir o PGR" },
    });
    const reviewer = { ...COLLABORATOR, reviewerOf: [A] };
    expect(step(tracks(rejected, reviewer).pgr, "pgr.approval")).toMatchObject({
      status: "waiting",
      reason: "Aguardando o elaborador do PGR",
      cta: null,
    });
  });

  it("parecer rejeitado em PGR sem elaborador registrado: a equipe do escritório corrige", () => {
    const rejected = facts({ ...required, approvalAssigned: 1, approvalRejected: 1 });
    expect(step(tracks(rejected, COLLABORATOR).pgr, "pgr.approval")).toMatchObject({
      status: "todo",
      actor: "office",
      cta: { label: "Corrigir o PGR" },
    });
  });
});

describe("erro isolado por serviço e por grupo", () => {
  it("falha na leitura do PGR: só P8–P11 em erro; cadastros e Medicina seguem", () => {
    const { pgr, medicine } = tracks(
      facts({ ...DRAFT, medicineEnabled: 1 }, ["pgr", "approval"]),
    );
    expect(pgr.state).toBe("active");
    expect(status(pgr, "pgr.ges")).toBe("done");
    expect(status(pgr, "pgr.draft")).toBe("error");
    expect(status(pgr, "pgr.published")).toBe("error");
    expect(pgr.summary?.allDone).toBe(false);
    expect(medicine.state).toBe("active");
  });

  it("falha na leitura dos serviços: os dois serviços em erro, nunca 'não habilitado'", () => {
    const { pgr, medicine } = tracks(facts(DRAFT, ["services"]));
    expect(pgr).toMatchObject({ state: "error", summary: null, next: null });
    expect(pgr.steps.map((s) => s.status)).toEqual(["error"]);
    expect(medicine.state).toBe("error");
  });

  it("§17: EPI só no catálogo deixa a etapa a fazer; associado a risco ou entregue conclui", () => {
    const onlyCatalog = tracks(facts({ ...DRAFT, epiItems: 2 })).pgr;
    expect(status(onlyCatalog, "safety.epi")).toBe("todo");
    expect(step(onlyCatalog, "safety.epi")?.cta?.href).toBe(`/risks?companyId=${A}`);
    const inUse = tracks(facts({ ...DRAFT, epiItems: 2, epiInUse: 1 })).pgr;
    expect(status(inUse, "safety.epi")).toBe("done");
  });

  it("falha nos opcionais (Segurança) não muda o resumo das essenciais", () => {
    const ok = tracks(facts(DRAFT)).pgr;
    const failed = tracks(facts(DRAFT, ["safety"])).pgr;
    expect(status(failed, "safety.epi")).toBe("error");
    expect(failed.summary).toEqual(ok.summary);
  });
});

describe("área de acesso do colaborador", () => {
  it("só Saúde: PGR fora do acesso (sem etapas), Medicina visível", () => {
    const { pgr, medicine } = tracks(facts({ ...DRAFT, medicineEnabled: 1 }), {
      ...COLLABORATOR,
      areas: ["health"],
    });
    expect(pgr).toMatchObject({ state: "restricted", steps: [], summary: null });
    expect(medicine.state).toBe("active");
  });

  it("só Segurança: Medicina fora do acesso, mesmo sem a linha do módulo", () => {
    const { pgr, medicine } = tracks(facts(DRAFT), {
      ...COLLABORATOR,
      areas: ["safety"],
    });
    expect(pgr.state).toBe("active");
    expect(medicine.state).toBe("restricted");
  });
});

describe("Medicina (F8 · M1)", () => {
  /** Medicina completa até o ASO entregue, com o PCMSO assinado há menos de 12 meses. */
  const MED_DONE: Partial<CompanyTrailCounts> = {
    medicineEnabled: 1,
    medPhysicians: 1,
    medCoordinatorsInForce: 1,
    medCoordinatorLinked: 1,
    medCoordinatorVerified: 1,
    medRiskSources: 1,
    medRiskEntries: 3,
    medRisksValidated: 2,
    medRiskAuthorizer: 1,
    medRiskProfessionals: 1,
    medPlansPrepared: 1,
    medPlansApproved: 1,
    medCriteriaMissing: 0,
    medTextsPending: 0,
    medActionCycles: 1,
    pcmsoPreviews: 1,
    pcmsoCurrentSigned: 1,
    medExams: 1,
    medAsoCurrent: 1,
    medAsoDelivered: 1,
  };
  const KEYS = [
    "med.enable",
    "med.doctors",
    "med.coordinator",
    "med.coordinator_account",
    "med.coordinator_identity",
    "med.risk_source",
    "med.risk_authorizer",
    "med.risks_validated",
    "med.pcmso_texts",
    "med.exam_plan_draft",
    "med.exam_plan_approved",
    "med.criteria",
    "med.pcmso_preview",
    "med.pcmso_signed",
    "med.first_exam",
    "med.first_aso",
    "med.delivery",
    "med.action_schedule",
    "med.analytical_report",
  ];
  const PCMSO_ONLY = [
    "med.coordinator",
    "med.coordinator_account",
    "med.coordinator_identity",
    "med.pcmso_texts",
    "med.exam_plan_draft",
    "med.exam_plan_approved",
    "med.criteria",
    "med.pcmso_preview",
    "med.pcmso_signed",
    "med.action_schedule",
    "med.analytical_report",
  ];
  const statusOf = (track: TrailTrackView) =>
    Object.fromEntries(track.steps.map((s) => [s.key, s.status]));

  it("desabilitada: só 'Habilitar a Medicina do Trabalho'", () => {
    const { medicine } = tracks(facts());
    expect(medicine).toMatchObject({ state: "not_enabled", summary: null });
    expect(medicine.steps.map((s) => s.key)).toEqual(["med.enable"]);
  });

  it("lista de empresas: só o estado do serviço, sem ler os fatos da Medicina", () => {
    const { medicine } = tracks(facts({ medicineEnabled: 1 }), OWNER, false);
    expect(medicine).toMatchObject({ state: "active", summary: null, next: null });
    expect(medicine.steps.map((s) => [s.key, s.status])).toEqual([
      ["med.enable", "done"],
    ]);
  });

  it("habilitada sem nenhum fato: trilha inteira, nada concluído além de habilitar", () => {
    const { medicine } = tracks(facts({ medicineEnabled: 1 }));
    expect(medicine.steps.map((s) => s.key)).toEqual(KEYS);
    const status = statusOf(medicine);
    expect(status["med.enable"]).toBe("done");
    expect(status["med.doctors"]).toBe("todo");
    expect(status["med.coordinator"]).toBe("blocked");
    expect(status["med.risk_source"]).toBe("todo");
    expect(status["med.risk_authorizer"]).toBe("todo");
    expect(status["med.first_exam"]).toBe("todo");
    // Relatório analítico só depois de 12 meses do primeiro PCMSO assinado.
    expect(status["med.analytical_report"]).toBe("not_applicable");
    expect(medicine.next?.key).toBe("med.doctors");
    expect(medicine.summary).toMatchObject({ completed: 1, allDone: false });
  });

  it("cadastro insuficiente não conclui: sobreposição de coordenador, plano só em rascunho, ASO sem entrega", () => {
    const { medicine } = tracks(
      facts({
        ...MED_DONE,
        medCoordinatorsInForce: 2,
        medPlansApproved: 0,
        medAsoDelivered: 0,
        pcmsoCurrentSigned: 2,
      }),
    );
    const status = statusOf(medicine);
    expect(status["med.coordinator"]).toBe("todo");
    expect(step(medicine, "med.coordinator")?.description).toMatch(
      /mais de uma designação/,
    );
    expect(status["med.exam_plan_draft"]).toBe("done");
    expect(status["med.exam_plan_approved"]).not.toBe("done");
    expect(status["med.delivery"]).toBe("todo");
    // Dois assinados vigentes (legado ambíguo): nunca "concluído".
    expect(status["med.pcmso_signed"]).not.toBe("done");
  });

  it("critérios: plano aprovado com exame sem critério não conclui", () => {
    const { medicine } = tracks(facts({ ...MED_DONE, medCriteriaMissing: 2 }));
    expect(statusOf(medicine)["med.criteria"]).toBe("waiting");
    expect(step(medicine, "med.criteria")?.waitingFor).toBe("coordinator");
  });

  it("tudo feito antes de 12 meses: essenciais concluídas, relatório não se aplica", () => {
    const { medicine } = tracks(facts(MED_DONE));
    const status = statusOf(medicine);
    for (const key of KEYS.filter((k) => k !== "med.analytical_report"))
      expect([key, status[key]]).toEqual([key, "done"]);
    expect(status["med.analytical_report"]).toBe("not_applicable");
    expect(medicine.summary?.allDone).toBe(true);
  });

  it("12 meses depois do primeiro PCMSO assinado: o relatório analítico passa a ser exigido", () => {
    const { medicine } = tracks(facts({ ...MED_DONE, medSignedOver12Months: 1 }));
    expect(step(medicine, "med.analytical_report")).toMatchObject({
      status: "waiting",
      waitingFor: "coordinator",
    });
    expect(medicine.summary?.allDone).toBe(false);
    const done = tracks(
      facts({ ...MED_DONE, medSignedOver12Months: 1, medReportsFinalized: 1 }),
    ).medicine;
    expect(done.summary?.allDone).toBe(true);
  });

  it("dispensa do PCMSO em vigor: etapas do PCMSO não se aplicam; exames, ASO e entrega seguem", () => {
    const { medicine } = tracks(
      facts({
        medicineEnabled: 1,
        medPhysicians: 1,
        medRiskSources: 1,
        medRisksValidated: 1,
        medRiskEntries: 1,
        medRiskAuthorizer: 1,
        medRiskProfessionals: 1,
        medSignedOver12Months: 1,
        pcmsoExempt: 1,
      }),
    );
    const status = statusOf(medicine);
    // A validação de riscos sustenta a própria dispensa: indicação e validação seguem exigidas.
    expect(status["med.risk_authorizer"]).toBe("done");
    for (const key of PCMSO_ONLY)
      expect([key, status[key]]).toEqual([key, "not_applicable"]);
    expect(step(medicine, "med.pcmso_signed")?.reason).toMatch(/NR-01 1\.8\.6/);
    expect(status["med.first_exam"]).toBe("todo");
    expect(status["med.first_aso"]).toBe("blocked");
    expect(medicine.next?.key).toBe("med.first_exam");
  });

  it("dispensa só declarada (sem conferência) não dispensa nada", () => {
    const { medicine } = tracks(facts({ ...MED_DONE, medExemptionDeclared: 1 }));
    expect(statusOf(medicine)["med.pcmso_signed"]).toBe("done");
  });

  it("falha na conferência da dispensa: etapas do PCMSO não verificadas, as outras seguem", () => {
    const { medicine } = tracks(facts(MED_DONE, ["exemption"]));
    const status = statusOf(medicine);
    for (const key of PCMSO_ONLY) expect([key, status[key]]).toEqual([key, "error"]);
    expect(status["med.first_aso"]).toBe("done");
    expect(status["med.risk_source"]).toBe("done");
  });

  it("falha no grupo da Medicina: nenhuma etapa vira pendente nem concluída", () => {
    const { medicine } = tracks(facts({ medicineEnabled: 1 }, ["medicine", "exemption"]));
    const status = statusOf(medicine);
    expect(status["med.enable"]).toBe("done");
    for (const key of KEYS.slice(1)) expect([key, status[key]]).toEqual([key, "error"]);
  });

  it("inexistência de riscos declarada sem risco na fonte: validar riscos não se aplica", () => {
    const { medicine } = tracks(
      facts({ ...MED_DONE, medRiskEntries: 0, medRisksValidated: 0, medRiskAbsences: 2 }),
    );
    expect(step(medicine, "med.risks_validated")).toMatchObject({
      status: "not_applicable",
    });
    // Com risco pendente na fonte, a declaração não basta.
    const pending = tracks(
      facts({ ...MED_DONE, medRiskEntries: 1, medRisksValidated: 0, medRiskAbsences: 2 }),
    ).medicine;
    expect(step(pending, "med.risks_validated")?.status).toBe("waiting");
  });

  it("atores: administrador designa; equipe aguarda o administrador e a plataforma", () => {
    const base = facts({ medicineEnabled: 1, medPhysicians: 1 });
    const owner = tracks(base).medicine;
    expect(step(owner, "med.coordinator")).toMatchObject({ status: "todo" });
    expect(step(owner, "med.coordinator")?.cta).not.toBeNull();
    const staff = tracks(base, COLLABORATOR).medicine;
    expect(step(staff, "med.coordinator")).toMatchObject({
      status: "waiting",
      waitingFor: "owner",
      cta: null,
    });
    const linked = tracks(
      facts({
        medicineEnabled: 1,
        medPhysicians: 1,
        medCoordinatorsInForce: 1,
        medCoordinatorLinked: 1,
      }),
    ).medicine;
    expect(step(linked, "med.coordinator_identity")).toMatchObject({
      status: "waiting",
      waitingFor: "platform",
      cta: null,
    });
  });

  it("autorizador de riscos: o administrador indica (CTA para a tela existente); depois, aguarda o autorizador", () => {
    const base = { medicineEnabled: 1, medRiskSources: 1, medRiskEntries: 1 };
    const owner = tracks(facts(base)).medicine;
    expect(step(owner, "med.risk_authorizer")).toMatchObject({
      status: "todo",
      actor: "owner",
      cta: { href: `/risk-authorizations/${A}` },
    });
    // Sem autorizador, validar riscos fica bloqueado pela indicação (nunca "aguardando" sem saída).
    expect(step(owner, "med.risks_validated")).toMatchObject({
      status: "blocked",
      blockedBy: ["med.risk_authorizer"],
    });
    expect(
      step(tracks(facts(base), COLLABORATOR).medicine, "med.risk_authorizer"),
    ).toMatchObject({
      status: "waiting",
      waitingFor: "owner",
      cta: null,
    });
    // Indicado, sem autorização profissional ativa: quem age é o autorizador indicado.
    const appointed = tracks(facts({ ...base, medRiskAuthorizer: 1 })).medicine;
    expect(step(appointed, "med.risk_authorizer")).toMatchObject({
      status: "waiting",
      waitingFor: "risk_authorizer",
      cta: null,
    });
    const authorized = tracks(
      facts({ ...base, medRiskAuthorizer: 1, medRiskProfessionals: 1 }),
    ).medicine;
    expect(step(authorized, "med.risk_authorizer")?.status).toBe("done");
    expect(step(authorized, "med.risks_validated")).toMatchObject({
      status: "waiting",
      waitingFor: "risk_authorizer",
    });
  });

  it("o coordenador (conta vinculada) age nas etapas dele; a equipe aguarda", () => {
    const f = facts({ ...MED_DONE, medPlansApproved: 0 });
    const coordinator: TrailViewer = { ...COLLABORATOR, coordinatorOf: [A] };
    expect(step(tracks(f, coordinator).medicine, "med.exam_plan_approved")).toMatchObject(
      {
        status: "todo",
      },
    );
    expect(
      step(tracks(f, COLLABORATOR).medicine, "med.exam_plan_approved"),
    ).toMatchObject({
      status: "waiting",
      waitingFor: "coordinator",
      cta: null,
    });
    // Coordenador de OUTRA empresa não age nesta.
    const other: TrailViewer = { ...COLLABORATOR, coordinatorOf: [B] };
    expect(step(tracks(f, other).medicine, "med.exam_plan_approved")?.status).toBe(
      "waiting",
    );
  });

  it("só Segurança: a trilha da Medicina fica fora do acesso, sem etapas", () => {
    const { medicine } = tracks(facts(MED_DONE), { ...COLLABORATOR, areas: ["safety"] });
    expect(medicine).toMatchObject({ state: "restricted", steps: [] });
  });

  it("todo CTA da Medicina leva a uma rota da empresa ou da lista filtrada por ela", () => {
    const { medicine } = tracks(facts({ medicineEnabled: 1 }));
    for (const s of medicine.steps.filter((x) => x.cta)) {
      expect(s.cta!.href).toMatch(
        new RegExp(
          `^/(companies/${A}|medicos|health-exams\\?companyId=${A}|risk-authorizations/${A}$)`,
        ),
      );
    }
  });
});

describe("um fato da empresa A nunca conclui etapa da B (princípio 2)", () => {
  const reads: GroupedFactRead[] = [
    {
      group: "services",
      ok: true,
      byCompany: new Map([
        [A, { pgrEnabled: 1 }],
        [B, { pgrEnabled: 1 }],
      ]),
    },
    { group: "registry", ok: true, byCompany: new Map([[A, DRAFT]]) },
    { group: "risks", ok: true, byCompany: new Map([[A, { risks: 2 }]]) },
    {
      group: "pgr",
      ok: true,
      byCompany: new Map([
        [A, { pgrs: 1, refLinkedGes: 1, refSigned: 1, refPublished: 1 }],
      ]),
      refs: new Map([[A, { pgrId: PGR_A }]]),
    },
  ];

  it("as leituras agrupadas só entregam à B os fatos da B", () => {
    const b = companyTrailFacts(B, reads);
    expect(b.counts).toEqual({ pgrEnabled: 1 });
    expect(b.refs).toEqual({});
    const pgrB = deriveCompanyTracks(b, OWNER, B, { optional: true })[0]!;
    expect(pgrB.steps.find((s) => s.key === "pgr.published")?.status).toBe("blocked");
    expect(pgrB.summary?.allDone).toBe(false);
    const pgrA = deriveCompanyTracks(companyTrailFacts(A, reads), OWNER, A, {
      optional: true,
    })[0]!;
    expect(pgrA.summary?.allDone).toBe(true);
  });

  it("grupo que falhou vira `failed` para todas as empresas, nunca 0", () => {
    const b = companyTrailFacts(B, [...reads, { group: "safety", ok: false }]);
    expect(b.failed).toEqual(["safety"]);
  });
});

describe("recorte Escritório", () => {
  const office = (counts: Record<string, number>, viewer: TrailViewer = OWNER) =>
    deriveOfficeTrack({ counts, failed: [] }, viewer);

  it("PGR em rascunho não é o primeiro documento", () => {
    const track = office({ companies: 1, enabledServices: 1 });
    expect(track.steps.find((s) => s.key === "first_document")?.status).toBe("todo");
    expect(track.summary?.allDone).toBe(false);
  });

  it("PGR publicado ou PCMSO assinado vigente concluem o escritório", () => {
    const docs: Record<string, number>[] = [
      { publishedPgrs: 1 },
      { currentSignedPcmsos: 1 },
    ];
    for (const doc of docs) {
      const track = office({ companies: 1, enabledServices: 1, ...doc });
      expect(track.summary).toMatchObject({ allDone: true, percent: 100 });
    }
  });

  it("equipe: opcional; no plano Free não se aplica", () => {
    const free = office({ companies: 1 });
    expect(free.steps.find((s) => s.key === "team")).toMatchObject({
      status: "not_applicable",
      reason: "Disponível no plano Pro.",
    });
    const pro = office({ companies: 1, teamAvailable: 1, members: 1 });
    expect(pro.steps.find((s) => s.key === "team")?.status).toBe("todo");
    expect(pro.summary?.total).toBe(3);
  });
});
