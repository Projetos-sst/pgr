/**
 * F6c2 (NOB-110, lacuna 8): telas da imunização ocupacional. Erro aparece como erro (nunca
 * vazio); criar/alterar só para o coordenador; registrar e anular só para quem pode; a situação
 * por GES não traz nomes; /pending-items (provedor `immunization_pending`, M4) mostra só a
 * contagem de GES, sem a pessoa, com link e gravidade alta no reforço atrasado. As Server Actions
 * novas são mocadas (a página importa `next/cache` por elas). Dados fictícios.
 */
import { render, screen } from "@testing-library/react";

jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
const listRequirements = jest.fn();
const pendencies = jest.fn();
jest.mock("@/shared/server/actions/medicine/immunization", () => ({
  listImmunizationRequirementsAction: (...a: unknown[]) => listRequirements(...a),
  immunizationPendenciesAction: (...a: unknown[]) => pendencies(...a),
  createImmunizationRequirementAction: jest.fn(),
  updateImmunizationRequirementAction: jest.fn(),
  recordImmunizationAction: jest.fn(),
  voidImmunizationRecordAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  getCompanyAction: async () => ({
    ok: true,
    data: { id: "c1", razaoSocial: "Empresa Fictícia" },
  }),
}));
const pendingOverview = jest.fn();
jest.mock("@/shared/server/actions/platform/pending-items", () => ({
  getPendingOverviewAction: () => pendingOverview(),
}));

const annexSearch = jest.fn();
jest.mock("@/shared/server/actions/medicine/annex-i", () => ({
  searchAnnexIAction: (...a: unknown[]) => annexSearch(...a),
}));

const gesDependents = jest.fn();
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  deleteGesAction: jest.fn(),
  getGesDependentsAction: (...a: unknown[]) => gesDependents(...a),
}));

import { fireEvent, within } from "@testing-library/react";
import { DeleteGes } from "@/app/(protected)/ges/_components/delete-ges";
import AnnexIPage from "@/app/(protected)/medicine/annex-i/page";
import CompanyImmunizationPage from "@/app/(protected)/companies/[id]/immunization/page";
import { ImmunizationSection } from "@/app/(protected)/employees/[id]/_components/immunization-section";
import PendingItemsPage from "@/app/(protected)/pending-items/page";
import type {
  EmployeeImmunizationView,
  ImmunizationRequirementView,
} from "@/shared/domains/medicine/immunization";
import {
  buildPendingViews,
  planPendingProviders,
  PENDING_PROVIDERS,
  type PendingCounts,
  type PendingProviderKey,
  type PendingRead,
} from "@/shared/domains/platform/pending-providers";
import type { TrailViewer } from "@/shared/domains/platform/success-trail";

const requirement: ImmunizationRequirementView = {
  id: "r1",
  companyId: "c1",
  gesId: "g1",
  gesName: "GES Fictício",
  vaccineName: "Vacina Fictícia",
  requiredDoses: 2,
  boosterMonths: 120,
  basisReference: "Recomendação fictícia do Ministério da Saúde.",
  linkedRiskDescription: null,
  status: "active",
  statusLabel: "Ativo",
  authorName: "Dra. Fictícia",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};
const okPendencies = {
  ok: true,
  data: {
    companyId: "c1",
    items: [
      {
        gesId: "g1",
        gesName: "GES Fictício",
        workers: 3,
        requirements: 1,
        upToDate: 1,
        pending: 1,
        overdue: 1,
        notAdministered: 0,
        workersWithPendency: 2,
      },
    ],
    totals: { workersWithPendency: 2, pending: 1, overdue: 1 },
  },
};
const renderCompanyPage = async () =>
  render(await CompanyImmunizationPage({ params: Promise.resolve({ id: "c1" }) }));

describe("/companies/[id]/immunization", () => {
  beforeEach(() => jest.clearAllMocks());

  it("coordenador vê criar e alterar; a referência aparece; situação sem nomes", async () => {
    listRequirements.mockResolvedValue({
      ok: true,
      data: {
        companyId: "c1",
        companyName: "Empresa Fictícia",
        items: [requirement],
        gesOptions: [{ id: "g1", name: "GES Fictício" }],
        canManage: true,
      },
    });
    pendencies.mockResolvedValue(okPendencies);
    await renderCompanyPage();
    expect(screen.getByText("Novo requisito")).toBeInTheDocument();
    expect(screen.getByText("Alterar ou retirar")).toBeInTheDocument();
    expect(
      screen.getByText(/Referência: Recomendação fictícia do Ministério da Saúde/),
    ).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "GES Fictício" })).toBeInTheDocument();
    expect(screen.getByRole("table")).not.toHaveTextContent(
      /Fulano|trabalhador fictício/i,
    );
  });

  it("equipe não coordenadora não vê as ações", async () => {
    listRequirements.mockResolvedValue({
      ok: true,
      data: {
        companyId: "c1",
        companyName: "Empresa Fictícia",
        items: [requirement],
        gesOptions: [],
        canManage: false,
      },
    });
    pendencies.mockResolvedValue(okPendencies);
    await renderCompanyPage();
    expect(screen.queryByText("Novo requisito")).toBeNull();
    expect(screen.queryByText("Alterar ou retirar")).toBeNull();
    expect(
      screen.getByText(/Só o médico coordenador do PCMSO em vigor/),
    ).toBeInTheDocument();
  });

  it("erro de carga é erro, nunca vazio; FORBIDDEN mostra a mensagem", async () => {
    listRequirements.mockResolvedValue({
      ok: false,
      error: { code: "UNEXPECTED", message: "falhou" },
    });
    pendencies.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Serviço não habilitado para esta empresa." },
    });
    await renderCompanyPage();
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toHaveTextContent("Não foi possível carregar os requisitos");
    expect(alerts[1]).toHaveTextContent("Serviço não habilitado");
    expect(screen.queryByText(/Nenhum requisito de imunização ativo/)).toBeNull();
    expect(screen.queryByText(/Nenhum GES com requisito/)).toBeNull();
  });
});

const view = (
  extra: Partial<EmployeeImmunizationView> = {},
): EmployeeImmunizationView => ({
  employeeId: "e1",
  companyId: "c1",
  gesId: "g1",
  gesName: "GES Fictício",
  situations: [
    {
      requirementId: "r1",
      vaccineName: "Vacina Fictícia",
      basisReference: "Recomendação fictícia.",
      boosterMonths: null,
      status: "no_record",
      bucket: "pending",
      label: "Pendente: sem registro de dose",
      primaryDoses: 0,
      requiredDoses: 2,
      lastDoseOn: null,
      nextDueOn: null,
      notAdministeredReason: null,
    },
  ],
  records: [],
  vaccineOptions: ["Vacina Fictícia"],
  canRecord: true,
  ...extra,
});

describe("ImmunizationSection", () => {
  it("erro de carga aparece como erro, nunca como vazio", () => {
    render(<ImmunizationSection employeeId="e1" view={null} loadError="falhou" />);
    expect(screen.getByRole("alert")).toHaveTextContent("falhou");
    expect(screen.queryByText("Nenhum registro de imunização.")).toBeNull();
  });

  it("sem dado é pendente, nunca em dia; registrar só para quem pode", () => {
    const { rerender } = render(
      <ImmunizationSection employeeId="e1" view={view()} loadError={null} />,
    );
    expect(screen.getByText("Pendente")).toBeInTheDocument();
    expect(screen.queryByText("Em dia")).toBeNull();
    expect(screen.getByText("Registrar dose ou não aplicação")).toBeInTheDocument();
    rerender(
      <ImmunizationSection
        employeeId="e1"
        view={view({ canRecord: false })}
        loadError={null}
      />,
    );
    expect(screen.queryByText("Registrar dose ou não aplicação")).toBeNull();
  });

  it("anular só aparece no registro anulável; anulado fica marcado", () => {
    const base = {
      vaccineName: "Vacina Fictícia",
      doseLabel: "1",
      doseLabelText: "1ª dose",
      administeredOn: "2026-01-10",
      evidenceType: "card_presented" as const,
      evidenceLabel: "Cartão de vacinação apresentado",
      notAdministeredReason: null,
      notAdministeredLabel: null,
      voidsId: null,
      voidReason: null,
      recordedAt: "2026-01-10T12:00:00.000Z",
    };
    render(
      <ImmunizationSection
        employeeId="e1"
        view={view({
          records: [
            { ...base, id: "a", kind: "dose", voided: false, canVoid: true },
            { ...base, id: "b", kind: "dose", voided: true, canVoid: false },
          ],
        })}
        loadError={null}
      />,
    );
    expect(screen.getAllByText("Anular")).toHaveLength(1);
    expect(screen.getByText(/· anulado/)).toBeInTheDocument();
  });

  it("revisão nit: data da gravação no fuso de Brasília, não em UTC", () => {
    render(
      <ImmunizationSection
        employeeId="e1"
        view={view({
          records: [
            {
              id: "a",
              kind: "dose",
              vaccineName: "Vacina Fictícia",
              doseLabel: "1",
              doseLabelText: "1ª dose",
              administeredOn: "2026-01-09",
              evidenceType: "card_presented",
              evidenceLabel: "Cartão de vacinação apresentado",
              notAdministeredReason: null,
              notAdministeredLabel: null,
              voidsId: null,
              voidReason: null,
              // 22h de 09/01 em Brasília = 01h de 10/01 em UTC.
              recordedAt: "2026-01-10T01:00:00.000Z",
              voided: false,
              canVoid: false,
            },
          ],
        })}
        loadError={null}
      />,
    );
    expect(screen.getByText(/Registrado em 09\/01\/2026/)).toBeInTheDocument();
  });

  it("trabalhador sem GES: nenhum requisito se aplica (texto explícito)", () => {
    render(
      <ImmunizationSection
        employeeId="e1"
        view={view({ gesId: null, situations: [], canRecord: false, vaccineOptions: [] })}
        loadError={null}
      />,
    );
    expect(screen.getByText(/Trabalhador sem GES/)).toBeInTheDocument();
  });
});

describe("/pending-items — imunização por GES (M4)", () => {
  const TITLE = "Imunização pendente ou atrasada";
  const viewer = (areas: TrailViewer["areas"]): TrailViewer => ({
    role: "collaborator",
    areas,
    isOwner: false,
    linkedMedicoId: null,
    coordinatorOf: [],
  });
  async function renderFor(who: TrailViewer, immunization: PendingCounts) {
    const reads = new Map<PendingProviderKey, PendingRead>(
      PENDING_PROVIDERS.map((p) => [
        p.key,
        {
          ok: true,
          value:
            p.key === "immunization_pending" ? immunization : { count: 0, overdue: 0 },
        },
      ]),
    );
    pendingOverview.mockResolvedValue({
      ok: true,
      data: { providers: buildPendingViews(planPendingProviders(who, true), reads) },
    });
    return render(await PendingItemsPage({ searchParams: Promise.resolve({}) }));
  }

  it("mostra a contagem de GES sem a pessoa; reforço atrasado é urgente", async () => {
    await renderFor(viewer(["health"]), { count: 1, overdue: 1, focus: "c1" });
    const org = screen.getByRole("region", { name: "Da organização" });
    expect(within(org).getByRole("heading", { name: TITLE })).toBeInTheDocument();
    expect(
      within(org).getByText("1 GES com imunização pendente, 1 com reforço atrasado"),
    ).toBeInTheDocument();
    // Atrasado conta como vencido: gravidade alta e o total da aba.
    expect(within(org).getByText("Urgente")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Da organização (1)" })).toBeInTheDocument();
    expect(within(org).getByRole("link", { name: `Abrir: ${TITLE}` })).toHaveAttribute(
      "href",
      "/companies/c1/immunization",
    );
    expect(org.textContent).not.toMatch(/Trabalhador Fictício|Fulano/);
  });

  it("pendente sem atraso é 'Atenção'; mais de uma empresa leva ao painel da Medicina", async () => {
    await renderFor(viewer(["health"]), { count: 2, overdue: 0 });
    const org = screen.getByRole("region", { name: "Da organização" });
    expect(within(org).getByText("2 GES com imunização pendente")).toBeInTheDocument();
    expect(within(org).getByText("Atenção")).toBeInTheDocument();
    expect(within(org).getByRole("link", { name: `Abrir: ${TITLE}` })).toHaveAttribute(
      "href",
      "/medicine",
    );
  });

  it("colaborador só de Segurança não vê a imunização", async () => {
    const { container } = await renderFor(viewer(["safety"]), {
      count: 1,
      overdue: 1,
      focus: "c1",
    });
    expect(container.textContent).not.toContain(TITLE);
    expect(container.textContent).not.toContain("imunização pendente");
  });
});

describe("/medicine/annex-i (lacuna 7)", () => {
  const source = {
    source: "NR-7, Anexo I (fonte fictícia)",
    url: "https://www.gov.br/exemplo.pdf",
    sha256: "a".repeat(64),
    importedOn: "2026-12-14",
    note: "Catálogo não importado: extração não confiável.",
    problems: ['Quadro 1: número CAS partido na extração ("1234-5").'],
    count: 0,
  };
  const row = {
    id: "q1-001",
    quadro: 1,
    agent: "Substância Fictícia",
    cas: "7732-18-5",
    indicator: "Indicador fictício",
    material: null,
    collectionMoment: "FJ",
    referenceValueText: "10 u/L (texto)",
    notes: null,
    verification: "unverified",
    unverifiedReason: "sem conferência",
    verifiedBy: null,
    verifiedOn: null,
    selectable: false,
    verificationLabel: "Não conferido",
  };
  const renderPage = async () =>
    render(await AnnexIPage({ searchParams: Promise.resolve({}) }));

  it("não importado: diz 'catálogo não importado', com fonte e SHA-256 (nunca lista vazia)", async () => {
    annexSearch.mockResolvedValue({
      ok: true,
      data: { rows: [], total: 0, source: { ...source, status: "not_imported" } },
    });
    await renderPage();
    expect(screen.getByText("Catálogo não importado")).toBeInTheDocument();
    expect(screen.getByText(/CAS partido/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(source.sha256))).toBeInTheDocument();
    expect(screen.queryByText(/Nenhuma linha encontrada/)).toBeNull();
  });

  it("importado: linha com selo 'Não conferido' e valor só como texto", async () => {
    annexSearch.mockResolvedValue({
      ok: true,
      data: {
        rows: [row],
        total: 1,
        source: { ...source, status: "imported", count: 1 },
      },
    });
    await renderPage();
    expect(screen.getByText("Não conferido")).toBeInTheDocument();
    expect(screen.getByText("10 u/L (texto)")).toBeInTheDocument();
  });

  it("erro é erro, nunca catálogo vazio", async () => {
    annexSearch.mockResolvedValue({
      ok: false,
      error: { code: "UNEXPECTED", message: "falhou" },
    });
    await renderPage();
    expect(screen.getByText("Não foi possível carregar o Anexo I")).toBeInTheDocument();
    expect(screen.queryByText("Catálogo não importado")).toBeNull();
  });
});

describe("exclusão do GES (revisão P2)", () => {
  it("conta os registros de imunização e avisa quando a Medicina está desligada", async () => {
    gesDependents.mockResolvedValue({
      ok: true,
      data: {
        jobRoleLinks: 0,
        employees: 1,
        immunizationRequirements: 1,
        immunizationRecords: 2,
        healthRecordsMayBeHidden: 1,
      },
    });
    render(<DeleteGes id="g1" />);
    fireEvent.click(screen.getByRole("button", { name: "Excluir GES" }));
    expect(
      await screen.findByText(
        "Registros de imunização dos lotados (impedem a exclusão): 2",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Requisitos de imunização do PCMSO (removidos com o GES): 1"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Medicina desligada nesta empresa: podem existir registros de saúde/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/healthRecordsMayBeHidden/)).toBeNull();
  });
});
