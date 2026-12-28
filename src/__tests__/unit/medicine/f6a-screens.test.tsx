/**
 * F6a (NOB-110): telas das pendências de exame. Histórico de lotação com prazo e situação (sem
 * dado clínico), ação de avaliação só para o coordenador em vigor, estados vazio e de erro, e o
 * vínculo "cumprido com atraso" no afastamento. Dados fictícios.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import {
  AssignmentChangesSection,
  type AssignmentChangeItem,
} from "@/app/(protected)/employees/[id]/_components/assignment-changes-section";
import {
  AbsencesSection,
  type AbsenceItem,
} from "@/app/(protected)/employees/[id]/_components/absences-section";
import { linkAbsenceReturnExamAction } from "@/shared/server/actions/medicine/absences";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: mockRefresh }),
}));
jest.mock("@/shared/server/actions/medicine/assignment-changes", () => ({
  recordRiskChangeAssessmentAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/medicine/absences", () => ({
  createAbsenceAction: jest.fn(),
  updateAbsenceEndAction: jest.fn(),
  confirmAbsenceReturnAction: jest.fn(),
  correctAbsenceReturnAction: jest.fn(),
  cancelAbsenceAction: jest.fn(),
  linkAbsenceReturnExamAction: jest.fn(),
}));

const CHANGE: AssignmentChangeItem = {
  id: "c1111111-1111-4111-8111-111111111111",
  companyId: "11111111-1111-4111-8111-111111111111",
  previousCompanyId: "11111111-1111-4111-8111-111111111111",
  previousGesName: "GES Fictício 1",
  previousJobRoleTitle: "Auxiliar",
  newGesName: "GES Fictício 2",
  newJobRoleTitle: null,
  effectiveOn: "2026-12-01",
  riskChange: {
    status: "overdue",
    statusLabel: "Atrasado",
    deadline: "2026-12-01",
    reason: "Os riscos validados do GES/função novo são diferentes.",
    examPerformedAt: null,
  },
  canAssess: false,
};

describe("histórico de lotação (F6a)", () => {
  it("RH vê prazo e situação, sem a ação do coordenador", () => {
    render(<AssignmentChangesSection items={[CHANGE]} loadError={null} />);
    expect(screen.getByText(/Mudança em 01\/12\/2026/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Prazo: 01\/12\/2026/);
    expect(screen.queryByText(/Avaliar como coordenador/)).toBeNull();
  });

  it("coordenador em vigor vê a ação de avaliar", () => {
    render(
      <AssignmentChangesSection
        items={[{ ...CHANGE, canAssess: true }]}
        loadError={null}
      />,
    );
    expect(screen.getByText(/Avaliar como coordenador/)).toBeTruthy();
  });

  it("empresa sem Medicina: só o registro da troca; vazio e erro têm estado próprio", () => {
    const { rerender } = render(
      <AssignmentChangesSection
        items={[{ ...CHANGE, riskChange: null }]}
        loadError={null}
      />,
    );
    expect(screen.getByText(/não é acompanhado aqui/)).toBeTruthy();
    rerender(<AssignmentChangesSection items={[]} loadError="Falha fictícia." />);
    expect(screen.getByRole("alert").textContent).toBe("Falha fictícia.");
    // Revisão F6a (P2): erro de carga não aparece como "em dia".
    expect(screen.queryByText(/Nenhuma troca de lotação registrada/)).toBeNull();
    rerender(<AssignmentChangesSection items={[]} loadError={null} />);
    expect(screen.getByText(/Nenhuma troca de lotação registrada/)).toBeTruthy();
  });
});

const EXAM = "e1111111-1111-4111-8111-111111111111";
const RETURNED: AbsenceItem = {
  id: "a2222222-2222-4222-8222-222222222222",
  cause: "illness",
  workRelation: "not_determined",
  startsOn: "2026-10-01",
  endsOn: "2026-11-09",
  returnedOn: "2026-11-10",
  cancelledAt: null,
  cancelReason: null,
  assessment: {
    status: "returned",
    elapsedDays: 40,
    knownDays: 40,
    returnExam: {
      state: "required",
      reason: "Ausência de 30 dias ou mais.",
      mustBeDoneBefore: "2026-11-10",
      recordedOn: null,
      requiresMedicalConfirmation: true,
      reference: "NR-7 7.5.9",
    },
    socialSecurityReferral: null,
    chain: null,
  },
  returnExamLink: {
    status: "missing",
    dueOn: "2026-11-10",
    reason: "Retorno confirmado sem exame de retorno vinculado.",
    examId: null,
    examPerformedAt: null,
    window: { from: "2026-10-26", to: "2026-11-10" },
    candidates: [],
    lateCandidates: [{ id: EXAM, performedAt: "2026-11-12" }],
    reference: "NR-7 7.5.9",
  },
} as AbsenceItem;

describe("vínculo cumprido com atraso (F6a, D6.3)", () => {
  it("mostra o prazo e envia o exame com o motivo", async () => {
    (linkAbsenceReturnExamAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: {},
    });
    render(<AbsencesSection employeeId="emp" items={[RETURNED]} loadError={null} />);
    expect(
      screen
        .getAllByRole("status")
        .some((n) => /Prazo: 10\/11\/2026/.test(n.textContent ?? "")),
    ).toBe(true);
    fireEvent.change(screen.getByLabelText(/Exame de retorno feito depois do retorno/), {
      target: { value: EXAM },
    });
    fireEvent.change(screen.getByLabelText(/Motivo do atraso/), {
      target: { value: "Agenda da clínica fictícia indisponível." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Vincular com atraso" }));
    await waitFor(() =>
      expect(linkAbsenceReturnExamAction).toHaveBeenCalledWith(RETURNED.id, {
        healthExamId: EXAM,
        late: { reason: "Agenda da clínica fictícia indisponível." },
      }),
    );
  });
});

describe("correção do retorno com vínculo cumprido com atraso (revisão F6a, P2)", () => {
  it("com linked_late, o formulário de correção não aparece (o gatilho recusaria)", () => {
    render(
      <AbsencesSection
        employeeId="emp"
        items={[
          {
            ...RETURNED,
            returnExamLink: {
              ...RETURNED.returnExamLink,
              status: "linked_late",
              examId: EXAM,
              examPerformedAt: "2026-11-12",
            },
          },
        ]}
        loadError={null}
      />,
    );
    expect(screen.queryByText(/Corrigir a data do retorno/)).toBeNull();
    expect(screen.getByText(/desfaça antes o vínculo/)).toBeTruthy();
  });
});
