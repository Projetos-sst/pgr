import { fireEvent, render, screen } from "@testing-library/react";

import { UserProfilePill } from "@/app/(protected)/_components/user-profile-pill";

jest.mock("@clerk/nextjs", () => ({
  useUser: () => ({ user: { firstName: "Ana", lastName: "Souza", imageUrl: null } }),
  useClerk: () => ({ signOut: jest.fn() }),
}));

function openMenu(role: string) {
  render(<UserProfilePill role={role} />);
  fireEvent.click(screen.getByRole("button", { name: "Abrir Menu de Perfil" }));
}

function menuHrefs(): string[] {
  return screen.queryAllByRole("link").map((link) => link.getAttribute("href") ?? "");
}

describe("menu do avatar por papel (F8 · P8)", () => {
  it("mostra o papel da sessão, não um rótulo fixo", () => {
    openMenu("collaborator");

    expect(screen.getByText("Colaborador")).toBeInTheDocument();
    expect(screen.queryByText(/ADMINISTRADOR/)).toBeNull();
  });

  it("leva a Equipe para /team e chama a cobrança de 'Plano e cobrança' (G-29, G-31)", () => {
    openMenu("owner");

    expect(screen.getByText("Administrador")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Equipe" })).toHaveAttribute("href", "/team");
    expect(screen.getByRole("link", { name: "Plano e cobrança" })).toHaveAttribute(
      "href",
      "/plans",
    );
    expect(menuHrefs()).not.toContain("/profile?tab=team");
    expect(screen.queryByText("Assinatura")).toBeNull();
  });

  it("para o client, só o nome, o papel e Sair (G-03)", () => {
    openMenu("client");

    expect(screen.getByText("Cliente")).toBeInTheDocument();
    expect(menuHrefs()).toEqual([]);
    expect(screen.getByRole("button", { name: "Sair" })).toBeInTheDocument();
  });
});
