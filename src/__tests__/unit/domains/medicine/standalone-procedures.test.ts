/**
 * NOB-110 (F2d; NR-7 7.5.19.3): complementar sem exame clínico e recibo de entrega do resultado.
 * Entrada (Zod), momento do registro, situação derivada, retrato com lista fechada e HTML do
 * recibo (sem resultado, aptidão ou CID; texto escapado; assinatura manual). Dados fictícios.
 */
import {
  buildResultReceiptContent,
  resultReceiptContentHash,
  RESULT_RECEIPT_STATEMENT,
  type ResultReceiptContentInput,
} from "@/shared/domains/medicine/result-receipt-content";
import {
  buildResultReceiptHtml,
  RESULT_RECEIPT_NOT_ASO_NOTE,
} from "@/shared/domains/medicine/result-receipt-template";
import {
  CLINICAL_EXAM_NOT_STANDALONE_MESSAGE,
  receiptOccurredAtProblem,
  RESULT_PENDING_DELIVERY_MESSAGE,
  resultReceiptInputSchema,
  resultReceiptVoidSchema,
  standaloneAnnulmentSchema,
  standaloneProcedureInputSchema,
  standaloneProcedureUpdateSchema,
  summarizeStandaloneProcedure,
  type ResultReceiptEvent,
} from "@/shared/domains/medicine/standalone-procedures";

const EMPLOYEE = "aaaaaaaa-0000-4000-8000-000000000001";
const messages = (result: {
  success: boolean;
  error?: { issues: { message: string }[] };
}) => (result.success ? [] : result.error!.issues.map((i) => i.message));

describe("standaloneProcedureInputSchema", () => {
  const base = { employeeId: EMPLOYEE, code: "0281", performedAt: "2026-09-10" };

  it("aceita complementar da Tabela 27 com resultado pendente por padrão", () => {
    const parsed = standaloneProcedureInputSchema.parse(base);
    expect(parsed).toMatchObject({ code: "0281", resultStatus: "pending" });
    expect(parsed.resultAvailableOn).toBeUndefined();
  });

  it("recusa o exame clínico (0295): sem exame clínico não há ASO", () => {
    expect(
      messages(standaloneProcedureInputSchema.safeParse({ ...base, code: "0295" })),
    ).toContain(CLINICAL_EXAM_NOT_STANDALONE_MESSAGE);
  });

  it("9999 exige descrição; outro código recusa descrição", () => {
    expect(
      messages(standaloneProcedureInputSchema.safeParse({ ...base, code: "9999" })),
    ).toContain('Descreva o procedimento quando usar o código 9999 ("Outros").');
    expect(
      standaloneProcedureInputSchema.safeParse({
        ...base,
        code: "9999",
        otherDescription: "Teste fictício",
      }).success,
    ).toBe(true);
    expect(
      standaloneProcedureInputSchema.safeParse({ ...base, otherDescription: "x" })
        .success,
    ).toBe(false);
  });

  it("recusa data futura, código fora da tabela e campo desconhecido", () => {
    expect(
      standaloneProcedureInputSchema.safeParse({ ...base, performedAt: "2999-01-01" })
        .success,
    ).toBe(false);
    expect(
      standaloneProcedureInputSchema.safeParse({ ...base, code: "8888" }).success,
    ).toBe(false);
    expect(
      standaloneProcedureInputSchema.safeParse({ ...base, aptitude: "fit" }).success,
    ).toBe(false);
    expect(
      standaloneProcedureInputSchema.safeParse({
        ...base,
        resultInterpretation: "altered",
      }).success,
    ).toBe(false);
  });

  it("disponível exige a data; pendente não aceita data; data antes da realização é recusada", () => {
    expect(
      standaloneProcedureInputSchema.safeParse({ ...base, resultStatus: "available" })
        .success,
    ).toBe(false);
    expect(
      standaloneProcedureInputSchema.safeParse({
        ...base,
        resultStatus: "pending",
        resultAvailableOn: "2026-09-12",
      }).success,
    ).toBe(false);
    expect(
      standaloneProcedureInputSchema.safeParse({
        ...base,
        resultStatus: "available",
        resultAvailableOn: "2026-09-01",
      }).success,
    ).toBe(false);
    expect(
      standaloneProcedureInputSchema.safeParse({
        ...base,
        resultStatus: "available",
        resultAvailableOn: "2026-09-12",
      }).success,
    ).toBe(true);
  });

  it("alteração só aceita situação, data e clínica", () => {
    expect(
      standaloneProcedureUpdateSchema.safeParse({
        resultStatus: "available",
        resultAvailableOn: "2026-09-12",
        clinicId: "",
      }).success,
    ).toBe(true);
    expect(
      standaloneProcedureUpdateSchema.safeParse({
        resultStatus: "available",
        resultAvailableOn: "2026-09-12",
        performedAt: "2026-09-01",
      }).success,
    ).toBe(false);
  });
});

describe("resultReceiptInputSchema", () => {
  const delivered = {
    kind: "delivered",
    occurredAt: "2026-09-15T10:30",
    method: "physical_copy",
    deliveredByKind: "health_team",
    deliveredByName: "Técnica Fictícia",
  };

  it("entrega em mãos com quem entregou", () => {
    const parsed = resultReceiptInputSchema.parse(delivered);
    expect(parsed.occurredAt.toISOString()).toBe("2026-09-15T13:30:00.000Z");
  });

  it("cópia digital exige canal com pelo menos 5 caracteres", () => {
    const digital = { ...delivered, method: "digital_copy" };
    expect(resultReceiptInputSchema.safeParse(digital).success).toBe(false);
    expect(
      resultReceiptInputSchema.safeParse({ ...digital, channelDescription: "mail" })
        .success,
    ).toBe(false);
    expect(
      resultReceiptInputSchema.safeParse({
        ...digital,
        channelDescription: "E-mail pessoal fictício",
      }).success,
    ).toBe(true);
  });

  it("entrega exige meio e quem entregou; pedido de via física não tem nenhum dos dois", () => {
    expect(
      resultReceiptInputSchema.safeParse({ ...delivered, method: undefined }).success,
    ).toBe(false);
    expect(
      resultReceiptInputSchema.safeParse({ ...delivered, deliveredByName: "" }).success,
    ).toBe(false);
    expect(
      resultReceiptInputSchema.safeParse({
        kind: "physical_copy_requested",
        occurredAt: "2026-09-15T10:30",
      }).success,
    ).toBe(true);
    expect(
      resultReceiptInputSchema.safeParse({
        kind: "physical_copy_requested",
        occurredAt: "2026-09-15T10:30",
        method: "physical_copy",
      }).success,
    ).toBe(false);
  });

  it("recusa campo de resultado e data e hora inválidas", () => {
    expect(
      resultReceiptInputSchema.safeParse({ ...delivered, result: "normal" }).success,
    ).toBe(false);
    expect(
      resultReceiptInputSchema.safeParse({ ...delivered, occurredAt: "2026-02-30T10:00" })
        .success,
    ).toBe(false);
  });

  it("correção e anulação exigem motivo de pelo menos 10 caracteres", () => {
    expect(resultReceiptVoidSchema.safeParse({ reason: "curto" }).success).toBe(false);
    expect(
      resultReceiptVoidSchema.safeParse({
        reason: "Registro feito no trabalhador errado",
      }).success,
    ).toBe(true);
    expect(standaloneAnnulmentSchema.safeParse({ reason: "curto" }).success).toBe(false);
  });
});

describe("receiptOccurredAtProblem", () => {
  const procedure = { performedAt: "2026-09-10", resultAvailableOn: "2026-09-12" };
  const now = new Date("2026-09-20T12:00:00Z");
  it("não futura (tolerância de 5 min)", () => {
    expect(
      receiptOccurredAtProblem(
        "delivered",
        new Date("2026-09-20T12:04:00Z"),
        procedure,
        now,
      ),
    ).toBeNull();
    expect(
      receiptOccurredAtProblem(
        "delivered",
        new Date("2026-09-20T12:06:00Z"),
        procedure,
        now,
      ),
    ).toBe("A data do registro não pode ser futura.");
  });
  it("não antes da realização nem, na entrega, antes do resultado disponível", () => {
    expect(
      receiptOccurredAtProblem(
        "physical_copy_requested",
        new Date("2026-09-11T12:00:00Z"),
        procedure,
        now,
      ),
    ).toBeNull();
    expect(
      receiptOccurredAtProblem(
        "delivered",
        new Date("2026-09-11T12:00:00Z"),
        procedure,
        now,
      ),
    ).toMatch(/resultado ficou disponível/);
    expect(
      receiptOccurredAtProblem(
        "physical_copy_requested",
        new Date("2026-09-09T12:00:00Z"),
        procedure,
        now,
      ),
    ).toMatch(/anterior à realização/);
  });
});

describe("summarizeStandaloneProcedure", () => {
  const ev = (
    id: string,
    kind: ResultReceiptEvent["kind"],
    occurredAt: string,
    extra: Partial<ResultReceiptEvent> = {},
  ): ResultReceiptEvent => ({
    id,
    kind,
    occurredAt,
    method: null,
    evidenceKind: null,
    voidsId: null,
    ...extra,
  });
  const available = { resultStatus: "available" as const, annulled: false };

  it("pendente → entrega bloqueada com o motivo; disponível sem eventos → aguardando", () => {
    const pending = summarizeStandaloneProcedure(
      { resultStatus: "pending", annulled: false },
      [],
    );
    expect(pending).toMatchObject({
      state: "pending_result",
      deliveryBlockedReason: RESULT_PENDING_DELIVERY_MESSAGE,
    });
    expect(summarizeStandaloneProcedure(available, [])).toMatchObject({
      state: "awaiting_delivery",
      delivered: false,
      deliveryBlockedReason: null,
    });
  });

  it("entrega registrada × comprovada por recibo assinado; comprovante do canal não comprova", () => {
    const d1 = ev("d1", "delivered", "2026-09-15T13:00:00.000Z", {
      method: "digital_copy",
      evidenceKind: "channel_confirmation",
    });
    expect(summarizeStandaloneProcedure(available, [d1]).state).toBe(
      "delivered_registered",
    );
    const d2 = ev("d2", "delivered", "2026-09-16T13:00:00.000Z", {
      method: "physical_copy",
      evidenceKind: "signed_receipt",
    });
    expect(summarizeStandaloneProcedure(available, [d1, d2]).state).toBe(
      "delivered_proven",
    );
  });

  it("correção tira a entrega; pedido de via física fica pendente até via física posterior", () => {
    const d1 = ev("d1", "delivered", "2026-09-15T13:00:00.000Z", {
      method: "physical_copy",
    });
    const v1 = ev("v1", "voided", "2026-09-15T14:00:00.000Z", { voidsId: "d1" });
    expect(summarizeStandaloneProcedure(available, [d1, v1]).state).toBe(
      "awaiting_delivery",
    );
    const req = ev("r1", "physical_copy_requested", "2026-09-16T13:00:00.000Z");
    expect(summarizeStandaloneProcedure(available, [d1, req])).toMatchObject({
      state: "physical_copy_requested",
      physicalCopyPending: true,
    });
    const digital = ev("d2", "delivered", "2026-09-17T13:00:00.000Z", {
      method: "digital_copy",
    });
    expect(summarizeStandaloneProcedure(available, [d1, req, digital]).state).toBe(
      "physical_copy_requested",
    );
    const physical = ev("d3", "delivered", "2026-09-17T13:00:00.000Z", {
      method: "physical_copy",
    });
    expect(summarizeStandaloneProcedure(available, [d1, req, physical])).toMatchObject({
      state: "delivered_registered",
      physicalCopyPending: false,
    });
    const reqVoided = ev("v2", "voided", "2026-09-16T14:00:00.000Z", { voidsId: "r1" });
    expect(summarizeStandaloneProcedure(available, [d1, req, reqVoided]).state).toBe(
      "delivered_registered",
    );
  });

  it("pendente com via física pedida: estado pendente e aviso de via física", () => {
    const req = ev("r1", "physical_copy_requested", "2026-09-16T13:00:00.000Z");
    expect(
      summarizeStandaloneProcedure({ resultStatus: "pending", annulled: false }, [req]),
    ).toMatchObject({ state: "pending_result", physicalCopyPending: true });
  });

  it("anulado prevalece e bloqueia a entrega", () => {
    const d1 = ev("d1", "delivered", "2026-09-15T13:00:00.000Z", {
      method: "physical_copy",
      evidenceKind: "signed_receipt",
    });
    expect(
      summarizeStandaloneProcedure({ resultStatus: "available", annulled: true }, [d1]),
    ).toMatchObject({ state: "annulled", delivered: true, physicalCopyPending: false });
    expect(
      summarizeStandaloneProcedure({ resultStatus: "available", annulled: true }, [])
        .deliveryBlockedReason,
    ).toMatch(/anulado/);
  });
});

describe("retrato e HTML do recibo", () => {
  const input = (overrides: Partial<ResultReceiptContentInput> = {}) =>
    ({
      worker: { fullName: "Trabalhador <Fictício>", cpf: "12345678901" },
      company: { razaoSocial: "Empresa & Fictícia Ltda", cnpj: "11222333000181" },
      procedure: { code: "0281", otherDescription: null, performedAt: "2026-09-10" },
      delivery: {
        occurredAt: new Date("2026-09-15T13:30:00Z"),
        method: "physical_copy",
        channelDescription: "ignorado na via física",
        deliveredByKind: "clinic",
        deliveredByName: "Clínica Fictícia",
      },
      ...overrides,
    }) as ResultReceiptContentInput;

  it("lista fechada, sem resultado, interpretação, aptidão ou CID", () => {
    const content = buildResultReceiptContent({
      ...input(),
      // Campos estranhos na entrada não entram no retrato.
      ...({ result: "alterado", aptitude: "fit", cid: "H83.3" } as object),
    });
    const keys = (value: unknown, prefix = ""): string[] =>
      value && typeof value === "object"
        ? Object.entries(value).flatMap(([k, v]) => [
            prefix + k,
            ...keys(v, `${prefix}${k}.`),
          ])
        : [];
    const all = keys(content);
    expect(Object.keys(content).sort()).toEqual([
      "company",
      "delivery",
      "normativeReference",
      "procedure",
      "schemaVersion",
      "statement",
      "worker",
    ]);
    for (const forbidden of ["result", "interpretation", "aptitude", "cid", "conclusion"])
      expect(
        all.some((k) => k.toLowerCase().split(".").at(-1)!.includes(forbidden)),
      ).toBe(false);
    expect(content.procedure.name).toBe("Audiometria tonal ocupacional");
    expect(content.delivery.channelDescription).toBeNull();
    expect(content.statement).toBe(RESULT_RECEIPT_STATEMENT);
    expect(content.normativeReference).toMatch(/7\.5\.19\.3/);
  });

  it("hash estável pela ordem das chaves", () => {
    const content = buildResultReceiptContent(input());
    const reordered = Object.fromEntries(
      Object.entries(content).reverse(),
    ) as typeof content;
    expect(Object.keys(reordered)[0]).not.toBe(Object.keys(content)[0]);
    expect(resultReceiptContentHash(content)).toMatch(/^[0-9a-f]{64}$/);
    expect(resultReceiptContentHash(reordered)).toBe(resultReceiptContentHash(content));
  });

  it("HTML escapa o texto, mostra a declaração e só uma linha em branco para assinatura", () => {
    const content = buildResultReceiptContent(input());
    const html = buildResultReceiptHtml(content, {
      contentSha256: "a".repeat(64),
      recordedAt: "2026-09-15T13:31:00.000Z",
    });
    expect(html).toContain("Trabalhador &lt;Fictício&gt;");
    expect(html).toContain("Empresa &amp; Fictícia Ltda");
    expect(html).toContain("123.456.789-01");
    expect(html).toContain("11.222.333/0001-81");
    expect(html).toContain("15/09/2026, 10:30");
    expect(html).toContain(RESULT_RECEIPT_STATEMENT);
    expect(html).toContain(RESULT_RECEIPT_NOT_ASO_NOTE);
    expect(html).toContain("Assinatura do trabalhador");
    expect(html).not.toMatch(/<img|data:image|apto|inapto|CID|interpreta/i);
  });

  it("cópia digital leva o canal", () => {
    const content = buildResultReceiptContent(
      input({
        delivery: {
          occurredAt: new Date("2026-09-15T13:30:00Z"),
          method: "digital_copy",
          channelDescription: "E-mail pessoal fictício",
          deliveredByKind: "office",
          deliveredByName: "Atendente Fictícia",
        },
      }),
    );
    const html = buildResultReceiptHtml(content, {
      contentSha256: "b".repeat(64),
      recordedAt: "2026-09-15T13:31:00.000Z",
    });
    expect(html).toContain("E-mail pessoal fictício");
    expect(html).toContain("Cópia digital por canal informado");
  });
});
