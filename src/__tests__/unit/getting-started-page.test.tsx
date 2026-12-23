/**
 * `/getting-started` — Trilha de Sucesso em três recortes (F8 · P1, P2 e P4): Escritório no
 * topo, lista de empresas com o resumo por serviço e a trilha da empresa aberta
 * (`?company=`). Falha de leitura nunca vira "0 de 0", vazio ou "Tudo pronto", e o erro de um
 * recorte ou serviço não esconde os outros. Nenhum link leva a uma ação que o papel não pode
 * fazer. Dados fictícios.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import GettingStartedPage from "@/app/(protected)/getting-started/page";
import type { AccessArea } from "@/shared/domains/platform/access-scopes";
import type { TrailViewer } from "@/shared/domains/platform/success-trail";
import {
  briefTrack,
  deriveCompanyTracks,
  type CompanyTrailCounts,
} from "@/shared/domains/platform/trail-tracks";
import {
  getCompanyTrailAction,
  getOnboardingProgressAction,
  listTrailCompaniesAction,
} from "@/shared/server/actions/platform/onboarding";
import { getPgrReadinessAction } from "@/shared/server/actions/pgr/pgr-readiness";
import type {
  CompanyTrail,
  TrailCompanySummary,
} from "@/shared/server/platform/onboarding-core";
import type { DomainRole } from "@/shared/tenant/roles";

import { trailProgress } from "./_helpers/onboarding-progress";

jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(),
}));
jest.mock("@/shared/tenant/switcher", () => ({
  getTenantSwitcher: jest.fn().mockResolvedValue({
    options: [{ id: "org_a", name: "Escritório Fictício", isActive: true }],
  }),
}));
jest.mock("@/shared/server/actions/platform/onboarding", () => ({
  getOnboardingProgressAction: jest.fn(),
  listTrailCompaniesAction: jest.fn(),
  getCompanyTrailAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-readiness", () => ({
  getPgrReadinessAction: jest.fn(),
}));

const mockedProgress = getOnboardingProgressAction as jest.MockedFunction<
  typeof getOnboardingProgressAction
>;
const mockedList = listTrailCompaniesAction as jest.MockedFunction<
  typeof listTrailCompaniesAction
>;
const mockedTrail = getCompanyTrailAction as jest.MockedFunction<
  typeof getCompanyTrailAction
>;
const mockedReadiness = getPgrReadinessAction as jest.MockedFunction<
  typeof getPgrReadinessAction
>;

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const PGR_A = "aaaaaaaa-0000-4000-8000-0000000000f1";

const DRAFT: Partial<CompanyTrailCounts> = {
  pgrEnabled: 1,
  workUnits: 1,
  ges: 1,
  gesWithRoles: 1,
  employees: 1,
  risks: 1,
  pgrs: 1,
  refLinkedGes: 1,
};

type Opts = { role?: DomainRole; areas?: AccessArea[]; failed?: string[] };

function viewer({ role = "owner", areas = ["safety", "health"] }: Opts): TrailViewer {
  return {
    role,
    areas,
    isOwner: role === "owner",
    linkedMedicoId: null,
    coordinatorOf: [],
  };
}

function tracksOf(
  id: string,
  counts: Partial<CompanyTrailCounts>,
  opts: Opts,
  optional: boolean,
) {
  return deriveCompanyTracks(
    { counts, failed: opts.failed ?? [], refs: { pgrId: PGR_A } },
    viewer(opts),
    id,
    { optional },
  );
}

function companyTrail(
  id: string,
  name: string,
  counts: Partial<CompanyTrailCounts>,
  opts: Opts = {},
): CompanyTrail {
  const tracks = tracksOf(id, counts, opts, true);
  const pgrActive = tracks[0]!.state === "active";
  return {
    companyId: id,
    name,
    pgrId: pgrActive && counts.pgrs ? PGR_A : null,
    tracks,
    documents: { pgr: null, pcmso: null },
  };
}

function summary(
  id: string,
  name: string,
  counts: Partial<CompanyTrailCounts>,
  opts: Opts = {},
): TrailCompanySummary {
  return {
    companyId: id,
    name,
    tracks: tracksOf(id, counts, opts, false).map(briefTrack),
  };
}

function listOf(...rows: TrailCompanySummary[]) {
  mockedList.mockResolvedValue({ ok: true, data: { rows, total: rows.length } });
}

async function renderPage(sp: { company?: string; page?: string } = {}) {
  render(await GettingStartedPage({ searchParams: Promise.resolve(sp) }));
}

const card = (key: string) => screen.getByTestId(`trail-step-${key}`);

beforeEach(() => {
  mockedProgress.mockReset();
  mockedList.mockReset();
  mockedTrail.mockReset();
  mockedReadiness.mockReset();
  mockedProgress.mockResolvedValue({ ok: true, data: trailProgress() });
  listOf();
});

describe("recorte Escritório", () => {
  it.each(["VALIDATION", "FORBIDDEN"])(
    "falha de leitura (%s) → alerta com Tentar novamente, nunca '0 de 0' nem 'Tudo pronto'",
    async (code) => {
      mockedProgress.mockResolvedValue({ ok: false, error: { code, message: "falha" } });
      await renderPage();

      const alert = screen.getByRole("alert");
      expect(
        within(alert).getByText(/Não foi possível carregar a Trilha/),
      ).toBeInTheDocument();
      expect(
        within(alert).getByRole("link", { name: "Tentar novamente" }),
      ).toHaveAttribute("href", "/getting-started");
      expect(within(alert).getByText(new RegExp(code))).toBeInTheDocument();
      expect(screen.queryByText(/passos concluídos/)).not.toBeInTheDocument();
      expect(screen.queryByText(/primeiro documento disponível\. Acompanhe/)).toBeNull();
      // A lista de empresas continua (erro isolado por recorte).
      expect(screen.getByRole("heading", { name: "Empresas" })).toBeInTheDocument();
    },
  );

  it("escritório vazio → progresso real, 'Abrir formulário' na primeira empresa", async () => {
    await renderPage();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("0 de 3 passos concluídos")).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Abrir formulário: Cadastrar a primeira empresa",
      }),
    ).toHaveAttribute("href", "/companies/new?onboarding=1");
    expect(screen.getByText(/Nenhuma empresa cadastrada ainda/)).toBeInTheDocument();
    expect(mockedTrail).not.toHaveBeenCalled();
  });

  it("o opcional (equipe) continua a numeração e não entra no percentual", async () => {
    await renderPage();
    const numbers = screen
      .getAllByTestId("trail-step-number")
      .map((el) => el.textContent);
    expect(numbers).toEqual(["1", "2", "3", "4"]);
    expect(screen.getByText(/Opcionais — 0 de 1 concluídos/)).toHaveClass(
      "text-text-muted",
    );
    expect(within(card("team")).getByText(/Disponível no plano Pro/)).toBeInTheDocument();
  });

  it("PGR em rascunho não conclui o escritório; publicado conclui", async () => {
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress({ companies: 1, enabledServices: 1, pgrs: 1 }),
    });
    const { unmount } = render(
      await GettingStartedPage({ searchParams: Promise.resolve({}) }),
    );
    expect(card("first_document")).toHaveAttribute("data-status", "todo");
    unmount();

    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress({ companies: 1, enabledServices: 1, publishedPgrs: 1 }),
    });
    await renderPage();
    expect(card("first_document")).toHaveAttribute("data-status", "done");
    expect(
      screen.getByText(/já tem o primeiro documento disponível/),
    ).toBeInTheDocument();
  });

  it("colaborador: 'Aguardando o administrador', sem link de serviços", async () => {
    mockedProgress.mockResolvedValue({
      ok: true,
      data: trailProgress({ companies: 1 }, { role: "collaborator" }),
    });
    await renderPage();
    const service = card("service_enabled");
    expect(
      within(service).getByText("Aguardando o administrador do escritório"),
    ).toBeInTheDocument();
    expect(within(service).queryByRole("link")).toBeNull();
  });
});

describe("lista de empresas", () => {
  it("falha na lista → alerta próprio; o escritório continua", async () => {
    mockedList.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "falha" },
    });
    await renderPage();
    expect(
      within(screen.getByRole("alert")).getByText(/carregar as empresas da Trilha/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nenhuma empresa cadastrada/)).toBeNull();
    expect(card("company")).toBeInTheDocument();
  });

  it("resumo por serviço e link para a trilha de cada empresa; com várias, nenhuma abre sozinha", async () => {
    listOf(
      summary(A, "Alfa Fictícia", { pgrEnabled: 1 }),
      summary(B, "Beta Fictícia", {}),
    );
    await renderPage();
    expect(screen.getByRole("link", { name: "Alfa Fictícia" })).toHaveAttribute(
      "href",
      `/getting-started?company=${A}#trilha-da-empresa`,
    );
    const alfa = screen.getByTestId(`trail-company-${A}`);
    expect(within(alfa).getByText("PGR: 10%")).toBeInTheDocument();
    expect(within(alfa).getByText("Medicina: Não habilitado")).toBeInTheDocument();
    expect(
      within(screen.getByTestId(`trail-company-${B}`)).getByText("PGR: Não habilitado"),
    ).toBeInTheDocument();
    expect(mockedTrail).not.toHaveBeenCalled();
  });

  // Revisão P4 · P2-4: a página aberta e a empresa aberta sobrevivem aos dois links.
  it("paginação preserva a empresa aberta; o link da empresa preserva a página", async () => {
    const rows = [summary(A, "Alfa Fictícia", DRAFT), summary(B, "Beta Fictícia", {})];
    mockedList.mockResolvedValue({ ok: true, data: { rows, total: 45 } });
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(A, "Alfa Fictícia", DRAFT),
    });
    await renderPage({ page: "2", company: A });
    expect(screen.getByRole("link", { name: "Beta Fictícia" })).toHaveAttribute(
      "href",
      `/getting-started?page=2&company=${B}#trilha-da-empresa`,
    );
    expect(screen.getByRole("link", { name: "← Anteriores" })).toHaveAttribute(
      "href",
      `/getting-started?company=${A}#empresas`,
    );
    expect(screen.getByRole("link", { name: "Próximas →" })).toHaveAttribute(
      "href",
      `/getting-started?page=3&company=${A}#empresas`,
    );
  });

  it("com uma empresa só, a trilha dela já abre", async () => {
    listOf(summary(A, "Alfa Fictícia", DRAFT));
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(A, "Alfa Fictícia", DRAFT),
    });
    await renderPage();
    expect(mockedTrail).toHaveBeenCalledWith(A);
    expect(screen.getByText("Trilha da empresa — Alfa Fictícia")).toBeInTheDocument();
  });
});

describe("trilha da empresa (?company=)", () => {
  beforeEach(() =>
    listOf(summary(A, "Alfa Fictícia", DRAFT), summary(B, "Beta Fictícia", {})),
  );

  it("outro tenant ou fora do escopo → 'não encontrada', sem nenhuma etapa", async () => {
    mockedTrail.mockResolvedValue({
      ok: false,
      error: { code: "NOT_FOUND", message: "Não encontrado." },
    });
    await renderPage({ company: B });
    expect(mockedTrail).toHaveBeenCalledWith(B);
    expect(
      screen.getByText("Empresa não encontrada ou fora do seu acesso"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("trail-track-pgr")).toBeNull();
  });

  it("PGR em rascunho: P10 com a conferência e 'Publicar' ainda bloqueado", async () => {
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(A, "Alfa Fictícia", DRAFT),
    });
    await renderPage({ company: A });
    expect(card("pgr.draft")).toHaveAttribute("data-status", "done");
    expect(card("pgr.published")).toHaveAttribute("data-status", "blocked");
    expect(
      within(card("pgr.signed")).getByRole("link", {
        name: "Pedir assinatura: Assinar o PGR",
      }),
    ).toHaveAttribute("href", `/pgr/${PGR_A}?tab=signature`);
    expect(screen.getByText("8 de 10 etapas essenciais concluídas")).toBeInTheDocument();
    expect(
      within(card("pgr.signed")).getByRole("button", {
        name: "Conferir o preenchimento do PGR",
      }),
    ).toBeInTheDocument();
  });

  it("a conferência reusa getPgrReadinessAction e lista as pendências com link", async () => {
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(A, "Alfa Fictícia", DRAFT),
    });
    mockedReadiness.mockResolvedValue({
      ok: true,
      data: {
        ready: false,
        blockingCount: 1,
        warningCount: 0,
        issues: [
          {
            code: "no_job_roles",
            message: "Vincule as funções ao GES.",
            context: "GES Fictício",
            href: "/ges/g1/edit",
            severity: "blocking",
          },
        ],
        notice: "",
        sourceSha256: "x",
      },
    } as Awaited<ReturnType<typeof getPgrReadinessAction>>);
    await renderPage({ company: A });
    fireEvent.click(
      within(card("pgr.signed")).getByRole("button", {
        name: "Conferir o preenchimento do PGR",
      }),
    );
    await waitFor(() => expect(mockedReadiness).toHaveBeenCalledWith(PGR_A));
    expect(await screen.findByText(/Vincule as funções ao GES/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Corrigir" })).toHaveAttribute(
      "href",
      "/ges/g1/edit",
    );
  });

  it("PGR publicado: o serviço conclui; sem conferência", async () => {
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(A, "Alfa Fictícia", { ...DRAFT, refSigned: 1, refPublished: 1 }),
    });
    await renderPage({ company: A });
    expect(screen.getByText(/PGR publicado: as etapas essenciais/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Conferir/ })).toBeNull();
  });

  it("serviço desabilitado: só a etapa 'Habilitar'; Medicina sem a trilha M", async () => {
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(B, "Beta Fictícia", {}),
    });
    await renderPage({ company: B });
    const pgr = screen.getByTestId("trail-track-pgr");
    expect(pgr).toHaveAttribute("data-state", "not_enabled");
    expect(
      within(pgr)
        .getAllByTestId(/^trail-step-(?!number)/)
        .map((el) => el.dataset.testid),
    ).toEqual(["trail-step-pgr.enable"]);
    expect(
      within(pgr).getByRole("link", { name: "Gerenciar serviços: Habilitar o PGR" }),
    ).toHaveAttribute("href", `/companies/${B}/services?onboarding=1`);
    const medicine = screen.getByTestId("trail-track-medicine");
    expect(within(medicine).getByTestId("trail-step-med.enable")).toBeInTheDocument();
  });

  it("colaborador: nenhum link de etapa leva a 'Serviços' (só o administrador habilita)", async () => {
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(B, "Beta Fictícia", {}, { role: "collaborator" }),
    });
    await renderPage({ company: B });
    const hrefs = screen.getAllByRole("link").map((l) => l.getAttribute("href"));
    expect(hrefs.some((href) => href?.includes("/services"))).toBe(false);
    expect(
      within(screen.getByTestId("trail-track-pgr")).getByText(
        "Aguardando o administrador do escritório",
      ),
    ).toBeInTheDocument();
  });

  it("erro isolado por serviço: falha nos fatos do PGR não esconde a Medicina", async () => {
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(
        A,
        "Alfa Fictícia",
        { ...DRAFT, medicineEnabled: 1 },
        { failed: ["pgr", "approval"] },
      ),
    });
    await renderPage({ company: A });
    expect(card("pgr.ges")).toHaveAttribute("data-status", "done");
    const draft = card("pgr.draft");
    expect(draft).toHaveAttribute("data-status", "error");
    expect(within(draft).getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      `/getting-started?company=${A}#trilha-da-empresa`,
    );
    expect(screen.getByTestId("trail-track-medicine")).toHaveAttribute(
      "data-state",
      "active",
    );
    expect(screen.queryByText(/PGR publicado: as etapas/)).toBeNull();
  });

  it("falha nos serviços: 'não verificado', nunca 'não habilitado'", async () => {
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(A, "Alfa Fictícia", DRAFT, { failed: ["services"] }),
    });
    await renderPage({ company: A });
    const pgr = screen.getByTestId("trail-track-pgr");
    expect(pgr).toHaveAttribute("data-state", "error");
    expect(
      within(pgr).getByText(/Não foi possível verificar este serviço agora/),
    ).toBeInTheDocument();
    expect(within(pgr).queryByText(/não está habilitado/)).toBeNull();
  });

  it("fora da área do colaborador: o serviço avisa e não mostra etapas", async () => {
    mockedTrail.mockResolvedValue({
      ok: true,
      data: companyTrail(
        A,
        "Alfa Fictícia",
        { ...DRAFT, medicineEnabled: 1 },
        { role: "collaborator", areas: ["health"] },
      ),
    });
    await renderPage({ company: A });
    const pgr = screen.getByTestId("trail-track-pgr");
    expect(within(pgr).getByText(/Fora do seu acesso/)).toBeInTheDocument();
    expect(within(pgr).queryByTestId(/^trail-step-pgr/)).toBeNull();
  });

  it("falha ao ler a trilha da empresa → alerta com Tentar novamente na mesma empresa", async () => {
    mockedTrail.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "falha" },
    });
    await renderPage({ company: A });
    expect(
      screen.getByText("Não foi possível carregar a trilha da empresa"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      `/getting-started?company=${A}`,
    );
  });
});
