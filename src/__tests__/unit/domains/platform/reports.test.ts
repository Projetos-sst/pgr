import {
  REPORT_TYPES,
  buildEsocialEventsHtml,
  buildOnboardingManualHtml,
  buildOrgSummaryHtml,
  findReportType,
} from "@/shared/domains/platform/reports";
import type { DashboardSummary } from "@/shared/domains/platform/dashboard";
import { toEventListItem, type EventListItem } from "@/shared/domains/esocial/events";

const summary: DashboardSummary = {
  kpis: { companies: 3, employees: 12, workUnits: 2, ges: 4, risks: 7, pgrs: 1 },
  employeesBreakdown: { active: 10, inactive: 2 },
  risksByAgentType: [],
  actionPlansByLevel: [],
  pending: {
    pgrsExpired: 1,
    controlsOverdue: 0,
    episLowStock: 2,
    episPendingReturn: 0,
    trainingsExpired: 0,
    trainingsDueSoon: 5,
    episCaExpired: 0,
    episCaDueSoon: 0,
  },
  pendingUnverified: false,
};

describe("registro de relatórios", () => {
  it("expõe o resumo da organização como disponível", () => {
    expect(findReportType("organization-summary")?.available).toBe(true);
  });

  it("eSocial e manual de onboarding estão disponíveis (#83); tipo desconhecido → undefined", () => {
    expect(findReportType("esocial-events")?.available).toBe(true);
    expect(findReportType("onboarding-manual")?.available).toBe(true);
    expect(findReportType("nope")).toBeUndefined();
    expect(REPORT_TYPES.length).toBeGreaterThanOrEqual(3);
  });
});

// Montados pela regra única (`toEventListItem`): o rótulo vem de status + protocolo.
const esocialEvents: EventListItem[] = [
  toEventListItem({
    id: "e1",
    eventType: "S-2210",
    status: "sent",
    referenceId: "ref-1",
    employeeName: "João Silva",
    batchId: "batch-1",
    sentAt: "2026-07-10T13:00:00.000Z",
    protocolNumber: "PROT-1",
    createdAt: "2026-07-10T12:00:00.000Z",
  }),
  toEventListItem({
    id: "e2",
    eventType: "S-2240",
    status: "pending",
    referenceId: null,
    batchId: null,
    createdAt: "2026-07-11T12:00:00.000Z",
  }),
];

describe("buildEsocialEventsHtml", () => {
  it("inclui org, resumo por situação e a tabela de eventos", () => {
    const html = buildEsocialEventsHtml("Escritório A", esocialEvents, "2026-07-14");
    expect(html).toContain("Escritório A");
    expect(html).toContain("2 evento(s)");
    expect(html).toContain("S-2210 · Comunicação de Acidente (CAT)");
    expect(html).toContain("Pendente");
    expect(html).toContain("2026-07-10");
  });

  it("revisão F12R: registro do fluxo antigo nunca sai como enviado/aceito no PDF do cliente", () => {
    const accepted = toEventListItem({
      id: "e3",
      eventType: "S-2220",
      status: "accepted",
      referenceId: null,
      batchId: "batch-1",
      protocolNumber: "PROT-1",
      createdAt: "2026-07-12T12:00:00.000Z",
    });
    // Mesmo que um chamador passe o rótulo antigo, o relatório deriva o honesto.
    const html = buildEsocialEventsHtml(
      "Escritório A",
      [...esocialEvents, { ...accepted, statusLabel: "Aceito" }],
      "2026-07-14",
    );
    expect(html).toContain("<td>Registro anterior: não houve transmissão</td><td>2</td>");
    expect(html).not.toMatch(/Aceito|Enviado/);
  });

  it("renderiza empty-state quando não há eventos", () => {
    const html = buildEsocialEventsHtml("Escritório A", [], "2026-07-14");
    expect(html).toContain("Nenhum evento eSocial registrado.");
    expect(html).toContain("0 evento(s)");
  });

  it("escapa HTML do nome da organização", () => {
    const html = buildEsocialEventsHtml("<b>x</b>", [], "2026-07-14");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("&lt;b&gt;");
  });
});

describe("buildOnboardingManualHtml", () => {
  it("inclui os passos de primeiros passos", () => {
    const html = buildOnboardingManualHtml("Escritório A", "2026-07-14");
    expect(html).toContain("Manual de onboarding");
    expect(html).toContain("Cadastrar a primeira empresa");
    expect(html).toContain("Criar o documento PGR");
  });
});

describe("buildOrgSummaryHtml", () => {
  it("inclui o nome da org e os KPIs/pendências", () => {
    const html = buildOrgSummaryHtml("Escritório A", summary, "2026-07-14");
    expect(html).toContain("Escritório A");
    expect(html).toContain("Empresas");
    expect(html).toContain(">3<"); // KPI empresas
    expect(html).toContain("2026-07-14");
  });

  it("§17: pendência fora do acesso (null) sai como '—', nunca 0", () => {
    const html = buildOrgSummaryHtml(
      "Escritório A",
      { ...summary, pending: { ...summary.pending, pgrsExpired: null } },
      "2026-07-14",
    );
    expect(html).toContain("<td>—</td>");
    expect(html).not.toContain("não puderam ser verificadas");
  });

  it("§17: pendências não verificadas → o relatório explica o '—'", () => {
    const html = buildOrgSummaryHtml(
      "Escritório A",
      {
        ...summary,
        pending: { ...summary.pending, pgrsExpired: null, controlsOverdue: null },
        pendingUnverified: true,
      },
      "2026-07-14",
    );
    expect(html).toContain("não puderam ser verificadas");
    expect(html).toContain("<td>—</td>");
  });

  it("escapa HTML do nome da organização (anti-injeção no template)", () => {
    const html = buildOrgSummaryHtml("<script>x</script>", summary, "2026-07-14");
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
