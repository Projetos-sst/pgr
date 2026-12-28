import { render, screen } from "@testing-library/react";

import { GesCopiedNotice } from "../ges-copied-notice";

const MESSAGE =
  "GES copiado. Avalie os riscos e informe responsável e prazo das medidas.";

describe("GesCopiedNotice", () => {
  it("mostra o aviso de GES copiado", () => {
    render(<GesCopiedNotice />);

    expect(screen.getByRole("status")).toHaveTextContent(MESSAGE);
    expect(
      screen.queryByText(/não foi copiado|não foram copiados/),
    ).not.toBeInTheDocument();
  });

  it("informa quantos EPIs não foram", () => {
    render(<GesCopiedNotice skippedEpis="3" />);

    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
    expect(screen.getByText(/3 EPIs não foram copiados/)).toBeInTheDocument();
  });

  it("usa o singular para um EPI", () => {
    render(<GesCopiedNotice skippedEpis="1" />);

    expect(screen.getByText(/1 EPI não foi copiado/)).toBeInTheDocument();
  });

  it.each(["0", "-2", "1.5", "abc", ""])("ignora o valor inválido %p", (value) => {
    render(<GesCopiedNotice skippedEpis={value} />);

    expect(
      screen.queryByText(/não foi copiado|não foram copiados/),
    ).not.toBeInTheDocument();
  });
});
