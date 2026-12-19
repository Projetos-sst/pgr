import { downloadErrorMessage } from "@/shared/domains/pgr/pgr-download-error";

const FALLBACK = "Não foi possível gerar o documento.";

describe("downloadErrorMessage", () => {
  it("REPORT_UNAVAILABLE (serviço de PDF fora do ar) vira mensagem legível em pt-BR", () => {
    expect(
      downloadErrorMessage({ error: { code: "REPORT_UNAVAILABLE" } }, FALLBACK),
    ).toBe(
      "A geração de PDF está indisponível no momento. Baixe o DOCX ou tente de novo mais tarde.",
    );
  });

  it("código desconhecido devolve o fallback, nunca o código cru", () => {
    expect(downloadErrorMessage({ error: { code: "SOME_UNKNOWN_CODE" } }, FALLBACK)).toBe(
      FALLBACK,
    );
  });

  it("corpo sem o formato de erro da API devolve o fallback", () => {
    expect(downloadErrorMessage(undefined, FALLBACK)).toBe(FALLBACK);
    expect(downloadErrorMessage(null, FALLBACK)).toBe(FALLBACK);
    expect(downloadErrorMessage("<html>", FALLBACK)).toBe(FALLBACK);
    expect(downloadErrorMessage({ error: { code: 503 } }, FALLBACK)).toBe(FALLBACK);
  });
});
