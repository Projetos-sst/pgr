import { render, screen } from "@testing-library/react";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/shared/server/actions/esocial/events", () => ({
  getEventAction: jest.fn(),
}));

import EsocialDetalhePage from "@/app/(protected)/esocial/detail/[id]/page";
import { getEventAction } from "@/shared/server/actions/esocial/events";

const event = (overrides: Record<string, unknown> = {}) => ({
  ok: true,
  data: {
    id: "ev-1",
    eventType: "S-2220",
    status: "draft",
    payload: "<eSocial>fictício</eSocial>",
    governmentResponse: null,
    protocolNumber: null,
    stale: false,
    staleReasons: [],
    ...overrides,
  },
});

const renderPage = async () =>
  render(await EsocialDetalhePage({ params: Promise.resolve({ id: "ev-1" }) }));

describe("/esocial/detail/[id] (NOB-110, auditoria C-08)", () => {
  it("S-2220 desatualizado: aviso com os motivos antes do XML", async () => {
    (getEventAction as jest.Mock).mockResolvedValue(
      event({
        stale: true,
        staleReasons: [
          {
            code: "exam.changed_after_generation",
            message: "Os dados do S-2220 mudaram depois da geração do rascunho.",
          },
        ],
      }),
    );
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Rascunho desatualizado — gere o S-2220 novamente a partir do ASO assinado.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("mudaram depois da geração");
  });

  it("revisão F12R: registro antigo mostra 'Registro do sistema' honesto, sem 'Retorno do governo'", async () => {
    (getEventAction as jest.Mock).mockResolvedValue(
      event({
        status: "accepted",
        protocolNumber: "PROT-0123",
        governmentResponse: "Evento aceito pelo eSocial.",
      }),
    );
    await renderPage();
    expect(
      screen.getByText("Status: Registro anterior: não houve transmissão"),
    ).toBeInTheDocument();
    expect(screen.getByText("Registro do sistema:")).toBeInTheDocument();
    expect(
      screen.getByText("Registro anterior: não houve transmissão ao eSocial."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Retorno do governo/)).toBeNull();
    expect(screen.queryByText(/aceito pelo eSocial/)).toBeNull();
  });

  it("revisão F12R: simulação mostra o selo e o texto rotulado", async () => {
    (getEventAction as jest.Mock).mockResolvedValue(
      event({
        status: "accepted",
        protocolNumber: "SIMULADO-abc",
        governmentResponse: "Simulação local: nenhum evento foi transmitido ao eSocial.",
      }),
    );
    await renderPage();
    expect(screen.getByText("Status: Simulação")).toBeInTheDocument();
    expect(
      screen.getByText("Simulação local: nenhum evento foi transmitido ao eSocial."),
    ).toBeInTheDocument();
  });

  it("em dia: sem aviso; sem acesso (404): notFound", async () => {
    (getEventAction as jest.Mock).mockResolvedValue(event());
    await renderPage();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("<eSocial>fictício</eSocial>")).toBeInTheDocument();
    (getEventAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "NOT_FOUND", message: "Não encontrado." },
    });
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
