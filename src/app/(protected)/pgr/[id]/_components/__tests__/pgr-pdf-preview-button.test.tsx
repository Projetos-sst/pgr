import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { PgrPdfPreviewButton } from "../pgr-pdf-preview-button";

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

describe("PgrPdfPreviewButton", () => {
  it("baixa o PDF com o nome que a API manda", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ "Content-Disposition": 'attachment; filename="pgr-x.pdf"' }),
      blob: async () => new Blob(["%PDF"]),
    });
    URL.createObjectURL = jest.fn(() => "blob:x");
    URL.revokeObjectURL = jest.fn();
    const click = jest
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    const names: string[] = [];
    click.mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });

    render(<PgrPdfPreviewButton pgrId="pgr-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Baixar prévia (PDF)" }));

    await waitFor(() => expect(names).toEqual(["pgr-x.pdf"]));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    click.mockRestore();
  });

  it("queda no meio do download mostra a mensagem de conexão", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      headers: new Headers(),
      blob: async () => Promise.reject(new Error("aborted")),
    });

    render(<PgrPdfPreviewButton pgrId="pgr-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Baixar prévia (PDF)" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Falha de conexão ao baixar a prévia. Tente novamente.",
    );
  });

  it("503 REPORT_UNAVAILABLE mostra a mensagem em pt-BR em vez do JSON cru", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        error: { code: "REPORT_UNAVAILABLE", message: "REPORT_UNAVAILABLE" },
      }),
    });

    render(<PgrPdfPreviewButton pgrId="pgr-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Baixar prévia (PDF)" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A geração de PDF está indisponível no momento. Baixe o DOCX ou tente de novo mais tarde.",
    );
    expect(screen.queryByText("REPORT_UNAVAILABLE")).not.toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith("/api/v1/pgr/pgr-1/docx?format=pdf");
  });

  it("falha de rede mostra a mensagem de conexão", async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error("offline"));

    render(<PgrPdfPreviewButton pgrId="pgr-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Baixar prévia (PDF)" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Falha de conexão ao baixar a prévia. Tente novamente.",
    );
  });
});
