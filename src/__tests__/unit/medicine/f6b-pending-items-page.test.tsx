/**
 * F6b (NOB-110, revisão): em /pending-items, os termos de transferência de prontuários aparecem
 * uma vez cada, com ou sem indicações de CAT (antes ficavam aninhados no laço das CATs: sumiam
 * sem CAT e duplicavam com duas).
 */
import { render, screen } from "@testing-library/react";

jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
const summary = jest.fn();
const pending = jest.fn();
jest.mock("@/shared/server/actions/platform/dashboard", () => ({
  getDashboardSummaryAction: () => summary(),
}));
jest.mock("@/shared/server/actions/platform/pending-items", () => ({
  getPendingItemsAction: () => pending(),
}));
jest.mock("@/shared/server/actions/platform/team", () => ({
  listTeamMembers: async () => ({ ok: true, data: { total: 1 } }),
}));

import PendingItemsPage from "@/app/(protected)/pending-items/page";

const zeros = new Proxy({}, { get: () => 0 });
const itemsWith = (extra: Record<string, unknown>) =>
  new Proxy(extra, {
    get: (target, key: string) =>
      key in target ? target[key] : key.endsWith("Total") ? 0 : [],
  });
const term = {
  id: "t1",
  primary: "Empresa Fictícia",
  secondary: "Aguardando o aceite do sucessor",
  href: "/custody-transfers/t1",
};
const cat = (id: string) => ({
  id,
  primary: "Fulano Fictício",
  secondary: "Acidente de trabalho",
  href: "/employees/e1",
});

async function renderWith(extra: Record<string, unknown>) {
  summary.mockResolvedValue({ ok: true, data: { pending: zeros } });
  pending.mockResolvedValue({ ok: true, data: itemsWith(extra) });
  render(await PendingItemsPage({ searchParams: Promise.resolve({}) }));
}

describe("/pending-items — termo de transferência", () => {
  it("aparece sem nenhuma indicação de CAT", async () => {
    await renderWith({
      custodyTransfersPending: [term],
      custodyTransfersPendingTotal: 1,
    });
    expect(
      screen.getAllByText("Termo de transferência de prontuários: Empresa Fictícia"),
    ).toHaveLength(1);
  });

  it("aparece uma vez só com duas indicações de CAT", async () => {
    await renderWith({
      custodyTransfersPending: [term],
      custodyTransfersPendingTotal: 1,
      catNoticesPending: [cat("c1"), cat("c2")],
      catNoticesPendingTotal: 2,
    });
    expect(
      screen.getAllByText("Termo de transferência de prontuários: Empresa Fictícia"),
    ).toHaveLength(1);
  });
});
