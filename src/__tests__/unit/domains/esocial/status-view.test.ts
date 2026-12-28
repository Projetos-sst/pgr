/**
 * NOB-110 (revisão F12R, P1): nunca houve transmissão ao eSocial. O rótulo do status é derivado
 * na leitura de status + protocolo do lote (sem migration): pós-envio sem `SIMULADO-` é
 * "Registro anterior: não houve transmissão" (neutro), com `SIMULADO-` é "Simulação" (âmbar), e
 * nada sai verde. Conformidade sempre "—". Fictício.
 */
import {
  esocialConformityView,
  esocialEventStatusView,
  esocialSystemRecordText,
  isSimulationProtocol,
  toEventListItem,
} from "@/shared/domains/esocial/events";

const LEGACY = "Registro anterior: não houve transmissão";

describe("esocialEventStatusView", () => {
  it.each(["sent", "accepted", "rejected", "error"])(
    "%s sem protocolo SIMULADO- (PROT- antigo ou sem lote) → registro anterior, neutro",
    (status) => {
      for (const protocolNumber of ["PROT-abc123", null, undefined, ""])
        expect(esocialEventStatusView({ status, protocolNumber })).toEqual({
          label: LEGACY,
          tone: "neutral",
          origin: "legacy",
        });
    },
  );

  it.each(["sent", "accepted"])("%s com SIMULADO- → Simulação, âmbar", (status) => {
    expect(esocialEventStatusView({ status, protocolNumber: "SIMULADO-abc" })).toEqual({
      label: "Simulação",
      tone: "amber",
      origin: "simulation",
    });
  });

  it("rascunho e pendente mantêm o rótulo local; nenhum status é verde", () => {
    expect(esocialEventStatusView({ status: "draft" })).toEqual({
      label: "Rascunho",
      tone: "neutral",
      origin: "local",
    });
    expect(esocialEventStatusView({ status: "pending" })).toEqual({
      label: "Pendente",
      tone: "amber",
      origin: "local",
    });
    for (const status of ["draft", "pending", "sent", "accepted", "rejected", "error"])
      for (const protocolNumber of [null, "PROT-1", "SIMULADO-1"]) {
        const view = esocialEventStatusView({ status, protocolNumber });
        expect(view.tone).not.toBe("green");
        expect(view.label).not.toMatch(/^(Enviado|Aceito|Rejeitado|Erro)$/);
      }
  });

  it("o prefixo precisa estar no início", () => {
    expect(isSimulationProtocol("SIMULADO-x")).toBe(true);
    expect(isSimulationProtocol("PROT-SIMULADO-x")).toBe(false);
    expect(isSimulationProtocol(null)).toBe(false);
  });

  it("toEventListItem usa a mesma regra (lista, painel e relatório)", () => {
    const item = toEventListItem({
      id: "e1",
      eventType: "S-2220",
      status: "accepted",
      referenceId: null,
      batchId: "b1",
      protocolNumber: "PROT-1",
      createdAt: "2026-11-01T10:00:00.000Z",
    });
    expect([item.statusLabel, item.statusTone]).toEqual([LEGACY, "neutral"]);
  });
});

describe("esocialSystemRecordText (bloco 'Registro do sistema')", () => {
  it("registro antigo não repete o aceite gravado pelo fluxo falso", () => {
    expect(
      esocialSystemRecordText({
        status: "accepted",
        protocolNumber: "PROT-1",
        governmentResponse: "Evento aceito pelo eSocial.",
      }),
    ).toBe("Registro anterior: não houve transmissão ao eSocial.");
  });

  it("simulação mostra o texto já rotulado; sem envio e sem texto → nada", () => {
    expect(
      esocialSystemRecordText({
        status: "accepted",
        protocolNumber: "SIMULADO-1",
        governmentResponse: "Simulação local: nenhum evento foi transmitido ao eSocial.",
      }),
    ).toBe("Simulação local: nenhum evento foi transmitido ao eSocial.");
    expect(
      esocialSystemRecordText({ status: "draft", governmentResponse: null }),
    ).toBeNull();
  });
});

describe("esocialConformityView", () => {
  it("sem contratação (e na simulação) mostra '—' com explicação, nunca percentual", () => {
    expect(esocialConformityView("not_contracted")).toEqual({
      value: "—",
      hint: "Sem retorno do eSocial: transmissão não contratada",
    });
    expect(esocialConformityView("simulation")).toEqual({
      value: "—",
      hint: "Simulação local: sem retorno do eSocial",
    });
  });
});
