/**
 * NOB-110 (F6b, lacuna 9): comunicação Medicina → PGR (NR-7 7.5.5, 7.5.19.4 e 7.5.19.5 d).
 * Reprodução: o médico não tinha canal para informar o PGR e o plano de ação não aceitava a
 * comunicação como origem. Regras puras: escopo de grupo (nunca trabalhador), CPF recusado,
 * situação derivada dos eventos, transições e aviso de grupo pequeno. Dados fictícios.
 */
import {
  ACTION_PLAN_ORIGIN_TYPES,
  originTypeLabel,
} from "@/shared/domains/safety/action-plan-origin";
import {
  allowedCommunicationEvents,
  containsCpf,
  deriveCommunicationStatus,
  pgrCommunicationEventSchema,
  pgrCommunicationInputSchema,
  SMALL_GROUP_THRESHOLD,
  smallGroupWarning,
} from "@/shared/domains/medicine/pgr-communication";

const GES = "aaaaaaaa-0000-4000-8000-0000000000a1";
const valid = {
  basis: "excessive_exposure",
  scopeKind: "ges",
  scopeId: GES,
  subject: "Exposição a ruído no GES Produção",
  description:
    "Resultados de audiometria do grupo sugerem exposição acima do previsto no inventário.",
  destination: "internal_pgr",
};

describe("F6b · comunicação Medicina → PGR (lacuna 9)", () => {
  it("o plano de ação aceita a comunicação da Medicina como origem", () => {
    expect(ACTION_PLAN_ORIGIN_TYPES).toContain("medical_communication");
    expect(originTypeLabel("medical_communication")).toBe("Comunicação da Medicina");
  });

  it("aceita comunicação de grupo e recusa campo de trabalhador", () => {
    expect(pgrCommunicationInputSchema.safeParse(valid).success).toBe(true);
    expect(
      pgrCommunicationInputSchema.safeParse({ ...valid, employeeId: GES }).success,
    ).toBe(false);
    expect(
      pgrCommunicationInputSchema.safeParse({ ...valid, scopeKind: "employee" }).success,
    ).toBe(false);
  });

  it("recusa CPF no assunto e na descrição", () => {
    expect(containsCpf("Trabalhador 123.456.789-09 com perda")).toBe(true);
    expect(containsCpf("CPF 12345678909")).toBe(true);
    expect(containsCpf("GES Produção, 12 trabalhadores")).toBe(false);
    const r = pgrCommunicationInputSchema.safeParse({
      ...valid,
      description: `${valid.description} Caso 123.456.789-09.`,
    });
    expect(r.success).toBe(false);
    expect(
      pgrCommunicationInputSchema.safeParse({ ...valid, subject: "Caso 12345678909" })
        .success,
    ).toBe(false);
  });

  it("limites de tamanho do assunto e da descrição", () => {
    expect(
      pgrCommunicationInputSchema.safeParse({ ...valid, subject: "Abc" }).success,
    ).toBe(false);
    expect(
      pgrCommunicationInputSchema.safeParse({ ...valid, description: "curta" }).success,
    ).toBe(false);
  });

  it("situação derivada dos eventos, terminais por último", () => {
    expect(deriveCommunicationStatus([])).toBe("sent");
    expect(deriveCommunicationStatus([{ kind: "acknowledged" }])).toBe("acknowledged");
    expect(
      deriveCommunicationStatus([{ kind: "acknowledged" }, { kind: "responded" }]),
    ).toBe("responded");
    expect(deriveCommunicationStatus([{ kind: "delivered_externally" }])).toBe(
      "delivered",
    );
    expect(
      deriveCommunicationStatus([{ kind: "acknowledged" }, { kind: "closed" }]),
    ).toBe("closed");
    expect(deriveCommunicationStatus([{ kind: "cancelled" }])).toBe("cancelled");
  });

  it("transições: cancelar só antes da ciência; destino define os eventos", () => {
    expect(allowedCommunicationEvents("sent", "internal_pgr")).toEqual(
      expect.arrayContaining(["acknowledged", "responded", "cancelled"]),
    );
    expect(allowedCommunicationEvents("sent", "internal_pgr")).not.toContain(
      "delivered_externally",
    );
    expect(allowedCommunicationEvents("acknowledged", "internal_pgr")).not.toContain(
      "cancelled",
    );
    expect(allowedCommunicationEvents("sent", "external_pgr")).toEqual(
      expect.arrayContaining(["delivered_externally", "cancelled"]),
    );
    expect(allowedCommunicationEvents("sent", "external_pgr")).not.toContain(
      "acknowledged",
    );
    expect(allowedCommunicationEvents("closed", "internal_pgr")).toEqual([]);
    expect(allowedCommunicationEvents("cancelled", "external_pgr")).toEqual([]);
  });

  it("evento: resposta e envio externo exigem nota; envio externo exige data", () => {
    expect(pgrCommunicationEventSchema.safeParse({ kind: "responded" }).success).toBe(
      false,
    );
    expect(
      pgrCommunicationEventSchema.safeParse({
        kind: "responded",
        note: "Inventário revisado no GES Produção.",
      }).success,
    ).toBe(true);
    expect(
      pgrCommunicationEventSchema.safeParse({
        kind: "delivered_externally",
        note: "E-mail ao responsável pelo PGR externo.",
      }).success,
    ).toBe(false);
    expect(
      pgrCommunicationEventSchema.safeParse({
        kind: "acknowledged",
        note: "Ciente, 123.456.789-09.",
      }).success,
    ).toBe(false);
  });

  it("aviso de grupo pequeno sem bloqueio", () => {
    expect(SMALL_GROUP_THRESHOLD).toBe(3);
    expect(smallGroupWarning(2)).toMatch(/identificar/);
    expect(smallGroupWarning(0)).toMatch(/identificar/);
    expect(smallGroupWarning(3)).toBeNull();
  });
});

// Revisão independente (P2): o link da origem do plano de ação vai para a comunicação.
import { actionPlanOriginHref } from "@/shared/domains/safety/action-plan-origin";

describe("actionPlanOriginHref", () => {
  it("comunicação da Medicina leva à página da comunicação na empresa", () => {
    expect(
      actionPlanOriginHref({
        type: "medical_communication",
        id: "m1",
        companyId: "c1",
        removed: false,
      }),
    ).toBe("/companies/c1/pgr-communications/m1");
  });
  it("risco e incidente mantêm as rotas; removida não tem link", () => {
    expect(actionPlanOriginHref({ type: "risk", id: "r1", removed: false })).toBe(
      "/risks/r1",
    );
    expect(actionPlanOriginHref({ type: "incident", id: "i1", removed: false })).toBe(
      "/incidents/i1",
    );
    expect(
      actionPlanOriginHref({ type: "medical_communication", id: "m1", removed: true }),
    ).toBeNull();
  });
});
