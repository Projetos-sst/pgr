import { fireEvent, render, screen, within } from "@testing-library/react";

import { groupHrefs } from "@/app/(protected)/_components/nav-config";
import { NavMenu } from "@/app/(protected)/_components/nav-menu";

jest.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
}));

function hrefsIn(container: HTMLElement): string[] {
  return within(container)
    .getAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "");
}

describe("NavMenu (NOB-172)", () => {
  it("no desktop, abre Gestão de Segurança e leva EPI e treinamentos às rotas certas", () => {
    render(<NavMenu role="owner" />);
    const desktop = screen.getByRole("navigation");

    fireEvent.click(within(desktop).getByRole("button", { name: /Gestão de Segurança/ }));
    fireEvent.click(within(desktop).getByRole("button", { name: /^EPI/ }));

    expect(hrefsIn(desktop)).toEqual(
      expect.arrayContaining([
        "/service-orders",
        "/epi-catalog",
        "/epi-stock",
        "/epi-returns",
      ]),
    );

    fireEvent.click(within(desktop).getByRole("button", { name: /^Treinamentos/ }));

    expect(hrefsIn(desktop)).toEqual(
      expect.arrayContaining([
        "/training-catalog",
        "/training-compliance",
        "/training-expiry",
      ]),
    );
  });

  it("no desktop, o Cadastro não lista mais EPI, treinamentos nem incidentes", () => {
    render(<NavMenu role="owner" />);
    const desktop = screen.getByRole("navigation");

    fireEvent.click(within(desktop).getByRole("button", { name: /Cadastro/ }));

    const hrefs = hrefsIn(desktop);
    expect(hrefs).toEqual(expect.arrayContaining(["/companies", "/employees"]));
    expect(hrefs).not.toContain("/epi-catalog");
    expect(hrefs).not.toContain("/training-catalog");
    expect(hrefs).not.toContain("/incidents");
  });

  it("no celular, a gaveta leva a todos os destinos de Segurança e de Medicina", () => {
    render(<NavMenu role="owner" />);

    fireEvent.click(screen.getByRole("button", { name: "Abrir Menu de Navegação" }));
    const drawer = document.getElementById("nav-mobile-panel");
    expect(drawer).not.toBeNull();
    if (!drawer) return;
    fireEvent.click(within(drawer).getByRole("button", { name: /Gestão de Segurança/ }));
    fireEvent.click(within(drawer).getByRole("button", { name: /Medicina do Trabalho/ }));

    expect(hrefsIn(drawer)).toEqual(
      expect.arrayContaining([
        ...groupHrefs("Gestão de Segurança"),
        ...groupHrefs("Medicina do Trabalho"),
      ]),
    );
  });

  it("só com a área de Saúde, o menu não oferece Gestão de Segurança (NOB-175)", () => {
    render(<NavMenu role="collaborator" areas={["health"]} />);
    const desktop = screen.getByRole("navigation");

    expect(
      within(desktop).queryByRole("button", { name: /Gestão de Segurança/ }),
    ).toBeNull();
    fireEvent.click(
      within(desktop).getByRole("button", { name: /Medicina do Trabalho/ }),
    );
    expect(hrefsIn(desktop)).toEqual(
      expect.arrayContaining(["/health-exams", "/incidents"]),
    );

    fireEvent.click(screen.getByRole("button", { name: "Abrir Menu de Navegação" }));
    expect(screen.queryAllByRole("button", { name: /Gestão de Segurança/ })).toEqual([]);
  });

  it("só com a área de Segurança, o menu não oferece Medicina do Trabalho (NOB-175)", () => {
    render(<NavMenu role="collaborator" areas={["safety"]} />);
    const desktop = screen.getByRole("navigation");

    expect(
      within(desktop).queryByRole("button", { name: /Medicina do Trabalho/ }),
    ).toBeNull();
    expect(
      within(desktop).getByRole("button", { name: /Gestão de Segurança/ }),
    ).toBeTruthy();
  });
});

describe("NavMenu — ponto de quebra do cabeçalho", () => {
  it("o menu horizontal só aparece a partir de 1440 px e a gaveta some nesse ponto", () => {
    render(<NavMenu role="owner" />);

    const desktop = screen.getByRole("navigation");
    expect(desktop).toHaveClass("hidden", "min-[1440px]:flex");

    const toggle = screen.getByRole("button", { name: "Abrir Menu de Navegação" });
    expect(toggle.parentElement).toHaveClass("min-[1440px]:hidden");

    fireEvent.click(toggle);
    const drawer = document.getElementById("nav-mobile-panel");
    expect(drawer).toHaveClass("min-[1440px]:hidden");
    expect(drawer?.previousElementSibling).toHaveClass("min-[1440px]:hidden");
  });

  it("não sobra o ponto de quebra xl no menu", () => {
    const { container } = render(<NavMenu role="owner" />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Menu de Navegação" }));
    const html =
      container.outerHTML +
      (document.getElementById("nav-mobile-panel")?.outerHTML ?? "");
    expect(html).not.toMatch(/(^|[\s"])xl:(flex|hidden)/);
  });
});

describe("NavMenu por papel (F8 · P8, G-01/G-03)", () => {
  it("no desktop, o client vê só o início e as duas telas que ele abre", () => {
    render(<NavMenu role="client" areas={["safety", "health"]} />);
    const desktop = screen.getByRole("navigation");

    expect(within(desktop).queryByRole("link", { name: "Dashboard" })).toBeNull();
    expect(within(desktop).getByRole("link", { name: "Boas-vindas" })).toHaveAttribute(
      "href",
      "/welcome",
    );
    expect(within(desktop).queryByRole("button", { name: /Cadastro/ })).toBeNull();
    expect(
      within(desktop).queryByRole("button", { name: /Gestão de Segurança/ }),
    ).toBeNull();

    fireEvent.click(
      within(desktop).getByRole("button", { name: /Medicina do Trabalho/ }),
    );
    expect(hrefsIn(desktop)).toEqual([
      "/welcome",
      "/risk-authorizations",
      "/professional-identity",
    ]);
  });

  it("no celular, a gaveta do client não tem a Trilha nem as Pendências", () => {
    render(<NavMenu role="client" areas={["safety", "health"]} />);

    fireEvent.click(screen.getByRole("button", { name: "Abrir Menu de Navegação" }));
    const drawer = document.getElementById("nav-mobile-panel");
    expect(drawer).not.toBeNull();
    if (!drawer) return;

    const hrefs = hrefsIn(drawer);
    expect(hrefs).not.toContain("/getting-started");
    expect(hrefs).not.toContain("/pending-items");
    expect(hrefs).not.toContain("/dashboard");
  });

  it("no celular, a gaveta do escritório mantém a Trilha e as Pendências", () => {
    render(<NavMenu role="collaborator" areas={["safety"]} />);

    fireEvent.click(screen.getByRole("button", { name: "Abrir Menu de Navegação" }));
    const drawer = document.getElementById("nav-mobile-panel");
    expect(drawer).not.toBeNull();
    if (!drawer) return;

    expect(hrefsIn(drawer)).toEqual(
      expect.arrayContaining(["/getting-started", "/pending-items", "/dashboard"]),
    );
  });
});
