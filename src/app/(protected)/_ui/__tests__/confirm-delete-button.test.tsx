import { fireEvent, render, screen } from "@testing-library/react";

import { ConfirmDeleteButton } from "../confirm-delete-button";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

function renderButton(entityName: string) {
  render(
    <ConfirmDeleteButton id="m1" entityName={entityName} deleteAction={jest.fn()} />,
  );
  fireEvent.click(screen.getByRole("button", { name: `Excluir ${entityName}` }));
}

describe("ConfirmDeleteButton — título da confirmação", () => {
  it("nome que termina em ponto não repete a pontuação antes do interrogação", () => {
    renderButton("medida de controle Usar luvas.");

    expect(
      screen.getByRole("heading", { name: "Excluir medida de controle Usar luvas?" }),
    ).toBeInTheDocument();
  });

  it("nome sem pontuação final mantém o título com interrogação", () => {
    renderButton("medida de controle Usar luvas");

    expect(
      screen.getByRole("heading", { name: "Excluir medida de controle Usar luvas?" }),
    ).toBeInTheDocument();
  });
});
