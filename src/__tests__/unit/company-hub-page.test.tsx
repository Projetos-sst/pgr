/**
 * Hub da empresa `/companies/[id]` (F8 · P5): render por papel e por módulo. Serviço sem módulo
 * não tem links; serviço fora do acesso não aparece; CTA só para quem pode agir; erro de leitura
 * nunca vira vazio e fica isolado na parte dele; outro tenant/fora do escopo → `notFound()`.
 * Dados fictícios.
 */
import { render, screen, within } from "@testing-library/react";

import CompanyHubLoading from "@/app/(protected)/companies/[id]/(hub)/loading";
import CompanyHubPage from "@/app/(protected)/companies/[id]/(hub)/page";
import type { AccessArea } from "@/shared/domains/platform/access-scopes";
import {
  companyDocumentStates,
  trackStatesOf,
} from "@/shared/domains/platform/company-hub";
import { officeTrailViewer } from "@/shared/domains/platform/onboarding";
import {
  deriveCompanyTracks,
  type CompanyTrailCounts,
} from "@/shared/domains/platform/trail-tracks";
import { getCompanyTrailAction } from "@/shared/server/actions/platform/onboarding";
import type { CompanyTrail } from "@/shared/server/platform/onboarding-core";
import type { DomainRole } from "@/shared/tenant/roles";

const mockNotFound = jest.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
jest.mock("next/navigation", () => ({ notFound: () => mockNotFound() }));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(),
}));
jest.mock("@/shared/server/actions/platform/onboarding", () => ({
  getOnboardingProgressAction: jest.fn(),
  getOfficeTrailBadgeAction: jest.fn(),
  listTrailCompaniesAction: jest.fn(),
  getCompanyTrailAction: jest.fn(),
}));
// F8 · M2: os links de cadastro da Medicina dependem da capacidade efetiva (§10).
const mockCanWriteHealth = jest.fn(() => true);
jest.mock("@/shared/server/platform/capabilities", () => ({
  loadEffectiveCapabilities: jest.fn(async () => ({ can: () => mockCanWriteHealth() })),
}));
jest.mock("@/shared/server/actions/pgr/pgr-exemption", () => ({
  getPgrExemptionScreenAction: jest.fn(async () => ({
    ok: false,
    error: { code: "FORBIDDEN", message: "Serviço não habilitado." },
  })),
  declarePgrExemptionAction: jest.fn(),
  revokePgrExemptionAction: jest.fn(),
}));
// O hub reusa `companyTrailHref` de `/getting-started`, cujo módulo importa a conferência do PGR.
jest.mock("@/shared/server/actions/pgr/pgr-readiness", () => ({
  getPgrReadinessAction: jest.fn(),
}));

const mockedTrail = getCompanyTrailAction as jest.MockedFunction<
  typeof getCompanyTrailAction
>;

const ID = "c1111111-1111-4111-8111-111111111111";
const PGR = "c1111111-1111-4111-8111-1111111111f1";

const BOTH = { pgrEnabled: 1, medicineEnabled: 1 };
const PGR_DRAFT: Partial<CompanyTrailCounts> = {
  ...BOTH,
  workUnits: 1,
  ges: 1,
  gesWithRoles: 1,
  employees: 1,
  risks: 1,
  pgrs: 1,
  refLinkedGes: 1,
  pcmsoPreviews: 1,
};

type Opts = { role?: DomainRole; areas?: AccessArea[]; failed?: string[] };

function trailOf(counts: Partial<CompanyTrailCounts>, opts: Opts = {}): CompanyTrail {
  const { role = "owner", areas = ["safety", "health"], failed = [] } = opts;
  const facts = { counts, failed, refs: { pgrId: counts.pgrs ? PGR : null } };
  const tracks = deriveCompanyTracks(facts, officeTrailViewer(role, areas), ID, {
    optional: true,
  });
  const pgrActive = tracks[0]!.state === "active";
  return {
    companyId: ID,
    name: "Construtora Fictícia Ltda",
    pgrId: pgrActive && counts.pgrs ? PGR : null,
    tracks,
    documents: companyDocumentStates(facts, trackStatesOf(tracks)),
  };
}

async function renderHub(trail: CompanyTrail) {
  mockedTrail.mockResolvedValue({ ok: true, data: trail });
  render(await CompanyHubPage({ params: Promise.resolve({ id: ID }) }));
}

const links = () =>
  screen.queryAllByRole("link").map((link) => link.getAttribute("href") ?? "");

beforeEach(() => {
  mockedTrail.mockReset();
  mockNotFound.mockClear();
  mockCanWriteHealth.mockReturnValue(true);
});

describe("hub da empresa — administrador", () => {
  it("serviços ativos: estado, documento, próximo passo e as páginas de cada serviço", async () => {
    await renderHub(trailOf(PGR_DRAFT));
    expect(
      screen.getByRole("heading", { level: 1, name: "Construtora Fictícia Ltda" }),
    ).toBeInTheDocument();

    const pgr = screen.getByTestId("hub-service-pgr");
    expect(within(pgr).getByText("Habilitado")).toBeInTheDocument();
    expect(screen.getByTestId("hub-document-pgr")).toHaveAttribute("data-state", "draft");
    expect(screen.getByTestId("hub-document-pgr")).toHaveAccessibleName(
      /Estado do PGR: Rascunho/,
    );
    // Próximo passo real da trilha (assinar), com CTA para quem pode agir.
    expect(within(pgr).getByTestId("trail-step-pgr.signed")).toBeInTheDocument();
    expect(
      within(pgr).getByRole("link", { name: /Ver a trilha completa/ }),
    ).toHaveAttribute("href", `/getting-started?company=${ID}#trilha-da-empresa`);

    expect(screen.getByTestId("hub-document-pcmso")).toHaveAttribute(
      "data-state",
      "preview",
    );
    expect(screen.getByTestId("hub-link-pgr.pgr")).toHaveAttribute("href", `/pgr/${PGR}`);
    expect(screen.getByTestId("hub-link-pgr.risks")).toHaveAttribute(
      "href",
      `/risks?companyId=${ID}`,
    );
    expect(screen.getByTestId("hub-section-medicine")).toHaveAttribute("id", "medicina");
    expect(screen.getByTestId("hub-link-medicine.pcmso")).toHaveAttribute(
      "href",
      `/companies/${ID}/pcmso`,
    );
    expect(screen.queryByTestId("hub-restricted")).not.toBeInTheDocument();
  });

  it("empresa sem módulo: sem links dos serviços, só os cadastros; owner habilita", async () => {
    await renderHub(trailOf({}));
    expect(screen.queryByTestId("hub-section-pgr")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hub-section-medicine")).not.toBeInTheDocument();
    expect(screen.getByTestId("hub-section-registry")).toBeInTheDocument();
    expect(screen.queryByTestId("hub-document-pgr")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hub-document-pcmso")).not.toBeInTheDocument();
    const hrefs = links();
    expect(hrefs.some((h) => h.startsWith("/risks") || h.startsWith("/pgr"))).toBe(false);
    expect(hrefs.some((h) => /\/(pcmso|exam-plan|medical-risks)/.test(h))).toBe(false);
    expect(hrefs.some((h) => h.startsWith("/health-exams"))).toBe(false);
    for (const key of ["pgr", "medicine"]) {
      const card = screen.getByTestId(`hub-service-${key}`);
      expect(within(card).getByText("Não habilitado")).toBeInTheDocument();
      expect(
        within(card).getByRole("link", { name: /Gerenciar serviços/ }),
      ).toHaveAttribute("href", `/companies/${ID}/services?onboarding=1`);
    }
  });

  it("serviço sem PGR ainda: o link cria o PGR da empresa e o documento é 'Nenhum'", async () => {
    await renderHub(trailOf({ pgrEnabled: 1 }));
    expect(screen.getByTestId("hub-link-pgr.pgr")).toHaveAttribute(
      "href",
      `/pgr/new?companyId=${ID}`,
    );
    expect(screen.getByTestId("hub-document-pgr")).toHaveAttribute("data-state", "none");
    expect(screen.queryByTestId("hub-section-medicine")).not.toBeInTheDocument();
  });
});

describe("hub da empresa — colaborador", () => {
  it("sem módulo: aguarda o administrador, sem CTA de habilitar", async () => {
    await renderHub(trailOf({}, { role: "collaborator" }));
    for (const key of ["pgr", "medicine"]) {
      const card = screen.getByTestId(`hub-service-${key}`);
      expect(within(card).queryByRole("link")).not.toBeInTheDocument();
      expect(within(card).getByText(/Aguardando/)).toBeInTheDocument();
    }
    expect(screen.queryByRole("link", { name: /Gerenciar serviços/ })).toBeNull();
  });

  it("só Segurança no escopo: a Medicina não aparece (nem documento nem páginas)", async () => {
    await renderHub(trailOf(PGR_DRAFT, { role: "collaborator", areas: ["safety"] }));
    expect(screen.getByTestId("hub-service-pgr")).toBeInTheDocument();
    expect(screen.queryByTestId("hub-service-medicine")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hub-section-medicine")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hub-document-pcmso")).not.toBeInTheDocument();
    expect(screen.getByTestId("hub-restricted")).toHaveTextContent(
      "Fora do seu acesso: Medicina do Trabalho",
    );
    expect(links().some((h) => h.startsWith("/health-exams"))).toBe(false);
  });

  it("só Saúde no escopo: o PGR não aparece", async () => {
    await renderHub(trailOf(PGR_DRAFT, { role: "collaborator", areas: ["health"] }));
    expect(screen.queryByTestId("hub-service-pgr")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hub-section-pgr")).not.toBeInTheDocument();
    expect(screen.getByTestId("hub-section-medicine")).toBeInTheDocument();
    expect(links().some((h) => h.startsWith("/pgr") || h.startsWith("/risks"))).toBe(
      false,
    );
  });
});

describe("hub da empresa — navegação médica (F8 · M2)", () => {
  const MEDICINE_SECTIONS = [
    "medicine",
    "medicine_exams",
    "medicine_schedules",
    "medicine_workers",
  ];

  it("Medicina habilitada: as telas médicas da empresa agrupadas, com a trilha da Medicina", async () => {
    await renderHub(trailOf(PGR_DRAFT));
    for (const key of MEDICINE_SECTIONS)
      expect(screen.getByTestId(`hub-section-${key}`)).toBeInTheDocument();
    const expected: Record<string, string> = {
      "medicine.pcmso_coordinator": `/companies/${ID}/pcmso-coordinator`,
      "medicine.exam_plan": `/companies/${ID}/exam-plan`,
      "medicine.interpretation_criteria": `/companies/${ID}/interpretation-criteria`,
      "medicine.pcmso_text": `/companies/${ID}/pcmso-text`,
      "medicine.analytical_report": `/companies/${ID}/analytical-report`,
      "medicine_exams.health_exams": `/health-exams?companyId=${ID}`,
      "medicine_exams.complementary": `/health-exams/complementares?companyId=${ID}`,
      "medicine_exams.clinics": "/clinics",
      "medicine_schedules.pcmso_schedule": `/companies/${ID}/pcmso-schedule`,
      "medicine_schedules.pcmso_action_schedule": `/companies/${ID}/pcmso-action-schedule`,
      "medicine_schedules.health_campaigns": `/companies/${ID}/health-campaigns`,
      "medicine_schedules.immunization": `/companies/${ID}/immunization`,
      "medicine_schedules.fatigue_program": `/companies/${ID}/fatigue-program`,
      "medicine_workers.employee_health": `/employees?companyId=${ID}`,
      "medicine_workers.pgr_communications": `/companies/${ID}/pgr-communications`,
    };
    for (const [key, href] of Object.entries(expected))
      expect(screen.getByTestId(`hub-link-${key}`)).toHaveAttribute("href", href);
    // Nenhum link leva a prontuário ou a dado clínico individual.
    expect(links().some((h) => /clinical/.test(h))).toBe(false);
    // A trilha da Medicina mostra o progresso e o próximo passo.
    const medicine = screen.getByTestId("hub-service-medicine");
    expect(within(medicine).getByTestId("trail-step-med.doctors")).toBeInTheDocument();
  });

  it("sem escrita confirmada na área Saúde: o link de cadastro some, os de leitura ficam", async () => {
    mockCanWriteHealth.mockReturnValue(false);
    await renderHub(trailOf(PGR_DRAFT, { role: "collaborator" }));
    expect(screen.queryByTestId("hub-link-medicine_exams.health_exam_new")).toBeNull();
    expect(
      screen.getByTestId("hub-link-medicine_exams.health_exams"),
    ).toBeInTheDocument();
  });

  it("com escrita na área Saúde: o link de cadastro aparece", async () => {
    await renderHub(trailOf(PGR_DRAFT, { role: "collaborator" }));
    expect(screen.getByTestId("hub-link-medicine_exams.health_exam_new")).toHaveAttribute(
      "href",
      "/health-exams/new",
    );
  });

  it("só Segurança no escopo: nenhuma seção médica, mesmo com a escrita confirmada", async () => {
    await renderHub(trailOf(PGR_DRAFT, { role: "collaborator", areas: ["safety"] }));
    for (const key of MEDICINE_SECTIONS)
      expect(screen.queryByTestId(`hub-section-${key}`)).toBeNull();
  });
});

// Revisão da P5 (P2-2): o badge do PGR diz quem age, igual ao próximo passo do mesmo cartão.
describe("hub da empresa — aprovação do PGR", () => {
  it.each([
    ["sem revisor", {}, "owner", "Aguardando aprovação · administrador do escritório"],
    [
      "parecer rejeitado",
      { approvalAssigned: 1, approvalRejected: 1 },
      "author",
      "Em conferência · elaborador do PGR",
    ],
  ] as const)(
    "%s: badge e próximo passo com o mesmo ator",
    async (_l, extra, actor, label) => {
      await renderHub(
        trailOf({ ...PGR_DRAFT, approvalRequired: 1, refHasAuthor: 1, ...extra }),
      );
      const badge = screen.getByTestId("hub-document-pgr");
      expect(badge).toHaveAttribute("data-actor", actor);
      expect(within(badge).getByText(label)).toBeInTheDocument();
      const next = within(screen.getByTestId("hub-service-pgr")).getByTestId(
        "trail-step-pgr.approval",
      );
      // O primeiro parágrafo do cartão da etapa é a descrição (o mesmo texto do badge).
      const description = next.querySelector("p")?.textContent ?? "";
      expect(description).not.toBe("");
      expect(badge.getAttribute("aria-label")).toContain(description);
    },
  );
});

describe("hub da empresa — erros", () => {
  it("falha dos serviços: erro em cada serviço e nas seções dele; cadastros seguem", async () => {
    await renderHub(trailOf(PGR_DRAFT, { failed: ["services"] }));
    for (const key of ["pgr", "medicine"]) {
      expect(screen.getByTestId(`hub-service-${key}`)).toHaveAttribute(
        "data-state",
        "error",
      );
      const section = screen.getByTestId(`hub-section-${key}`);
      expect(within(section).getByRole("alert")).toHaveTextContent(
        /Não foi possível verificar/,
      );
      expect(within(section).queryByTestId(/hub-link-/)).not.toBeInTheDocument();
    }
    expect(screen.queryByText("Não habilitado")).not.toBeInTheDocument();
    expect(screen.getByTestId("hub-link-registry.employees")).toBeInTheDocument();
  });

  // Revisão da P5 (P2-1): sem saber se há PGR, o hub nunca oferece "criar" (duplicata).
  it("falha na leitura do PGR: o link abre a lista de PGRs, sem criar", async () => {
    // O grupo `pgr` falhou: sem as contagens dele e sem PGR de referência.
    const { pgrs: _pgrs, refLinkedGes: _linked, ...withoutPgr } = PGR_DRAFT;
    await renderHub(trailOf(withoutPgr, { failed: ["pgr"] }));
    expect(screen.getByTestId("hub-document-pgr")).toHaveAttribute("data-state", "error");
    expect(screen.getByTestId("hub-link-pgr.pgr")).toHaveAttribute("href", "/pgr");
    expect(links().some((h) => h.startsWith("/pgr/new"))).toBe(false);
  });

  it("falha só do PCMSO: 'Não verificado' nele, o PGR continua", async () => {
    await renderHub(trailOf(PGR_DRAFT, { failed: ["documents"] }));
    expect(screen.getByTestId("hub-document-pcmso")).toHaveAttribute(
      "data-state",
      "error",
    );
    expect(screen.getByTestId("hub-document-pcmso")).toHaveAttribute("role", "alert");
    expect(screen.getByTestId("hub-document-pgr")).toHaveAttribute("data-state", "draft");
  });

  it("outro tenant ou fora do escopo → notFound()", async () => {
    mockedTrail.mockResolvedValue({
      ok: false,
      error: { code: "NOT_FOUND", message: "Não encontrado." },
    });
    await expect(CompanyHubPage({ params: Promise.resolve({ id: ID }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(mockNotFound).toHaveBeenCalled();
  });

  it("falha de leitura não é 'não encontrada': erro com Tentar novamente", async () => {
    mockedTrail.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "Falha." },
    });
    render(await CompanyHubPage({ params: Promise.resolve({ id: ID }) }));
    expect(mockNotFound).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar a empresa",
    );
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      `/companies/${ID}`,
    );
  });
});

it("loading do hub anuncia a espera", () => {
  render(<CompanyHubLoading />);
  expect(screen.getByRole("status")).toHaveTextContent("Carregando a empresa");
});
