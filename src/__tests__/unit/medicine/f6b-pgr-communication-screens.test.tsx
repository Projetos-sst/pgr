/**
 * F6b (NOB-110, lacuna 9): telas da comunicação Medicina → PGR. "Nova comunicação" só para o
 * coordenador em vigor; erro de carga nunca aparece como vazio; eventos só os que a conta pode
 * registrar; aviso de grupo pequeno sem bloqueio; sem PGR no sistema, só destino externo.
 * Dados fictícios.
 */
import { fireEvent, render, screen } from "@testing-library/react";

import PgrCommunicationsPage from "@/app/(protected)/companies/[id]/pgr-communications/page";
import { CommunicationEvents } from "@/app/(protected)/companies/[id]/pgr-communications/_components/communication-events";
import { CommunicationForm } from "@/app/(protected)/companies/[id]/pgr-communications/_components/communication-form";
import { listPgrCommunicationsAction } from "@/shared/server/actions/medicine/pgr-communications";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn().mockResolvedValue({}),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  getCompanyAction: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { razaoSocial: "EXEMPLO Empresa" } }),
}));
jest.mock("@/shared/server/actions/medicine/pgr-communications", () => ({
  listPgrCommunicationsAction: jest.fn(),
  createPgrCommunicationAction: jest.fn(),
  recordPgrCommunicationEventAction: jest.fn(),
}));

const COMPANY = "11111111-1111-4111-8111-111111111111";
const ITEM = {
  id: "c1111111-1111-4111-8111-111111111111",
  companyId: COMPANY,
  basis: "excessive_exposure",
  basisLabel: "Possível exposição excessiva (NR-7 7.5.19.4)",
  scopeKind: "ges",
  scopeId: "a1111111-1111-4111-8111-111111111111",
  scopeLabel: "GES Fictício",
  subject: "Ruído no GES Fictício",
  description: "Descrição fictícia do grupo e do risco.",
  destination: "internal_pgr",
  authorName: "Dra. Fictícia",
  createdAt: "2026-12-10T12:00:00.000Z",
  status: "sent",
  statusLabel: "Enviada, sem ciência",
  smallGroupWarning: null,
  events: [],
  availableEvents: [],
};

const page = async () =>
  render(await PgrCommunicationsPage({ params: Promise.resolve({ id: COMPANY }) }));

describe("lista de comunicações ao PGR (F6b)", () => {
  it("equipe vê a lista sem o botão de nova comunicação", async () => {
    (listPgrCommunicationsAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [ITEM], canCreate: false, medicine: true, pgr: true },
    });
    await page();
    expect(screen.getByText("Ruído no GES Fictício")).toBeTruthy();
    expect(screen.queryByText("Nova comunicação")).toBeNull();
  });

  it("coordenador em vigor vê o botão; vazio tem texto próprio", async () => {
    (listPgrCommunicationsAction as jest.Mock).mockResolvedValue({
      ok: true,
      data: { items: [], canCreate: true, medicine: true, pgr: true },
    });
    await page();
    expect(screen.getByText("Nova comunicação")).toBeTruthy();
    expect(screen.getByText(/Nenhuma comunicação/)).toBeTruthy();
  });

  it("erro de carga não aparece como vazio", async () => {
    (listPgrCommunicationsAction as jest.Mock).mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "x" },
    });
    await page();
    expect(screen.queryByText(/Nenhuma comunicação/)).toBeNull();
    expect(screen.queryByText("Nova comunicação")).toBeNull();
  });
});

describe("eventos e formulário (F6b)", () => {
  it("só mostra os eventos que a conta pode registrar", () => {
    const { container, rerender } = render(
      <CommunicationEvents
        communicationId={ITEM.id}
        availableEvents={[]}
        actionPlans={[]}
      />,
    );
    expect(container.textContent).toBe("");
    rerender(
      <CommunicationEvents
        communicationId={ITEM.id}
        availableEvents={["acknowledged", "responded"]}
        actionPlans={[]}
      />,
    );
    expect(screen.getByText("Ciência da equipe do PGR")).toBeTruthy();
    expect(screen.getByText("Resposta da equipe do PGR")).toBeTruthy();
    expect(screen.queryByText("Cancelada pelo autor")).toBeNull();
  });

  it("aviso de grupo pequeno ao escolher o grupo; sem PGR no sistema só destino externo", () => {
    render(
      <CommunicationForm
        companyId={COMPANY}
        hasPgrModule={false}
        scopes={[
          { kind: "ges", id: ITEM.scopeId, label: "GES Fictício", activeCount: 2 },
        ]}
      />,
    );
    expect(screen.queryByText(/pode identificar o trabalhador/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Grupo/), {
      target: { value: ITEM.scopeId },
    });
    expect(screen.getByText(/pode identificar o trabalhador/)).toBeTruthy();
    expect(screen.queryByRole("option", { name: "PGR no sistema" })).toBeNull();
    expect(screen.getByRole("option", { name: /PGR externo/ })).toBeTruthy();
  });
});

// Revisão independente (P2/nit): falha ao carregar os planos aparece como erro, não como vazio.
describe("eventos: falha ao carregar os planos de ação", () => {
  it("mostra o erro em vez de esconder a ligação do plano", () => {
    render(
      <CommunicationEvents
        communicationId={ITEM.id}
        availableEvents={["responded"]}
        actionPlans={[]}
        actionPlansError="banco fora do ar"
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("banco fora do ar");
  });
});
