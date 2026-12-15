/**
 * Revisão P2-2 da P6: o texto da situação do estado (link expirado, pedido cancelado, falta a
 * assinatura) é informação para todos — não pode existir só no `aria-label`. Os painéis de
 * assinatura do PGR, da OS e da entrega de EPI mostram esse texto visível. Dados fictícios.
 */
import { render, screen } from "@testing-library/react";

jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock("@/shared/server/actions/pgr/pgr-signature", () => ({
  createPgrSignatureRequestAction: jest.fn(),
  getPgrSignatureViewAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/safety/service-order-signature", () => ({
  createServiceOrderSignatureRequestAction: jest.fn(),
  getServiceOrderSignatureViewAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/epi-deliveries", () => ({
  generateSignTokenAction: jest.fn(),
  getDeliveryAction: jest.fn(),
  signDeliveryManualAction: jest.fn(),
}));
jest.mock("@/shared/ui/signature/QrCode", () => ({ QrCode: () => null }));

import { DeliverySignature } from "@/app/(protected)/employees/[id]/_components/delivery-signature";
import { PgrSignaturePanel } from "@/app/(protected)/pgr/[id]/_components/pgr-signature-panel";
import { ServiceOrderSignaturePanel } from "@/app/(protected)/service-orders/[id]/_components/signature-panel";

const view = <S extends string>(state: S) => ({
  state,
  requestId: null,
  signedAt: null,
  signerName: null,
  expiresAt: null,
});

describe("texto da situação visível, não só no aria-label", () => {
  it.each([
    ["expired", /expirou/],
    ["cancelled", /cancelado/],
  ] as const)("PGR com pedido %s", (state, text) => {
    render(<PgrSignaturePanel pgrId="p1" signature={view(state)} />);
    expect(screen.getByText(text)).toBeVisible();
  });

  it.each([
    ["expired", /expirou/],
    ["cancelled", /cancelado/],
  ] as const)("OS com pedido %s", (state, text) => {
    render(<ServiceOrderSignaturePanel serviceOrderId="o1" signature={view(state)} />);
    expect(screen.getByText(text)).toBeVisible();
  });

  it("entrega de EPI aguardando assinatura", () => {
    render(
      <DeliverySignature deliveryId="d1" signatureStatus="pending" signedAt={null} />,
    );
    expect(screen.getByText(/falta a assinatura do trabalhador/)).toBeVisible();
  });
});
