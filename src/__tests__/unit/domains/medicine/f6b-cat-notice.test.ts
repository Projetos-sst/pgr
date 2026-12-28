/**
 * NOB-110 (F6b, lacuna 10): apoio à CAT e ao INSS (NR-7 7.5.19.5 a–c, 7.5.19.6). Reprodução: o
 * médico não tinha como indicar a CAT à organização. A indicação NÃO emite a CAT, não traz CID nem
 * diagnóstico (R7) e nada é inferido. Regras puras: conteúdo mínimo, recusa de CID e CPF na nota,
 * situação derivada. Dados fictícios.
 */
import {
  catNoticeEventSchema,
  catNoticeInputSchema,
  containsCid,
  deriveCatNoticeStatus,
} from "@/shared/domains/medicine/cat-notice";

const EMPLOYEE = "aaaaaaaa-0000-4000-8000-0000000000e1";
const valid = {
  employeeId: EMPLOYEE,
  nature: "occupational_disease",
  eventOn: "2026-12-01",
  leaveRecommended: true,
  socialSecurityReferralRecommended: false,
};

describe("F6b · indicação de CAT (lacuna 10)", () => {
  it("aceita só o mínimo: trabalhador, natureza, data e indicações", () => {
    expect(catNoticeInputSchema.safeParse(valid).success).toBe(true);
    expect(catNoticeInputSchema.safeParse({ ...valid, cid: "J45" }).success).toBe(false);
    expect(
      catNoticeInputSchema.safeParse({ ...valid, diagnosis: "qualquer" }).success,
    ).toBe(false);
    expect(
      catNoticeInputSchema.safeParse({ ...valid, nature: "suspected" }).success,
    ).toBe(false);
  });

  it("recusa CID e CPF na nota", () => {
    expect(containsCid("Quadro compatível com J45.0")).toBe(true);
    expect(containsCid("cid m54")).toBe(true);
    expect(containsCid("Afastamento sugerido por 20 dias")).toBe(false);
    expect(
      catNoticeInputSchema.safeParse({ ...valid, note: "Suspeita de M54." }).success,
    ).toBe(false);
    expect(
      catNoticeInputSchema.safeParse({ ...valid, note: "CPF 123.456.789-09" }).success,
    ).toBe(false);
    expect(
      catNoticeInputSchema.safeParse({
        ...valid,
        note: "Avaliar os demais expostos do setor.",
      }).success,
    ).toBe(true);
  });

  it("data do evento obrigatória e válida", () => {
    expect(
      catNoticeInputSchema.safeParse({ ...valid, eventOn: "2026-02-30" }).success,
    ).toBe(false);
  });

  it("evento: CAT registrada exige o acidente; não emitida exige o motivo", () => {
    expect(catNoticeEventSchema.safeParse({ kind: "cat_registered" }).success).toBe(
      false,
    );
    expect(
      catNoticeEventSchema.safeParse({ kind: "cat_registered", accidentId: EMPLOYEE })
        .success,
    ).toBe(true);
    expect(catNoticeEventSchema.safeParse({ kind: "not_issued" }).success).toBe(false);
    expect(
      catNoticeEventSchema.safeParse({
        kind: "not_issued",
        note: "Organização avaliou e não emitiu a CAT.",
      }).success,
    ).toBe(true);
  });

  it("situação derivada", () => {
    expect(deriveCatNoticeStatus([])).toBe("pending_employer");
    expect(deriveCatNoticeStatus([{ kind: "cat_registered" }])).toBe("cat_registered");
    expect(deriveCatNoticeStatus([{ kind: "not_issued" }])).toBe("not_issued");
    expect(deriveCatNoticeStatus([{ kind: "cancelled" }])).toBe("cancelled");
  });
});
