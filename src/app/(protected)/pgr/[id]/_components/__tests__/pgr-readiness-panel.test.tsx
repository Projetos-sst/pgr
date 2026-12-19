import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import type { PgrReadinessReport } from "@/shared/domains/pgr/pgr-readiness";

import { PgrReadinessPanel } from "../pgr-readiness-panel";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));

const readyReport: PgrReadinessReport = {
  ready: true,
  issues: [],
  blockingCount: 0,
  warningCount: 0,
  notice: "Conferência de preenchimento.",
  sourceSha256: "abc123",
};

const originalFetch = global.fetch;

function mockFailedResponse(status: number, body: unknown) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: false,
    status,
    json: async () => body,
  });
}

function renderReadyPanel() {
  render(<PgrReadinessPanel pgrId="pgr-1" report={readyReport} primaryAction="issue" />);
  fireEvent.click(screen.getByRole("button", { name: "Gerar DOCX conferido" }));
}

afterEach(() => {
  global.fetch = originalFetch;
});

describe("PgrReadinessPanel — falha ao gerar", () => {
  it("503 REPORT_UNAVAILABLE mostra a mensagem em pt-BR, nunca o código cru", async () => {
    mockFailedResponse(503, {
      error: { code: "REPORT_UNAVAILABLE", message: "REPORT_UNAVAILABLE" },
    });

    renderReadyPanel();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A geração de PDF está indisponível no momento. Baixe o DOCX ou tente de novo mais tarde.",
    );
    expect(screen.queryByText("REPORT_UNAVAILABLE")).not.toBeInTheDocument();
  });

  it("erro sem código conhecido mostra a mensagem padrão, nunca a mensagem crua da API", async () => {
    mockFailedResponse(500, {
      error: { code: "INTERNAL", message: "INTERNAL" },
    });

    renderReadyPanel();

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Não foi possível gerar o documento.",
      ),
    );
    expect(screen.queryByText("INTERNAL")).not.toBeInTheDocument();
  });
});

describe("PgrReadinessPanel — lista de pendências", () => {
  const report: PgrReadinessReport = {
    ready: false,
    issues: [
      {
        code: "plan_incomplete",
        severity: "blocking",
        message: "Confira as medidas e os campos pendentes do plano de ação.",
        context: "Carpintaria — Ruído contínuo durante o corte de madeira.",
        href: "/risks/r1/control-measures?returnTo=x",
        linkLabel: "Completar medidas",
      },
    ],
    blockingCount: 1,
    warningCount: 0,
    notice: "Conferência de preenchimento.",
    sourceSha256: "abc123",
  };

  it("o contexto da pendência não fica com '.:' quando a descrição termina em ponto", () => {
    render(<PgrReadinessPanel pgrId="pgr-1" report={report} primaryAction="issue" />);

    expect(
      screen.getByText("Carpintaria — Ruído contínuo durante o corte de madeira"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/madeira\.:/)).not.toBeInTheDocument();
  });

  it("o link diz o que resolve a pendência", () => {
    render(<PgrReadinessPanel pgrId="pgr-1" report={report} primaryAction="issue" />);

    expect(screen.getByRole("link", { name: "Completar medidas" })).toHaveAttribute(
      "href",
      "/risks/r1/control-measures?returnTo=x",
    );
  });
});
