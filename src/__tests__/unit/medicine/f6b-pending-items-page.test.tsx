/**
 * F6b (NOB-110) em /pending-items, no modelo de provedores (F8 · P9 + M4): o termo de
 * transferência de prontuários aparece uma vez, com ou sem indicações de CAT (antes ficava
 * aninhado no laço das CATs: sumia sem CAT e duplicava com duas). CAT, termo e comunicação ao
 * PGR aparecem com link e só contagem — sem nome de trabalhador, CID ou texto do médico. O
 * colaborador sem a área `health` não vê CAT nem termo; a comunicação ao PGR ele vê (é da equipe
 * do PGR quem dá ciência e responde). Dados fictícios.
 */
import { render, screen, within } from "@testing-library/react";

import PendingItemsPage from "@/app/(protected)/pending-items/page";
import { ACCESS_AREAS } from "@/shared/domains/platform/access-scopes";
import {
  buildPendingViews,
  planPendingProviders,
  PENDING_PROVIDERS,
  type PendingCounts,
  type PendingProviderKey,
  type PendingRead,
} from "@/shared/domains/platform/pending-providers";
import type { TrailViewer } from "@/shared/domains/platform/success-trail";
import { getPendingOverviewAction } from "@/shared/server/actions/platform/pending-items";

jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/platform/pending-items", () => ({
  getPendingOverviewAction: jest.fn(),
}));

const action = jest.mocked(getPendingOverviewAction);

const viewer = (areas: TrailViewer["areas"]): TrailViewer => ({
  role: "collaborator",
  areas,
  isOwner: false,
  linkedMedicoId: null,
  coordinatorOf: [],
});
const HEALTH = viewer(["health"]);
const SAFETY_ONLY = viewer(["safety"]);
const UNRESTRICTED = viewer(ACCESS_AREAS);

const CUSTODY = "Transferência de prontuários pendente";
const CAT = "CAT indicada pelo médico sem desfecho";
const COMMUNICATION = "Comunicação da Medicina ao PGR em aberto";

/** As leituras passam pelo domínio real: plano (canSee) → views → página. */
async function renderFor(
  who: TrailViewer,
  counts: Partial<Record<PendingProviderKey, PendingCounts>>,
) {
  const plan = planPendingProviders(who, true);
  const reads = new Map<PendingProviderKey, PendingRead>(
    PENDING_PROVIDERS.map((p) => [
      p.key,
      { ok: true, value: counts[p.key] ?? { count: 0, overdue: 0 } },
    ]),
  );
  action.mockResolvedValue({
    ok: true,
    data: { providers: buildPendingViews(plan, reads) },
  });
  return render(
    await PendingItemsPage({ searchParams: Promise.resolve({ tab: "org" }) }),
  );
}

describe("/pending-items — Medicina F6b (M4)", () => {
  beforeEach(() => action.mockReset());

  it("o termo aparece uma vez sem nenhuma indicação de CAT, com link à empresa", async () => {
    await renderFor(HEALTH, {
      custody_transfers_pending: { count: 1, overdue: 0, focus: "c1" },
    });
    const org = screen.getByRole("region", { name: "Da organização" });
    expect(within(org).getAllByRole("heading", { name: CUSTODY })).toHaveLength(1);
    expect(
      within(org).getByText("1 termo de transferência pendente"),
    ).toBeInTheDocument();
    expect(within(org).getByRole("link", { name: `Abrir: ${CUSTODY}` })).toHaveAttribute(
      "href",
      "/companies/c1/pcmso-coordinator",
    );
    // Sem CAT: o provedor aparece "em dia", não como pendência.
    expect(within(org).queryByRole("heading", { name: CAT })).toBeNull();
  });

  it("o termo aparece uma vez só com duas indicações de CAT (cada uma no seu cartão)", async () => {
    await renderFor(HEALTH, {
      custody_transfers_pending: { count: 1, overdue: 0, focus: "c1" },
      cat_notices_pending: { count: 2, overdue: 0 },
    });
    const org = screen.getByRole("region", { name: "Da organização" });
    expect(within(org).getAllByRole("heading", { name: CUSTODY })).toHaveLength(1);
    expect(within(org).getAllByRole("heading", { name: CAT })).toHaveLength(1);
    expect(within(org).getByText("2 indicações de CAT sem desfecho")).toBeInTheDocument();
    // Dois trabalhadores: o destino é o painel da Medicina (o link não escolhe uma pessoa).
    expect(within(org).getByRole("link", { name: `Abrir: ${CAT}` })).toHaveAttribute(
      "href",
      "/medicine",
    );
  });

  it("uma CAT só leva à ficha do trabalhador, sem o nome dele na tela", async () => {
    await renderFor(UNRESTRICTED, {
      cat_notices_pending: { count: 1, overdue: 0, focus: "e1" },
      medical_communications_open: { count: 1, overdue: 0, focus: "c1" },
    });
    const org = screen.getByRole("region", { name: "Da organização" });
    expect(within(org).getByRole("link", { name: `Abrir: ${CAT}` })).toHaveAttribute(
      "href",
      "/employees/e1",
    );
    expect(
      within(org).getByRole("link", { name: `Abrir: ${COMMUNICATION}` }),
    ).toHaveAttribute("href", "/companies/c1/pgr-communications");
    expect(within(org).getByText("1 comunicação em aberto")).toBeInTheDocument();
    // Só contagem: nem nome, nem natureza/CID, nem assunto da comunicação.
    expect(org.textContent).not.toMatch(/Fictício|Acidente de trabalho|J45|e1\b/);
  });

  it("colaborador só de Segurança não vê CAT nem termo (nem como 'em dia'); vê a comunicação ao PGR", async () => {
    const { container } = await renderFor(SAFETY_ONLY, {
      custody_transfers_pending: { count: 1, overdue: 0, focus: "c1" },
      cat_notices_pending: { count: 2, overdue: 0 },
      medical_communications_open: { count: 1, overdue: 0, focus: "c1" },
    });
    for (const title of [CUSTODY, CAT])
      expect(container.textContent).not.toContain(title);
    expect(screen.queryByRole("link", { name: /Abrir: (CAT|Transferência)/ })).toBeNull();
    // Ele é da equipe do PGR: é quem dá ciência e responde à comunicação.
    expect(screen.getByRole("link", { name: `Abrir: ${COMMUNICATION}` })).toHaveAttribute(
      "href",
      "/companies/c1/pgr-communications",
    );
  });
});
