import { render, screen } from "@testing-library/react";

import { GesVersionNotice } from "@/app/(protected)/ges/_components/ges-version-notice";

describe("aviso de nova versão do GES", () => {
  it("diz em quantos rascunhos a nova versão entrou e que os emitidos seguem com a anterior", () => {
    render(<GesVersionNotice replacedInPgrs="2" />);

    expect(
      screen.getByText(
        "Nova versão do GES criada e colocada no lugar da anterior em 2 PGRs em rascunho. Os PGRs emitidos continuam com a versão anterior. Agora exclua o risco na lista de riscos desta versão.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Ir para os riscos desta versão" }),
    ).toHaveAttribute("href", "#riscos");
  });

  it("no singular e sem rascunho", () => {
    const { rerender } = render(<GesVersionNotice replacedInPgrs="1" />);
    expect(screen.getByText(/em 1 PGR em rascunho\./)).toBeInTheDocument();

    rerender(<GesVersionNotice replacedInPgrs="x" />);
    expect(
      screen.getByText(
        "Nova versão do GES criada. Nenhum PGR em rascunho usava a versão anterior, e os PGRs emitidos continuam com ela. Agora exclua o risco na lista de riscos desta versão.",
      ),
    ).toBeInTheDocument();
  });
});
