/**
 * Responsável técnico pré-preenchido no PGR novo (F8 · P7, U-14, D-12). Não há cadastro de
 * responsáveis: a sugestão vem dos PGRs anteriores da MESMA empresa (`listPgrAction` com
 * `companyId`, leitura já existente) e só quando há um único responsável neles. Editável;
 * nunca sobrescreve o que a pessoa digitou; falha na leitura aparece como erro. Fictício.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import {
  distinctResponsibles,
  soleResponsibleSuggestion,
} from "@/shared/domains/pgr/responsible-suggestion";

const mockListPgr = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/pgr", () => ({
  createPgrAction: jest.fn(),
  updatePgrAction: jest.fn(),
  listPgrAction: (params: unknown) => mockListPgr(params),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  listWorkUnitsAction: jest.fn().mockResolvedValue({ ok: true, data: { rows: [] } }),
}));

import { PgrForm } from "@/app/(protected)/pgr/_components/pgr-form";

const option = (id: string, razaoSocial: string) => ({
  id,
  razaoSocial,
  zipCode: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
});
const A = option("a1111111-1111-4111-8111-111111111111", "Alfa Fictícia Ltda");
const B = option("b2222222-2222-4222-8222-222222222222", "Beta Fictícia Ltda");

const row = (
  responsible: string | null,
  registrationType: "crea" | "mte" | "crm" | "not_applicable" = "crea",
  registrationNumber: string | null = "123456-SP",
) => ({ responsible, registrationType, registrationNumber });

const listed = (rows: ReturnType<typeof row>[]) => ({
  ok: true,
  data: { rows, total: rows.length },
});

const nameField = () =>
  screen.getByRole("textbox", {
    name: /Nome completo do responsável/,
  }) as HTMLInputElement;
const numberField = () =>
  screen.getByRole("textbox", { name: /Número do registro/ }) as HTMLInputElement;
const typeField = () =>
  screen.getByRole("combobox", { name: /Tipo de registro/ }) as HTMLSelectElement;

beforeEach(() => mockListPgr.mockReset());

describe("distinctResponsibles / soleResponsibleSuggestion", () => {
  it("um único responsável (mesmo nome, tipo e número, ignorando caixa e espaços)", () => {
    expect(
      soleResponsibleSuggestion([
        row("Eng. Fictício"),
        row(" eng. fictício "),
        row(null),
        row("  "),
      ]),
    ).toEqual({
      responsible: "Eng. Fictício",
      registrationType: "crea",
      registrationNumber: "123456-SP",
    });
  });

  it("dois responsáveis diferentes é ambíguo: nenhuma sugestão", () => {
    const rows = [row("Eng. Fictício"), row("Téc. Fictícia", "mte", "999")];
    expect(distinctResponsibles(rows)).toHaveLength(2);
    expect(soleResponsibleSuggestion(rows)).toBeNull();
  });

  it("mesmo nome com outro registro também é outro candidato", () => {
    expect(
      soleResponsibleSuggestion([
        row("Eng. Fictício"),
        row("Eng. Fictício", "crea", "1"),
      ]),
    ).toBeNull();
  });

  it("sem PGR com responsável: nenhuma sugestão", () => {
    expect(soleResponsibleSuggestion([])).toBeNull();
    expect(soleResponsibleSuggestion([row(null)])).toBeNull();
  });
});

describe("PgrForm × responsável técnico sugerido", () => {
  it("empresa inicial com um único responsável: campos pré-preenchidos e aviso visível", async () => {
    mockListPgr.mockResolvedValue(listed([row("Eng. Fictício"), row("Eng. Fictício")]));
    render(<PgrForm companies={[A]} initialCompanyId={A.id} />);

    await waitFor(() => expect(nameField().value).toBe("Eng. Fictício"));
    expect(mockListPgr).toHaveBeenCalledWith({ companyId: A.id, pageSize: 100 });
    expect(typeField().value).toBe("crea");
    expect(numberField().value).toBe("123456-SP");
    expect(screen.getByTestId("pgr-technician-suggestion")).toHaveTextContent(
      "sugerido a partir dos PGRs anteriores desta empresa",
    );
  });

  it("mais de um responsável: nada pré-preenchido e o motivo aparece", async () => {
    mockListPgr.mockResolvedValue(
      listed([row("Eng. Fictício"), row("Téc. Fictícia", "mte", "999")]),
    );
    render(<PgrForm companies={[A]} initialCompanyId={A.id} />);

    expect(await screen.findByTestId("pgr-technician-suggestion")).toHaveTextContent(
      "mais de um responsável técnico",
    );
    expect(nameField().value).toBe("");
    expect(typeField().value).toBe("not_applicable");
  });

  it("mais PGRs do que a página lida: não sugere (revisão Nit-2)", async () => {
    mockListPgr.mockResolvedValue({
      ok: true,
      data: { rows: [row("Eng. Fictício")], total: 150 },
    });
    render(<PgrForm companies={[A]} initialCompanyId={A.id} />);

    expect(await screen.findByTestId("pgr-technician-suggestion")).toHaveTextContent(
      "não foi possível conferir todos",
    );
    expect(nameField().value).toBe("");
  });

  it("falha na leitura aparece como erro, não como 'sem sugestão'", async () => {
    mockListPgr.mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "x" },
    });
    render(<PgrForm companies={[A]} initialCompanyId={A.id} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível consultar os PGRs anteriores",
    );
    expect(nameField().value).toBe("");
  });

  it("o que a pessoa digitou nunca é sobrescrito pela sugestão", async () => {
    let respond: (value: unknown) => void = () => {};
    mockListPgr.mockImplementation(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    );
    render(<PgrForm companies={[A]} initialCompanyId={A.id} />);
    fireEvent.change(nameField(), { target: { value: "Outro Profissional" } });

    await act(async () => {
      respond(listed([row("Eng. Fictício")]));
    });
    expect(nameField().value).toBe("Outro Profissional");
    expect(screen.queryByTestId("pgr-technician-suggestion")).toBeNull();
  });

  it("trocar de empresa troca a sugestão (nunca leva o responsável de outra empresa)", async () => {
    mockListPgr.mockImplementation(({ companyId }: { companyId: string }) =>
      Promise.resolve(listed(companyId === A.id ? [row("Eng. Fictício")] : [])),
    );
    render(<PgrForm companies={[A, B]} initialCompanyId={A.id} />);
    await waitFor(() => expect(nameField().value).toBe("Eng. Fictício"));

    fireEvent.change(screen.getByRole("combobox", { name: /^Empresa/ }), {
      target: { value: B.id },
    });
    await waitFor(() => expect(nameField().value).toBe(""));
    expect(screen.queryByTestId("pgr-technician-suggestion")).toBeNull();
  });

  it("na edição, nada é consultado: valem os dados do próprio PGR", () => {
    render(
      <PgrForm
        companies={[A]}
        pgr={{
          id: "11111111-1111-4111-8111-111111111111",
          orgId: "org_a",
          companyId: A.id,
          workUnitId: null,
          responsible: "Responsável Gravado",
          registrationType: "mte",
          registrationNumber: "42",
          publishedAt: null,
          createdBy: null,
          createdAt: new Date("2026-11-01T12:00:00Z"),
          updatedAt: new Date("2026-11-01T12:00:00Z"),
          issuedAt: "2026-11-01",
          validUntil: "2027-11-01",
        }}
      />,
    );
    expect(mockListPgr).not.toHaveBeenCalled();
    expect(nameField().value).toBe("Responsável Gravado");
    expect(typeField().value).toBe("mte");
  });
});
