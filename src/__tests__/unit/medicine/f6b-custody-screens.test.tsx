/**
 * F6b (NOB-110, lacuna 3): telas do termo de transferência de prontuários. Erro aparece como erro
 * (nunca vazio); termo manual só para quem recebe a lista (owner); eventos só os disponíveis.
 */
import { render, screen } from "@testing-library/react";

jest.mock("@/shared/server/actions/medicine/custody-transfers", () => ({
  openCustodyTransferAction: jest.fn(),
  recordCustodyTransferEventAction: jest.fn(),
}));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

import { CustodyTransfersSection } from "@/app/(protected)/companies/[id]/pcmso-coordinator/custody-transfers-section";
import { CustodyEvents } from "@/app/(protected)/custody-transfers/[id]/custody-events";
import type { CustodyTransferView } from "@/shared/domains/medicine/custody-transfer";

const term: CustodyTransferView = {
  id: "t1",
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

describe("CustodyTransfersSection", () => {
  it("erro de carga aparece como erro, nunca como vazio", () => {
    render(
      <CustodyTransfersSection
        companyId="c1"
        items={[]}
        loadError="falhou"
        withoutTerm={null}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("falhou");
    expect(screen.queryByText("Nenhum termo de transferência.")).toBeNull();
  });

  it("lista contagens e situação; termo manual só com designações sem termo", () => {
    const { rerender } = render(
      <CustodyTransfersSection
        companyId="c1"
        items={[term]}
        loadError={null}
        withoutTerm={null}
      />,
    );
    expect(screen.getByText(/2\s+trabalhador\(es\), 5 exame\(s\)/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Termo de 01\/12\/2026/ })).toHaveAttribute(
      "href",
      "/custody-transfers/t1",
    );
    expect(screen.queryByText("Abrir termo de designação anterior")).toBeNull();
    rerender(
      <CustodyTransfersSection
        companyId="c1"
        items={[term]}
        loadError={null}
        withoutTerm={[
          {
            id: "a1",
            medicoName: "Dra. Antiga",
            startsOn: "2025-01-01",
            endsOn: "2025-06-30",
          },
        ]}
      />,
    );
    expect(screen.getByText("Abrir termo de designação anterior")).toBeInTheDocument();
    // §13 (revisão F6, P3): as notas vão para o termo e o PDF.
    expect(screen.getByText(/não cite trabalhador nem dado clínico/)).toBeInTheDocument();
  });
});

describe("CustodyEvents", () => {
  it("nada sem evento disponível; só os disponíveis", () => {
    const { container, rerender } = render(
      <CustodyEvents transferId="t1" availableEvents={[]} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <CustodyEvents transferId="t1" availableEvents={["accepted", "not_received"]} />,
    );
    expect(document.querySelectorAll("details")).toHaveLength(2);
    expect(screen.queryByText("Guarda pela organização")).toBeNull();
  });
});

// Revisão independente (P2/nit): falha ao carregar as designações sem termo aparece como erro.
describe("CustodyTransfersSection: falha nas designações sem termo", () => {
  it("mostra o erro", () => {
    render(
      <CustodyTransfersSection
        companyId="c1"
        items={[term]}
        loadError={null}
        withoutTerm={null}
        withoutTermError="falha nas designações"
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("falha nas designações");
  });
});
