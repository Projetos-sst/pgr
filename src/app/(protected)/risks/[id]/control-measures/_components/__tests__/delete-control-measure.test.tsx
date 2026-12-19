import { fireEvent, render, screen } from "@testing-library/react";

import { DeleteControlMeasure } from "../delete-control-measure";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  deleteControlMeasureAction: jest.fn(),
}));

describe("DeleteControlMeasure — descrição com resumo", () => {
  it("resumo que termina em ponto não deixa ponto duplicado dentro das aspas", () => {
    render(<DeleteControlMeasure riskId="r1" id="m1" summary="Usar luvas nitrílicas." />);
    fireEvent.click(screen.getByRole("button", { name: "Excluir medida de controle" }));

    expect(
      screen.getByText(/Remove a medida “Usar luvas nitrílicas”\. As outras medidas/),
    ).toBeInTheDocument();
  });
});
