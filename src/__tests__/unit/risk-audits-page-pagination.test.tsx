/**
 * Resíduo F7 — `/risk-audits`: o kanban lia as 100 primeiras auditorias e cortava o resto sem
 * aviso. Agora cada coluna é paginada no servidor (status + página), com o total real no
 * cabeçalho e navegação. Escritório fictício com 130 auditorias aguardando análise.
 */
import { render, screen, within } from "@testing-library/react";

const mockList = jest.fn();
jest.mock("@/shared/server/actions/safety/risk-audits", () => ({
  listRiskAuditsAction: (input: unknown) => mockList(input),
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(async () => ({ role: "owner" })),
}));
jest.mock("@/app/(protected)/risk-audits/_components/create-risk-audit", () => ({
  CreateRiskAudit: () => null,
}));
jest.mock("@/app/(protected)/risk-audits/_components/risk-audit-transition", () => ({
  RiskAuditTransition: () => null,
}));

import RiskAuditsPage from "@/app/(protected)/risk-audits/page";

const TOTALS: Record<string, number> = {
  awaiting_analysis: 130,
  planning_actions: 3,
  completed: 0,
};

/** Servidor fictício: `status` filtra, `page`/`pageSize` paginam. */
function serverList({
  status,
  page,
  pageSize,
}: {
  status: string;
  page: number;
  pageSize: number;
}) {
  const total = TOTALS[status];
  const start = (page - 1) * pageSize;
  const rows = Array.from(
    { length: Math.max(0, Math.min(pageSize, total - start)) },
    (_, i) => ({
      id: `${status}-${start + i + 1}`,
      status,
      statusLabel: status,
      origin: {
        type: "risk",
        id: `r${start + i + 1}`,
        title: `Risco ${start + i + 1}`,
        company: null,
        removed: false,
      },
      planCount: 0,
      startedAt: null,
      completedAt: null,
      createdAt: "2026-07-01T00:00:00Z",
    }),
  );
  return Promise.resolve({ ok: true, data: { rows, total } });
}

describe("/risk-audits — colunas paginadas no servidor", () => {
  beforeEach(() => mockList.mockReset().mockImplementation(serverList));

  it("130 auditorias: total real no cabeçalho, 'Mostrando 1–25 de 130' e próxima página", async () => {
    render(await RiskAuditsPage({ searchParams: Promise.resolve({}) }));
    expect(mockList).toHaveBeenCalledWith({
      status: "awaiting_analysis",
      page: 1,
      pageSize: 25,
    });
    expect(screen.getByText("(130)")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: /Páginas de/ });
    expect(nav.textContent).toContain("Mostrando 1–25 de 130");
    expect(within(nav).getByRole("link", { name: "Próximas" }).getAttribute("href")).toBe(
      "/risk-audits?awaiting_analysis=2",
    );
    // Coluna pequena: sem paginação.
    expect(screen.getAllByRole("navigation", { name: /Páginas de/ })).toHaveLength(1);
  });

  it("a última página alcança a 130ª auditoria (antes: cortada nas 100 primeiras)", async () => {
    render(
      await RiskAuditsPage({
        searchParams: Promise.resolve({ awaiting_analysis: "6", planning_actions: "1" }),
      }),
    );
    expect(mockList).toHaveBeenCalledWith({
      status: "awaiting_analysis",
      page: 6,
      pageSize: 25,
    });
    expect(screen.getByText("Risco 130")).toBeTruthy();
    expect(screen.queryByText("Risco 100")).toBeNull();
    const nav = screen.getByRole("navigation", { name: /Páginas de/ });
    expect(nav.textContent).toContain("Mostrando 126–130 de 130");
    expect(within(nav).queryByRole("link", { name: "Próximas" })).toBeNull();
    expect(
      within(nav).getByRole("link", { name: "Anteriores" }).getAttribute("href"),
    ).toBe("/risk-audits?awaiting_analysis=5");
  });

  it("página além da última: não mostra '151–30 de 130', oferece a última página", async () => {
    render(
      await RiskAuditsPage({
        searchParams: Promise.resolve({ awaiting_analysis: "7" }),
      }),
    );
    const nav = screen.getByRole("navigation", { name: /Páginas de/ });
    expect(nav.textContent).not.toMatch(/Mostrando/);
    expect(nav.textContent).toContain(
      "Página 7 não existe; a coluna tem 130 auditoria(s).",
    );
    expect(
      within(nav)
        .getByRole("link", { name: "Ir para a última página" })
        .getAttribute("href"),
    ).toBe("/risk-audits?awaiting_analysis=6");
  });

  it("falha em qualquer coluna → estado de erro, nunca colunas '(0)'", async () => {
    mockList.mockImplementation((input: { status: string }) =>
      input.status === "completed"
        ? Promise.resolve({ ok: false, error: { code: "INTERNAL", message: "x" } })
        : serverList(input as never),
    );
    render(await RiskAuditsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/Não foi possível carregar as auditorias/)).toBeTruthy();
    expect(screen.queryByText("(130)")).toBeNull();
  });
});
