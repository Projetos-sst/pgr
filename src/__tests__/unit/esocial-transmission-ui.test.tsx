/**
 * NOB-110 (revisão F9, P0): a tela do eSocial não sugere transmissão real. Sem contratação, o
 * envio e a consulta de retorno ficam desabilitados com o motivo; na simulação local, selo
 * "Simulação" visível; o painel não chama de "Transmitidos"; o ambiente "Produção" avisa que não
 * há transmissão. Fictício.
 */
import { fireEvent, render, screen } from "@testing-library/react";

jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock("@/shared/server/actions/esocial/events", () => ({
  generateReportAction: jest.fn(),
  queryBatchReturnAction: jest.fn(),
  sendBatchAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/esocial/config", () => ({
  saveEsocialConfigAction: jest.fn(),
}));

import { EsocialDashboardPanel } from "@/app/(protected)/esocial/_components/esocial-dashboard";
import { EventsTable } from "@/app/(protected)/esocial/_components/events-table";
import { EsocialConfigForm } from "@/app/(protected)/esocial/config/_components/esocial-config-form";
import type { EventListItem } from "@/shared/domains/esocial/events";

const event: EventListItem = {
  id: "e1",
  eventType: "S-2210",
  eventTypeLabel: "CAT",
  description: "Comunicação de Acidente de Trabalho",
  status: "pending",
  statusLabel: "Pendente",
  referenceId: null,
  employeeName: null,
  batchId: null,
  sentAt: null,
  protocolNumber: null,
  createdAt: "2026-12-01T10:00:00.000Z",
};
const sentBatch = {
  id: "b1",
  protocolNumber: "SIMULADO-abc",
  status: "sent",
  createdAt: "2026-12-01T10:00:00.000Z",
};

describe("EventsTable: transmissão", () => {
  it("não contratada: envio e retorno desabilitados com o motivo; sem selo de simulação", () => {
    render(
      <EventsTable
        events={[event]}
        batches={[sentBatch]}
        transmission="not_contracted"
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar evento" }));
    const send = screen.getByRole("button", { name: /Enviar selecionados/ });
    expect(send).toBeDisabled();
    expect(screen.getByRole("button", { name: "Consultar retorno" })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(/transmissão não contratada/i);
    expect(screen.getByRole("note")).toHaveTextContent(/XML de rascunho/);
    expect(screen.queryByText("Simulação")).toBeNull();
    // O relatório (XML de rascunho) continua disponível.
    expect(screen.getByRole("button", { name: "Gerar relatório" })).toBeEnabled();
  });

  it("simulação local: selo visível e envio habilitado com seleção", () => {
    render(
      <EventsTable events={[event]} batches={[sentBatch]} transmission="simulation" />,
    );
    expect(screen.getByText("Simulação")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar evento" }));
    expect(screen.getByRole("button", { name: /Enviar selecionados/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Consultar retorno" })).toBeEnabled();
    expect(screen.getByRole("note")).toHaveTextContent(/nada é transmitido/i);
  });
});

describe("EsocialDashboardPanel: sem rótulo de envio real", () => {
  const data = {
    transmitted: 3,
    pending: 1,
    failed: 0,
    total: 4,
    conformityPercent: null,
    byType: [],
    recent: [],
  };
  it("não contratada e simulação: nunca 'Transmitidos'", () => {
    const { rerender } = render(
      <EsocialDashboardPanel data={data} transmission="not_contracted" />,
    );
    expect(screen.queryByText("Transmitidos")).toBeNull();
    expect(screen.queryByText("Enviados ao eSocial")).toBeNull();
    expect(screen.getByText(/transmissão não contratada/i)).toBeInTheDocument();
    rerender(<EsocialDashboardPanel data={data} transmission="simulation" />);
    expect(screen.queryByText("Transmitidos")).toBeNull();
    expect(screen.getByText(/Simulação local/)).toBeInTheDocument();
  });
});

describe("EsocialConfigForm: ambiente", () => {
  it("Produção avisa que não há transmissão", () => {
    render(
      <EsocialConfigForm config={null} counts={{ pending: 0, sent: 0, total: 0 }} />,
    );
    expect(screen.getByRole("note")).toHaveTextContent(/não há transmissão/i);
    fireEvent.click(screen.getByRole("button", { name: "Produção" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Produção selecionada.*nenhum evento é enviado/,
    );
  });
});
