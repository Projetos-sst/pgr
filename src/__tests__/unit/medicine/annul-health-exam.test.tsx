/**
 * Anulação do exame (NOB-110, F2a), no lugar da exclusão: motivo curto não é enviado, a recusa do
 * servidor aparece ao lado do botão e o administrador vê "Reativar" no exame anulado. Dados
 * fictícios.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { AnnulHealthExam } from "@/app/(protected)/health-exams/_components/annul-health-exam";
import {
  annulHealthExamAction,
  reinstateHealthExamAction,
} from "@/shared/server/actions/pgr/health-exams";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: mockRefresh }),
}));
jest.mock("@/shared/server/actions/pgr/health-exams", () => ({
  annulHealthExamAction: jest.fn(),
  reinstateHealthExamAction: jest.fn(),
}));

const EXAM = "e1111111-1111-4111-8111-111111111111";

beforeEach(() => jest.clearAllMocks());

function openAndType(reason: string, button = "Anular registro") {
  fireEvent.click(screen.getByRole("button", { name: button }));
  fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: reason } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
}

describe("AnnulHealthExam", () => {
  it("motivo curto: não envia e explica", () => {
    render(<AnnulHealthExam id={EXAM} annulledAt={null} canReinstate={false} />);
    openAndType("curto");
    expect(screen.getByRole("alert")).toHaveTextContent(/ao menos 10 caracteres/);
    expect(annulHealthExamAction).not.toHaveBeenCalled();
  });

  it("envia o motivo aparado e atualiza a página no sucesso", async () => {
    (annulHealthExamAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { action: "annulled" },
    });
    render(<AnnulHealthExam id={EXAM} annulledAt={null} canReinstate={false} />);
    openAndType("  Exame registrado em duplicidade.  ");
    await waitFor(() =>
      expect(annulHealthExamAction).toHaveBeenCalledWith(EXAM, {
        reason: "Exame registrado em duplicidade.",
      }),
    );
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  });

  it("IN_USE: mostra a recusa do servidor e não atualiza a página", async () => {
    (annulHealthExamAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "IN_USE", message: "Exame com ASO assinado não é anulado." },
    });
    render(<AnnulHealthExam id={EXAM} annulledAt={null} canReinstate={false} />);
    openAndType("Exame registrado em duplicidade.");
    expect(await screen.findByRole("alert")).toHaveTextContent(/ASO assinado/);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("anulado: selo para todos; só o administrador reativa", async () => {
    const { unmount } = render(
      <AnnulHealthExam
        id={EXAM}
        annulledAt="2026-12-01T12:00:00Z"
        canReinstate={false}
      />,
    );
    expect(screen.getByText(/Anulado em/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    (reinstateHealthExamAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { action: "reinstated" },
    });
    render(<AnnulHealthExam id={EXAM} annulledAt="2026-12-01T12:00:00Z" canReinstate />);
    openAndType("Duplicidade não confirmada.", "Reativar registro");
    await waitFor(() =>
      expect(reinstateHealthExamAction).toHaveBeenCalledWith(EXAM, {
        reason: "Duplicidade não confirmada.",
      }),
    );
  });
});
