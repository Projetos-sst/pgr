import { render, screen } from "@testing-library/react";

import { QueueEmptyState } from "../queue-empty-state";

const GES_ID = "33333333-3333-4333-8333-333333333333";

describe("QueueEmptyState", () => {
  it("sem gravação recente mostra Nada a analisar e os links", () => {
    render(<QueueEmptyState gesId={GES_ID} finished={false} />);

    expect(screen.getByText("Nada a analisar")).toBeInTheDocument();
    expect(
      screen.getByText("Os riscos deste GES já têm análise e medidas."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voltar ao GES" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit`,
    );
    expect(screen.getByRole("link", { name: "Ver riscos do GES" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit#riscos`,
    );
  });

  it("depois de gravar o último mostra o fim do fluxo", () => {
    render(<QueueEmptyState gesId={GES_ID} finished />);

    expect(screen.getByText("Riscos do GES analisados")).toBeInTheDocument();
    expect(
      screen.getByText("O que você confirmou já está no inventário do GES."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver riscos do GES" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit#riscos`,
    );
    expect(screen.getByRole("link", { name: "Voltar ao GES" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit`,
    );
    expect(screen.queryByText("Nada a analisar")).not.toBeInTheDocument();
  });

  it("vindo do PGR, o fim leva de volta ao PGR e os links do GES mantêm a volta", () => {
    const back = "/pgr/44444444-4444-4444-8444-444444444444?tab=ges";
    const keep = `returnTo=${encodeURIComponent(back)}`;
    render(<QueueEmptyState gesId={GES_ID} finished returnTo={back} />);

    expect(screen.getByRole("link", { name: "Voltar ao PGR" })).toHaveAttribute(
      "href",
      back,
    );
    expect(screen.getByRole("link", { name: "Ver riscos do GES" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit?${keep}#riscos`,
    );
  });
});
