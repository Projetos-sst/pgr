/**
 * NOB-110 (F6c1): o texto da conferência de 6 campos do ASO externo diz a inscrição escolhida da
 * empresa do exame (CNPJ ou CAEPF), não só "CNPJ". Dados fictícios.
 */
import { fireEvent, render, screen } from "@testing-library/react";

import { SignedAsoForm } from "@/app/(protected)/health-exams/[id]/aso/signed-aso-controls";
import type { ExternalConferenceExamView } from "@/shared/domains/medicine/aso-external-conference";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/medicine/aso", () => ({
  registerSignedAsoAction: jest.fn(),
  getSignedAsoDownloadAction: jest.fn(),
  previewExternalConferenceAction: jest.fn(),
}));

const EXAM = "e1111111-1111-4111-8111-111111111111";
const facts = (label: string, number: string): ExternalConferenceExamView => ({
  workerName: "Pessoa Fictícia",
  workerCpfMasked: "***.***.***-91",
  companyCnpj: number,
  companyRegistrationLabel: label,
  examType: "periodic",
  examTypeLabel: "Periódico",
  examDate: "2026-10-20",
  aptitude: "fit",
  aptitudeLabel: "Apto",
  examiner: null,
});

function renderExternal(view: ExternalConferenceExamView) {
  render(<SignedAsoForm examId={EXAM} previews={[]} currentId={null} examFacts={view} />);
  fireEvent.change(screen.getByLabelText(/Origem do documento assinado/), {
    target: { value: "external_clinic" },
  });
}

it("empresa com CAEPF: o aviso de divergência fala em CAEPF", () => {
  renderExternal(facts("CAEPF", "12345678901234"));
  expect(
    screen.getByText(
      /Qualquer divergência no trabalhador, CPF, CAEPF, tipo, data ou examinador/,
    ),
  ).toBeInTheDocument();
  expect(screen.getByText(/CAEPF 12345678901234/)).toBeInTheDocument();
});

it("empresa com CNPJ: o texto segue o mesmo", () => {
  renderExternal(facts("CNPJ", "11.222.333/0001-81"));
  expect(
    screen.getByText(
      /Qualquer divergência no trabalhador, CPF, CNPJ, tipo, data ou examinador/,
    ),
  ).toBeInTheDocument();
});
