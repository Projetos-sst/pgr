import { render, screen } from "@testing-library/react";

import { ControlMeasureForm } from "@/app/(protected)/risks/[id]/control-measures/_components/control-measure-form";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  searchEmployeeOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-control-measures", () => ({
  fillControlMeasureAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  createControlMeasureAction: jest.fn(),
  updateControlMeasureAction: jest.fn(),
}));

const RISK_ID = "r0000000-0000-4000-8000-000000000001";

describe("formulário de medida de controle — custo estimado", () => {
  it("mostra 1500.00 salvo como 1500,00 e sugere o formato brasileiro", () => {
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={{ applicable: true, actionCost: "1500.00" }}
      />,
    );
    const field = screen.getByLabelText(/Custo estimado/);
    expect(field).toHaveValue("1500,00");
    expect(field).toHaveAttribute("placeholder", "Ex.: 1.500,00");
  });

  it("deixa o campo vazio quando não há custo salvo", () => {
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={{ applicable: true, actionCost: null }}
      />,
    );
    expect(screen.getByLabelText(/Custo estimado/)).toHaveValue("");
  });
});
