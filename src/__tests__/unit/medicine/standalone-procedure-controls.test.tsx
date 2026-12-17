/**
 * NOB-110 (F2d; NR-7 7.5.19.3): telas do complementar sem exame clínico. A entrega só é oferecida
 * com o resultado disponível (o motivo aparece quando não é), o pedido de via física sempre; o
 * aviso de anexar o recibo assinado (nunca o laudo) acompanha a entrega; depois da entrega a
 * situação do resultado não é oferecida; a situação usa os rótulos do domínio. Dados fictícios.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import {
  ResultReceiptForm,
  ResultStatusForm,
  StandaloneProcedureForm,
} from "@/app/(protected)/health-exams/complementares/_components/standalone-controls";
import { StandaloneStateBadge } from "@/app/(protected)/health-exams/complementares/_components/standalone-state";
import {
  RESULT_PENDING_DELIVERY_MESSAGE,
  RESULT_RECEIPT_EVIDENCE_WARNING,
} from "@/shared/domains/medicine/standalone-procedures";
import {
  createStandaloneProcedureAction,
  recordResultReceiptAction,
  updateStandaloneProcedureAction,
} from "@/shared/server/actions/medicine/standalone-procedures";

const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
}));
// §18: o trabalhador vem da busca no servidor (Combobox), só de empresas com Medicina.
const mockSearchEmployees = jest.fn();
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  searchEmployeeOptionsAction: (...args: unknown[]) => mockSearchEmployees(...args),
}));
jest.mock("@/shared/server/actions/medicine/standalone-procedures", () => ({
  createStandaloneProcedureAction: jest.fn(),
  updateStandaloneProcedureAction: jest.fn(),
  annulStandaloneProcedureAction: jest.fn(),
  recordResultReceiptAction: jest.fn(),
  voidResultReceiptAction: jest.fn(),
  getResultReceiptEvidenceAction: jest.fn(),
}));

const PROCEDURE = "a1111111-1111-4111-8111-111111111111";
const EMPLOYEE = "b1111111-1111-4111-8111-111111111111";

function submit(label: string) {
  const button = screen.getByRole("button", { name: label }) as HTMLButtonElement;
  fireEvent.submit(button.form!);
}

function optionLabels(name: RegExp): string[] {
  const select = screen.getByRole("combobox", { name }) as HTMLSelectElement;
  return Array.from(select.options).map((o) => o.textContent ?? "");
}

beforeEach(() => jest.clearAllMocks());

describe("registro de entrega", () => {
  it("resultado pendente: entrega não oferecida, motivo visível, via física oferecida", () => {
    render(
      <ResultReceiptForm
        procedureId={PROCEDURE}
        deliveryBlockedReason={RESULT_PENDING_DELIVERY_MESSAGE}
      />,
    );
    expect(screen.getByText(RESULT_PENDING_DELIVERY_MESSAGE)).toBeInTheDocument();
    const labels = optionLabels(/O que registrar/);
    expect(labels).not.toContain("Entrega do resultado ao trabalhador");
    expect(labels).toContain("Pedido de via física pelo trabalhador");
  });

  it("resultado disponível: entrega pede quem entregou e avisa para nunca anexar o laudo", async () => {
    (recordResultReceiptAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Dados inválidos.",
        fields: { deliveredByName: "Informe o nome de quem entregou." },
      },
    });
    render(<ResultReceiptForm procedureId={PROCEDURE} deliveryBlockedReason={null} />);
    fireEvent.change(screen.getByRole("combobox", { name: /O que registrar/ }), {
      target: { value: "delivered" },
    });
    expect(screen.getByText(RESULT_RECEIPT_EVIDENCE_WARNING)).toBeInTheDocument();
    expect(optionLabels(/Quem entregou/)).toEqual(
      expect.arrayContaining(["Equipe de saúde"]),
    );
    submit("Registrar");
    await waitFor(() =>
      expect(screen.getByText("Informe o nome de quem entregou.")).toBeInTheDocument(),
    );
    const [id, data] = (recordResultReceiptAction as jest.Mock).mock.calls[0];
    expect(id).toBe(PROCEDURE);
    expect((data as FormData).get("kind")).toBe("delivered");
  });
});

describe("situação do resultado", () => {
  it("pendente → disponível pede a data e envia a mudança", async () => {
    (updateStandaloneProcedureAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {},
    });
    render(
      <ResultStatusForm
        id={PROCEDURE}
        resultStatus="pending"
        resultAvailableOn={null}
        clinicId={null}
        clinics={[]}
        resultLocked={false}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: /Situação do resultado/ }), {
      target: { value: "available" },
    });
    fireEvent.change(screen.getByLabelText(/Data em que o resultado ficou disponível/), {
      target: { value: "2026-09-12" },
    });
    submit("Marcar resultado disponível");
    await waitFor(() =>
      expect(updateStandaloneProcedureAction).toHaveBeenCalledWith(PROCEDURE, {
        resultStatus: "available",
        resultAvailableOn: "2026-09-12",
        clinicId: null,
      }),
    );
  });

  it("depois da entrega: só a clínica muda; situação e data vão como estão", async () => {
    (updateStandaloneProcedureAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {},
    });
    render(
      <ResultStatusForm
        id={PROCEDURE}
        resultStatus="available"
        resultAvailableOn="2026-09-12"
        clinicId={null}
        clinics={[]}
        resultLocked
      />,
    );
    expect(screen.queryByRole("combobox", { name: /Situação do resultado/ })).toBeNull();
    submit("Salvar alteração");
    await waitFor(() =>
      expect(updateStandaloneProcedureAction).toHaveBeenCalledWith(PROCEDURE, {
        resultStatus: "available",
        resultAvailableOn: "2026-09-12",
        clinicId: null,
      }),
    );
  });
});

describe("novo complementar", () => {
  it("leva ao detalhe depois de registrar; não tem campo de resultado", async () => {
    (createStandaloneProcedureAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: PROCEDURE },
    });
    mockSearchEmployees.mockResolvedValue({
      ok: true,
      data: {
        items: [{ value: EMPLOYEE, label: "Trabalhador Fictício" }],
        hasMore: false,
      },
    });
    render(<StandaloneProcedureForm clinics={[]} employeeId={EMPLOYEE} />);
    // O pré-selecionado da URL só vale se a busca (tenant + Medicina) o reconhece pelo id.
    await waitFor(() =>
      expect(mockSearchEmployees).toHaveBeenCalledWith(
        expect.objectContaining({ id: EMPLOYEE, module: "medicine" }),
      ),
    );
    expect(await screen.findByDisplayValue("Trabalhador Fictício")).toBeInTheDocument();
    expect(screen.queryByLabelText(/laudo|interpreta|aptid/i)).toBeNull();
    submit("Registrar complementar");
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(`/health-exams/complementares/${PROCEDURE}`),
    );
    expect((createStandaloneProcedureAction as jest.Mock).mock.calls[0][0]).toMatchObject(
      {
        employeeId: EMPLOYEE,
        resultStatus: "pending",
      },
    );
  });
});

describe("situação", () => {
  it("usa os rótulos do domínio", () => {
    render(<StandaloneStateBadge state="physical_copy_requested" />);
    expect(screen.getByText("Via física pedida, ainda não entregue")).toBeInTheDocument();
  });
});
