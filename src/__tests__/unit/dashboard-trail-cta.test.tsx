/**
 * F8 · P1 (G-35): o dashboard zerado aponta para a Trilha de Sucesso; com dados, o
 * convite some; a falha de leitura vira alerta com "Tentar novamente" (erro ≠ zero).
 * Dados fictícios.
 */
import { render, screen, within } from "@testing-library/react";

import { DashboardClientWrapper } from "@/app/(protected)/dashboard/_components/dashboard-client-wrapper";
import {
  fillActionPlansByLevel,
  fillRisksByAgentType,
  isDashboardEmpty,
  type DashboardKpis,
  type DashboardSummary,
} from "@/shared/domains/platform/dashboard";

const ZERO_KPIS: DashboardKpis = {
  companies: 0,
  employees: 0,
  workUnits: 0,
  ges: 0,
  risks: 0,
  pgrs: 0,
};

function summary(kpis: Partial<DashboardKpis> = {}): DashboardSummary {
  return {
    kpis: { ...ZERO_KPIS, ...kpis },
    employeesBreakdown: { active: 0, inactive: 0 },
    risksByAgentType: fillRisksByAgentType([]),
    actionPlansByLevel: fillActionPlansByLevel([]),
    pending: {
      pgrsExpired: 0,
      controlsOverdue: 0,
      episLowStock: 0,
      episPendingReturn: 0,
      trainingsExpired: 0,
      trainingsDueSoon: 0,
      episCaExpired: 0,
      episCaDueSoon: 0,
    },
  };
}

describe("isDashboardEmpty", () => {
  it("todos os KPIs núcleo em 0 → vazio; qualquer um > 0 → não", () => {
    expect(isDashboardEmpty(ZERO_KPIS)).toBe(true);
    expect(isDashboardEmpty({ ...ZERO_KPIS, workUnits: 1 })).toBe(false);
  });
});

describe("DashboardClientWrapper", () => {
  it("organização zerada → convite para a Trilha de Sucesso", () => {
    render(
      <DashboardClientWrapper
        orgName="Escritório Fictício"
        result={{ ok: true, data: summary() }}
      />,
    );

    const cta = screen.getByRole("region", {
      name: "Ainda não há cadastros para mostrar aqui",
    });
    expect(
      within(cta).getByRole("link", { name: "Abrir a Trilha de Sucesso →" }),
    ).toHaveAttribute("href", "/getting-started");
  });

  it("com cadastros → sem o convite", () => {
    render(
      <DashboardClientWrapper
        orgName="Escritório Fictício"
        result={{ ok: true, data: summary({ companies: 1 }) }}
      />,
    );

    expect(screen.queryByRole("link", { name: /Trilha de Sucesso/ })).toBeNull();
  });

  it("falha de leitura → alerta com Tentar novamente, sem convite nem KPIs", () => {
    render(
      <DashboardClientWrapper
        orgName="Escritório Fictício"
        result={{ ok: false, error: { code: "INTERNAL", message: "falha" } }}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(
      within(alert).getByText("Não foi possível carregar os indicadores"),
    ).toBeInTheDocument();
    expect(within(alert).getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
    expect(screen.queryByRole("link", { name: /Trilha de Sucesso/ })).toBeNull();
  });
});
