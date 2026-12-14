/**
 * F6b (NOB-110, lacuna 10): telas da indicação de CAT. A seção do funcionário mostra erro como
 * erro (nunca vazio), só os desfechos que a conta pode registrar, e nada de CID/diagnóstico.
 */
import { render, screen } from "@testing-library/react";

jest.mock("@/shared/server/actions/medicine/cat-notices", () => ({
  recordCatNoticeEventAction: jest.fn(),
  createCatNoticeAction: jest.fn(),
}));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

import { CatNoticesSection } from "@/app/(protected)/employees/[id]/_components/cat-notices-section";
import { CatNoticeForm } from "@/app/(protected)/health-exams/[id]/clinical-record/cat-notice-form";
import type { CatNoticeView } from "@/shared/domains/medicine/cat-notice";

const notice = (extra: Partial<CatNoticeView> = {}): CatNoticeView => ({
  id: "n1",
  companyId: "c1",
  employeeId: "e1",
  employeeName: "Fulano Fictício",
  healthExamId: "x1",
  absenceId: null,
  nature: "occupational_disease",
  natureLabel: "Doença ocupacional",
  eventOn: "2026-12-01",
  leaveRecommended: true,
  socialSecurityReferralRecommended: false,
  note: null,
  authorName: "Dra. Fictícia",
  createdAt: "2026-12-02T10:00:00.000Z",
  status: "pending_employer",
  statusLabel: "Aguardando a organização",
  event: null,
  availableEvents: [],
  ...extra,
});

describe("CatNoticesSection", () => {
  it("erro de carga aparece como erro, nunca como vazio", () => {
    render(<CatNoticesSection items={[]} loadError="falhou" accidents={[]} />);
    expect(screen.getByRole("alert")).toHaveTextContent("falhou");
    expect(screen.queryByText("Nenhuma indicação de CAT.")).toBeNull();
  });

  it("vazio explícito sem erro", () => {
    render(<CatNoticesSection items={[]} loadError={null} accidents={[]} />);
    expect(screen.getByText("Nenhuma indicação de CAT.")).toBeInTheDocument();
  });

  it("só mostra os desfechos que a conta pode registrar", () => {
    const { rerender } = render(
      <CatNoticesSection items={[notice()]} loadError={null} accidents={[]} />,
    );
    expect(screen.queryByText("CAT registrada")).toBeNull();
    expect(screen.queryByText(/Cancelar/)).toBeNull();
    rerender(
      <CatNoticesSection
        items={[notice({ availableEvents: ["cat_registered", "not_issued"] })]}
        loadError={null}
        accidents={[{ id: "a1", label: "INC-0001" }]}
      />,
    );
    expect(document.querySelectorAll("details")).toHaveLength(2);
    expect(screen.getByText(/afastamento: indicado/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bCID\b|diagn/);
  });

  it("sem acidente do trabalhador: orienta registrar e bloqueia o envio", () => {
    render(
      <CatNoticesSection
        items={[notice({ availableEvents: ["cat_registered"] })]}
        loadError={null}
        accidents={[]}
      />,
    );
    expect(screen.getByRole("link", { name: /Registrar o acidente/ })).toHaveAttribute(
      "href",
      "/incidents/new",
    );
    expect(screen.getByRole("button", { name: /Registrar/ })).toBeDisabled();
  });
});

describe("CatNoticeForm", () => {
  it("mostra a orientação normativa e nada pré-preenchido", () => {
    render(<CatNoticeForm examId="x1" employeeId="e1" />);
    expect(screen.getByText(/7\.5\.19\.5/)).toBeInTheDocument();
    expect(screen.getByText(/não emite a CAT/)).toBeInTheDocument();
    for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeChecked();
  });
});
