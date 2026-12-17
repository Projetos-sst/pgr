import { render, screen } from "@testing-library/react";

import { ForbiddenView } from "@/app/_components/forbidden-view";

describe("403 por papel (F8 · P8, G-02)", () => {
  it("client: explica que a tela é do escritório e leva a /welcome, nunca ao painel", () => {
    render(<ForbiddenView role="client" />);

    expect(
      screen.getByRole("heading", { level: 1, name: /equipe do escritório/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir para o início" })).toHaveAttribute(
      "href",
      "/welcome",
    );
    expect(screen.getByRole("link", { name: "Autorizações de riscos" })).toHaveAttribute(
      "href",
      "/risk-authorizations",
    );
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).not.toContain("/dashboard");
  });

  // Revisão da P8 (P2-2): o item "Minha identidade profissional" aparece para todo client
  // (sem leitura extra no layout), então o 403 não pode prometer que ele "acompanha" uma
  // identidade que talvez não exista.
  it("client: texto neutro, sem prometer identidade profissional", () => {
    const { container } = render(<ForbiddenView role="client" />);

    expect(container.textContent).not.toMatch(/identidade profissional/i);
  });

  it.each(["owner", "collaborator"])("%s: volta ao painel e diz a quem pedir", (role) => {
    render(<ForbiddenView role={role} />);

    expect(
      screen.getByRole("heading", { level: 1, name: /permissão/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/administrador do escritório/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voltar ao painel" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
  });

  it("sem papel conhecido: leva a /welcome", () => {
    const { container } = render(<ForbiddenView role={null} />);

    expect(screen.getByRole("link", { name: "Ir para o início" })).toHaveAttribute(
      "href",
      "/welcome",
    );
    expect(container.textContent).not.toMatch(/stack|error|userId|email/i);
  });
});
