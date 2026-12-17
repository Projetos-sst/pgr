/**
 * §13, resíduo 8 (NOB-110): a tela do termo de transferência de prontuários oferece o PDF do termo
 * (rota binária do REST). Sem o termo (erro de carga), não há botão. Fictício.
 */
import { render, screen } from "@testing-library/react";

jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/medicine/custody-transfers", () => ({
  getCustodyTransferAction: jest.fn(),
  recordCustodyTransferEventAction: jest.fn(),
}));
jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useRouter: () => ({ refresh: jest.fn() }),
}));

import CustodyTransferPage from "@/app/(protected)/custody-transfers/[id]/page";
import type { CustodyTransferView } from "@/shared/domains/medicine/custody-transfer";
import { getCustodyTransferAction } from "@/shared/server/actions/medicine/custody-transfers";

const ID = "aaaaaaaa-0000-4000-8000-0000000000f1";
const term: CustodyTransferView = {
  id: ID,
  companyId: "c1",
  fromMedicoName: "Dra. Anterior",
  toMedicoName: "Dr. Sucessor",
  transferOn: "2026-12-01",
  counts: { employees: 2, exams: 5 },
  inventorySha256: "a".repeat(64),
  physicalArchiveNote: null,
  custodianNote: null,
  openedAt: "2026-12-01T10:00:00.000Z",
  status: "pending_acceptance",
  statusLabel: "Aguardando o aceite do sucessor",
  events: [],
  items: null,
  availableEvents: [],
};

const renderPage = async () =>
  render(await CustodyTransferPage({ params: Promise.resolve({ id: ID }) }));

describe("CustodyTransferPage: PDF do termo", () => {
  it("botão aponta para a rota binária do termo", async () => {
    jest
      .mocked(getCustodyTransferAction)
      .mockResolvedValue({ ok: true, data: term } as never);
    await renderPage();
    expect(screen.getByRole("link", { name: "Baixar PDF do termo" })).toHaveAttribute(
      "href",
      `/api/v1/custody-transfers/${ID}/pdf`,
    );
  });

  it("erro de carga: sem botão", async () => {
    jest.mocked(getCustodyTransferAction).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Sem acesso." },
    } as never);
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Sem acesso.");
    expect(screen.queryByRole("link", { name: "Baixar PDF do termo" })).toBeNull();
  });
});
