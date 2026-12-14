/**
 * Situação derivada do slot (NOB-110, F5a §4.6): cada situação, mês corrente não é atraso,
 * atraso com e sem justificativa, fontes automáticas (campanha, PCMSO assinado, relatório) e
 * sob demanda sem data. Dados fictícios.
 */
import {
  aggregateStatus,
  buildActionScheduleView,
  scheduleActionCreateSchema,
  scheduleEventInputSchema,
  slotStatus,
} from "@/shared/domains/medicine/action-schedule";
import {
  SAMPLE_CYCLE,
  sampleAction,
  sampleEvent,
  sampleFacts,
} from "../../../fixtures/action-schedule-samples";

const base = {
  original: "2027-05",
  current: "2027-05",
  realizedMonth: null,
  cancelled: false,
  justified: false,
  inProgress: false,
  refMonth: "2027-05",
};

describe("situação do slot", () => {
  it("mês corrente é 'no mês', nunca atraso; futuro é programado", () => {
    expect(slotStatus(base)).toBe("due");
    expect(slotStatus({ ...base, refMonth: "2027-04" })).toBe("planned");
  });

  it("atraso só depois que o mês termina, com e sem justificativa", () => {
    expect(slotStatus({ ...base, refMonth: "2027-06" })).toBe("overdue_unjustified");
    expect(slotStatus({ ...base, refMonth: "2027-06", justified: true })).toBe(
      "overdue_justified",
    );
  });

  it("realizado no mês original, no reprogramado, com atraso e antecipado", () => {
    expect(slotStatus({ ...base, realizedMonth: "2027-05" })).toBe("done_on_time");
    expect(slotStatus({ ...base, current: "2027-06", realizedMonth: "2027-06" })).toBe(
      "done_rescheduled",
    );
    expect(slotStatus({ ...base, realizedMonth: "2027-07" })).toBe("done_late");
    expect(slotStatus({ ...base, realizedMonth: "2027-04" })).toBe("done_early");
  });

  it("cancelado e em andamento", () => {
    expect(slotStatus({ ...base, cancelled: true, refMonth: "2027-08" })).toBe(
      "cancelled",
    );
    expect(slotStatus({ ...base, inProgress: true, refMonth: "2027-08" })).toBe(
      "in_progress",
    );
  });

  it("realização dentro da janela da campanha conta no mês do slot", () => {
    expect(
      slotStatus({
        ...base,
        original: "2027-06",
        current: "2027-06",
        realizedMonth: "2027-05",
        window: { from: "2027-05", to: "2027-06" },
      }),
    ).toBe("done_on_time");
  });

  it("linha: atraso vem antes; tudo cancelado = cancelado; sem slot = a definir", () => {
    expect(aggregateStatus(["done_on_time", "overdue_unjustified", "planned"])).toBe(
      "overdue_unjustified",
    );
    expect(aggregateStatus(["cancelled", "cancelled"])).toBe("cancelled");
    expect(aggregateStatus(["done_late", "done_on_time"])).toBe("done_late");
    expect(aggregateStatus([])).toBe("to_define");
  });
});

describe("situação na visão do ciclo", () => {
  it("manual: realização registrada; justificativa; cancelamento da ação inteira", () => {
    const done = sampleAction({ plannedMonths: ["2027-04-01"] });
    const late = sampleAction({ plannedMonths: ["2027-04-01"] });
    const cancelled = sampleAction({ plannedMonths: ["2027-04-01", "2027-09-01"] });
    const toDefine = sampleAction({ plannedMonths: [] });
    const view = buildActionScheduleView({
      cycle: SAMPLE_CYCLE,
      actions: [done, late, cancelled, toDefine],
      events: [
        sampleEvent(done.id, {
          kind: "performed",
          slotMonth: "2027-04-01",
          performedOn: "2027-04-20",
          evidenceReference: "Ata EXEMPLO 12/2027",
        }),
        sampleEvent(late.id, {
          kind: "justified",
          slotMonth: "2027-04-01",
          reason: "Palestrante indisponível (EXEMPLO)",
        }),
        sampleEvent(cancelled.id, {
          kind: "cancelled",
          reason: "Ação substituída (EXEMPLO)",
        }),
      ],
      targets: [],
      facts: sampleFacts(),
      asOf: "2027-06-01",
    });
    const status = Object.fromEntries(view.rows.map((r) => [r.actionId, r.status]));
    expect(status[done.id]).toBe("done_on_time");
    expect(status[late.id]).toBe("overdue_justified");
    expect(status[cancelled.id]).toBe("cancelled");
    expect(status[toDefine.id]).toBe("to_define");
    expect(view.rows.find((r) => r.actionId === done.id)!.evidence).toEqual([
      "Ata EXEMPLO 12/2027",
    ]);
    expect(view.warnings.join(" ")).toContain("a definir");
  });

  it("fontes automáticas: campanha concluída, PCMSO assinado, relatório em andamento", () => {
    const campaign = sampleAction({
      category: "campaign",
      sourceKind: "health_campaign",
      healthCampaignId: "camp-1",
      plannedMonths: ["2027-05-01", "2027-06-01"],
    });
    const pcmso = sampleAction({
      category: "pcmso_review",
      sourceKind: "pcmso_signature",
      plannedMonths: ["2027-04-01"],
    });
    const report = sampleAction({
      category: "analytical_report",
      sourceKind: "analytical_report_finalized",
      plannedMonths: ["2027-05-01"],
    });
    const view = buildActionScheduleView({
      cycle: SAMPLE_CYCLE,
      actions: [campaign, pcmso, report],
      events: [],
      targets: [],
      facts: sampleFacts({
        campaigns: [
          { id: "camp-1", theme: "EXEMPLO", status: "done", performedOn: "2027-05-10" },
        ],
        pcmsoSignatures: [{ signedOn: "2027-05-03", replaces: false, changeKind: null }],
        reportPreviews: [{ generatedOn: "2027-05-20" }],
      }),
      asOf: "2027-07-01",
    });
    const byId = Object.fromEntries(view.rows.map((r) => [r.actionId, r]));
    expect(byId[campaign.id].slots.map((s) => s.status)).toEqual([
      "done_on_time",
      "done_on_time",
    ]);
    expect(byId[pcmso.id].status).toBe("done_late");
    expect(byId[report.id].status).toBe("in_progress");
  });

  it("campanha concluída fora do período do ciclo não realiza o slot (nem antes do início nem depois do fim)", () => {
    const campaign = (performedOn: string) =>
      sampleAction({
        category: "campaign",
        sourceKind: "health_campaign",
        healthCampaignId: `camp-${performedOn}`,
        plannedMonths: ["2027-03-01", "2028-02-01"],
      });
    const before = campaign("2027-02-15");
    const after = campaign("2028-03-10");
    const view = buildActionScheduleView({
      cycle: SAMPLE_CYCLE,
      actions: [before, after],
      events: [],
      targets: [],
      facts: sampleFacts({
        campaigns: [
          {
            id: "camp-2027-02-15",
            theme: "EXEMPLO",
            status: "done",
            performedOn: "2027-02-15",
          },
          {
            id: "camp-2028-03-10",
            theme: "EXEMPLO",
            status: "done",
            performedOn: "2028-03-10",
          },
        ],
      }),
      asOf: "2028-06-01",
    });
    for (const a of [before, after]) {
      const row = view.rows.find((r) => r.actionId === a.id)!;
      // Ciclo encerrado (asOf depois de fev/2028): o último mês também terminou; nenhum slot é
      // realizado pela campanha fora do ciclo, e os dois ficam vencidos (nunca "a vencer").
      expect(row.slots.map((s) => s.status)).toEqual([
        "overdue_unjustified",
        "overdue_unjustified",
      ]);
      expect(row.slots.every((s) => s.realizedOn == null)).toBe(true);
    }
  });

  it("último mês do ciclo: 'a vencer' durante o mês, vencido depois do fim do ciclo", () => {
    const last = sampleAction({ plannedMonths: ["2028-02-01"] });
    const at = (asOf: string) =>
      buildActionScheduleView({
        cycle: SAMPLE_CYCLE,
        actions: [last],
        events: [],
        targets: [],
        facts: sampleFacts(),
        asOf,
      });
    expect(at("2028-02-15").rows[0].slots[0].status).toBe("due");
    const ended = at("2028-04-10");
    expect(ended.rows[0].slots[0].status).toBe("overdue_unjustified");
    // O mês de referência dos rótulos continua limitado ao ciclo.
    expect(ended.refMonth).toBe("2028-02");
  });

  it("sob demanda: sem mês e só contagem por mês", () => {
    const demand = sampleAction({
      category: "occupational_exams",
      sourceKind: "on_demand_exams",
      examType: "dismissal",
      plannedMonths: [],
    });
    const view = buildActionScheduleView({
      cycle: SAMPLE_CYCLE,
      actions: [demand],
      events: [],
      targets: [],
      facts: sampleFacts({
        exams: [
          { employeeId: "e1", examType: "dismissal", performedAt: "2027-04-02" },
          { employeeId: "e2", examType: "dismissal", performedAt: "2027-04-28" },
          { employeeId: "e3", examType: "dismissal", performedAt: "2027-02-28" },
        ],
      }),
      asOf: "2027-06-01",
    });
    const row = view.rows[0];
    expect(row.status).toBe("on_demand");
    expect(row.whenOriginal).toBe("Sob demanda");
    expect(row.cells.find((c) => c.month === "2027-04")!.realized).toBe("2");
    expect(row.cells.every((c) => c.programmed === "")).toBe(true);
    expect(row.realizedText).toContain("não se aplica percentual");
  });
});

describe("validação da ação e dos eventos", () => {
  const fiveW = {
    what: "O quê",
    who: "Quem",
    how: "Como",
    where: "Onde",
    why: "Por quê",
  };
  it("sob demanda nunca tem mês; fonte precisa valer para a categoria", () => {
    expect(
      scheduleActionCreateSchema.safeParse({
        ...fiveW,
        category: "occupational_exams",
        sourceKind: "on_demand_exams",
        examType: "return_to_work",
        plannedMonths: ["2027-05"],
      }).success,
    ).toBe(false);
    expect(
      scheduleActionCreateSchema.safeParse({
        ...fiveW,
        category: "educational",
        sourceKind: "pcmso_signature",
      }).success,
    ).toBe(false);
    expect(
      scheduleActionCreateSchema.parse({
        ...fiveW,
        category: "inspection",
        sourceKind: "manual",
        plannedMonths: ["2027-05"],
      }).plannedMonths,
    ).toEqual(["2027-05"]);
  });

  it("realização exige evidência; reprogramação exige motivo", () => {
    expect(
      scheduleEventInputSchema.safeParse({
        kind: "performed",
        slotMonth: "2027-05",
        performedOn: "2027-05-10",
      }).success,
    ).toBe(false);
    expect(
      scheduleEventInputSchema.safeParse({
        kind: "rescheduled",
        slotMonth: "2027-05",
        toMonth: "2027-06",
        reason: "curto",
      }).success,
    ).toBe(false);
  });
});
