/**
 * NOB-110 (F6b, lacuna 3): transferência formal de prontuários (NR-7 7.6.1.2). Reprodução: trocar
 * o coordenador do PCMSO não deixava termo nem registro da passagem. Regras puras: situação
 * derivada, eventos possíveis por situação e por sucessor, nota obrigatória, inventário estável.
 * Dados fictícios.
 */
import {
  allowedCustodyEvents,
  canLinkSuccessor,
  hasCustodySuccessor,
  custodyEventSchema,
  deriveCustodyStatus,
  inventoryDigestSource,
  inventoryCounts,
  openCustodyTransferSchema,
} from "@/shared/domains/medicine/custody-transfer";
import { coordinatorClosingSchema } from "@/shared/domains/medicine/pcmso-coordinators";

const A = "aaaaaaaa-0000-4000-8000-0000000000e1";
const B = "aaaaaaaa-0000-4000-8000-0000000000e2";

describe("situação do termo", () => {
  it("sem evento: aguarda aceite (com sucessor) ou a guarda (sem sucessor)", () => {
    expect(deriveCustodyStatus(true, [])).toBe("pending_acceptance");
    expect(deriveCustodyStatus(false, [])).toBe("pending_custody");
  });
  it("o último evento decide", () => {
    expect(
      deriveCustodyStatus(true, [{ kind: "not_received" }, { kind: "accepted" }]),
    ).toBe("accepted");
  });
});

describe("eventos possíveis", () => {
  it("com sucessor: aceite, aceite com ressalva, não recebido; cancelamento", () => {
    expect(allowedCustodyEvents("pending_acceptance", true)).toEqual([
      "accepted",
      "accepted_with_reservations",
      "not_received",
      "cancelled",
    ]);
    expect(allowedCustodyEvents("not_received", true)).toEqual([
      "accepted",
      "accepted_with_reservations",
      "cancelled",
    ]);
    expect(allowedCustodyEvents("accepted", true)).toEqual([]);
  });
  it("sem sucessor: guarda pela organização ou cancelamento; nunca aceite", () => {
    expect(allowedCustodyEvents("pending_custody", false)).toEqual([
      "custody_by_organization",
      "cancelled",
    ]);
    expect(allowedCustodyEvents("custody_by_organization", false)).toEqual([]);
  });
});

describe("custodyEventSchema", () => {
  it("nota obrigatória exceto no aceite simples", () => {
    expect(custodyEventSchema.safeParse({ kind: "accepted" }).success).toBe(true);
    for (const kind of [
      "accepted_with_reservations",
      "not_received",
      "custody_by_organization",
      "cancelled",
    ])
      expect(custodyEventSchema.safeParse({ kind }).success).toBe(false);
    expect(
      custodyEventSchema.safeParse({
        kind: "custody_by_organization",
        note: "Arquivo da empresa, sala 2, sob o RH.",
      }).success,
    ).toBe(true);
  });
  it("recusa CPF na nota", () => {
    expect(
      custodyEventSchema.safeParse({
        kind: "not_received",
        note: "Faltou 123.456.789-09.",
      }).success,
    ).toBe(false);
  });
});

describe("inventário", () => {
  it("contagens e origem do hash estáveis, independentes da ordem", () => {
    const rows = [
      { employeeId: B, examCount: 1 },
      { employeeId: A, examCount: 3 },
    ];
    expect(inventoryCounts(rows)).toEqual({ employees: 2, exams: 4 });
    expect(inventoryDigestSource(rows)).toBe(inventoryDigestSource([...rows].reverse()));
    expect(inventoryDigestSource(rows)).toBe(`${A}:3\n${B}:1`);
    expect(inventoryCounts([])).toEqual({ employees: 0, exams: 0 });
  });
});

describe("termo manual e encerramento", () => {
  it("abre termo de designação antiga; acervo físico opcional sem CPF", () => {
    expect(openCustodyTransferSchema.safeParse({ fromAssignmentId: A }).success).toBe(
      true,
    );
    expect(
      openCustodyTransferSchema.safeParse({
        fromAssignmentId: A,
        physicalArchiveNote: "Caixa com fichas de 123.456.789-09",
      }).success,
    ).toBe(false);
  });
  it("encerramento sem sucessor aceita o guardião (opcional)", () => {
    const parsed = coordinatorClosingSchema.parse({
      endsOn: "2026-12-01",
      endReason: "Contrato do médico encerrado.",
      custodianNote: "Guarda pela organização, arquivo do RH.",
    });
    expect(parsed.custodianNote).toBe("Guarda pela organização, arquivo do RH.");
  });
});

describe("sucessor ligado depois (revisão)", () => {
  it("successor_designated dá sucessor ao termo e volta a aguardar o aceite", () => {
    const events = [{ kind: "successor_designated" as const }];
    expect(hasCustodySuccessor(null, events)).toBe(true);
    expect(deriveCustodyStatus(true, events)).toBe("pending_acceptance");
  });
  it("liga automático só sem evento; manual também depois da guarda", () => {
    expect(canLinkSuccessor(false, [], "automatic")).toBe(true);
    const custody = [{ kind: "custody_by_organization" as const }];
    expect(canLinkSuccessor(false, custody, "automatic")).toBe(false);
    expect(canLinkSuccessor(false, custody, "manual")).toBe(true);
    expect(canLinkSuccessor(true, [], "manual")).toBe(false);
    expect(canLinkSuccessor(false, [{ kind: "cancelled" as const }], "manual")).toBe(
      false,
    );
  });
  it("o REST não aceita successor_designated", () => {
    expect(custodyEventSchema.safeParse({ kind: "successor_designated" }).success).toBe(
      false,
    );
  });
});
