/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import Forbidden from "@/app/forbidden";
import Unauthorized from "@/app/unauthorized";
import { NoTenantContextError } from "@/shared/auth/errors";
import { requireTenantContext } from "@/shared/auth/require-tenant-context";

jest.mock("@/shared/auth/require-tenant-context", () => ({
  requireTenantContext: jest.fn(),
}));

const session = (role: string) => ({
  userId: "user_1",
  tenantId: "tenant_1",
  plan: "free" as const,
  role,
});

describe("Páginas de erro padrão (401/403)", () => {
  it("Unauthorized: H1 + link 'Entrar' apontando para /sign-in, sem PII/stack", () => {
    const { container } = render(<Unauthorized />);
    expect(
      screen.getByRole("heading", { level: 1, name: /autenticado/i }),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Entrar/i });
    expect(link).toHaveAttribute("href", "/sign-in");
    expect(container.textContent).not.toMatch(/stack|error|userId|email/i);
  });

  it("Forbidden (escritório): H1 + link 'Voltar' apontando para /dashboard", async () => {
    jest.mocked(requireTenantContext).mockResolvedValue(session("owner"));
    const { container } = render(await Forbidden());
    expect(
      screen.getByRole("heading", { level: 1, name: /permissão/i }),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Voltar/i });
    expect(link).toHaveAttribute("href", "/dashboard");
    expect(container.textContent).not.toMatch(/stack|error|userId|email/i);
  });

  // F8 · P8 (G-02): o `/dashboard` também é proibido para o client — o 403 o manda ao início.
  it("Forbidden (client): leva a /welcome, nunca ao painel", async () => {
    jest.mocked(requireTenantContext).mockResolvedValue(session("client"));
    render(await Forbidden());
    expect(screen.getByRole("link", { name: "Ir para o início" })).toHaveAttribute(
      "href",
      "/welcome",
    );
    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).not.toContain("/dashboard");
  });

  it("Forbidden sem organização: texto neutro para /welcome", async () => {
    jest.mocked(requireTenantContext).mockRejectedValue(new NoTenantContextError());
    render(await Forbidden());
    expect(screen.getByRole("link", { name: "Ir para o início" })).toHaveAttribute(
      "href",
      "/welcome",
    );
  });
});
