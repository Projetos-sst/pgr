/**
 * ASO assinado (NOB-163): entrada do registro, conferência do PDF, data da assinatura e documento
 * vigente na cadeia de substituição. Fictício.
 */
import {
  ASO_SIGNED_MAX_BYTES,
  asoExamFactsStamp,
  type AsoExamStampFacts,
  asoSignedInputSchema,
  checkSignedPdf,
  currentSignedAso,
  signedCurrentRows,
  signedAsoOutdated,
  signedOnProblem,
  ASO_SIGNED_NOT_COMPARABLE_MESSAGE,
  ASO_SIGNED_REUSE_NOT_COMPARABLE_MESSAGE,
  ASO_SIGNED_PREVIEW_STALE_MESSAGE,
  ASO_SIGNING_FORBIDDEN_MESSAGE,
  asoSigningVersionProblem,
  type AsoSigningFacts,
} from "@/shared/domains/medicine/aso-signed";

const PREVIEW = "11111111-1111-4111-8111-111111111111";
const OLD = "22222222-2222-4222-8222-222222222222";
const base = {
  origin: "examiner",
  previewDocumentId: PREVIEW,
  signatureMethod: "icp_brasil",
  verificationReference: "Verificador ITI, relatório 001",
  signerName: "Dr. Fictício",
  signerRegistration: "12345",
  signerUf: "ma",
  conclusion: "fit",
  signedOn: "2026-10-21",
};
const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

describe("asoSignedInputSchema", () => {
  it("aceita o fluxo do examinador, normaliza a UF e zera substituição ausente", () => {
    expect(asoSignedInputSchema.parse(base)).toMatchObject({
      signerUf: "MA",
      previewDocumentId: PREVIEW,
      replacesId: null,
      replaceReason: null,
    });
  });
  it("fluxo do examinador exige prévia; clínica externa não usa prévia", () => {
    expect(() => asoSignedInputSchema.parse({ ...base, previewDocumentId: "" })).toThrow(
      /prévia/,
    );
    expect(() =>
      asoSignedInputSchema.parse({ ...base, origin: "external_clinic" }),
    ).toThrow(/não usa prévia/);
    const doc = {
      docWorkerName: "Func A",
      docWorkerCpf: "123.456.789-01",
      docCompanyCnpj: "11.222.333/0001-81",
      docExamType: "periodic",
      docExamDate: "2026-10-20",
    };
    const external = asoSignedInputSchema.parse({
      ...base,
      ...doc,
      origin: "external_clinic",
      previewDocumentId: undefined,
    });
    expect(external.previewDocumentId).toBeNull();
    // CPF e CNPJ guardados só com dígitos.
    expect(external).toMatchObject({
      docWorkerCpf: "12345678901",
      docCompanyCnpj: "11222333000181",
    });
    // NOB-163 (P4): no fluxo B os 6 campos do documento são obrigatórios.
    const missing = asoSignedInputSchema.safeParse({
      ...base,
      origin: "external_clinic",
      previewDocumentId: undefined,
    });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues.map((i) => i.path[0]).sort()).toEqual([
      "docCompanyCnpj",
      "docExamDate",
      "docExamType",
      "docWorkerCpf",
      "docWorkerName",
    ]);
    // No fluxo A os campos do documento externo são descartados.
    expect(asoSignedInputSchema.parse({ ...base, ...doc }).docWorkerCpf).toBeNull();
  });
  it("conferência obrigatória; só apto ou inapto; método conhecido", () => {
    expect(() =>
      asoSignedInputSchema.parse({ ...base, verificationReference: " " }),
    ).toThrow();
    expect(() =>
      asoSignedInputSchema.parse({ ...base, conclusion: "fit_with_restrictions" }),
    ).toThrow();
    expect(() =>
      asoSignedInputSchema.parse({ ...base, signatureMethod: "none" }),
    ).toThrow();
  });
  it("substituição exige motivo; motivo sem substituição é recusado", () => {
    expect(() => asoSignedInputSchema.parse({ ...base, replacesId: OLD })).toThrow(
      /10 caracteres/,
    );
    expect(() =>
      asoSignedInputSchema.parse({ ...base, replaceReason: "Motivo sem documento." }),
    ).toThrow(/substituição/);
    expect(
      asoSignedInputSchema.parse({
        ...base,
        replacesId: OLD,
        replaceReason: "Data corrigida pela clínica.",
      }),
    ).toMatchObject({ replacesId: OLD, replaceReason: "Data corrigida pela clínica." });
  });
});

describe("asoSignedInputSchema — CRM do signatário (NOB-110)", () => {
  it("aceita separadores (ponto, hífen, barra, espaço) e guarda o valor aparado", () => {
    expect(
      asoSignedInputSchema.parse({ ...base, signerRegistration: " 12.345 " })
        .signerRegistration,
    ).toBe("12.345");
  });
  it("recusa letras no CRM (a UF vai no campo próprio)", () => {
    expect(() =>
      asoSignedInputSchema.parse({ ...base, signerRegistration: "12345-MA" }),
    ).toThrow(/só números/);
  });
});

describe("checkSignedPdf", () => {
  it("exige cabeçalho de PDF, conteúdo e o limite de tamanho", () => {
    expect(checkSignedPdf(enc("%PDF-1.7 ..."))).toEqual({ ok: true });
    expect(checkSignedPdf(enc("PK zip"))).toMatchObject({ ok: false });
    expect(checkSignedPdf(new Uint8Array())).toMatchObject({ ok: false });
    const big = new Uint8Array(ASO_SIGNED_MAX_BYTES + 1);
    big.set(enc("%PDF-"));
    expect(checkSignedPdf(big)).toMatchObject({ ok: false, message: /25 MB/ });
  });
});

describe("signedOnProblem", () => {
  it("não futura e não anterior ao exame (limites inclusivos)", () => {
    expect(signedOnProblem("2026-10-20", "2026-10-20", "2026-10-20")).toBeNull();
    expect(signedOnProblem("2026-10-21", "2026-10-20", "2026-10-20")).toMatch(/futura/);
    expect(signedOnProblem("2026-10-19", "2026-10-20", "2026-10-21")).toMatch(/anterior/);
  });
});

describe("currentSignedAso", () => {
  it("o vigente é o que ninguém substituiu", () => {
    expect(currentSignedAso([])).toBeNull();
    const chain = [
      { id: "a", replacesId: null },
      { id: "b", replacesId: "a" },
      { id: "c", replacesId: "b" },
    ];
    expect(currentSignedAso(chain)?.id).toBe("c");
  });
});

describe("signedAsoOutdated (MED-11)", () => {
  const stable = {
    examType: { code: "periodic" },
    company: { razaoSocial: "Empresa Fictícia", cnpj: "11222333000181" },
    employee: { fullName: "Pessoa Fictícia", cpf: "00000000191", jobRole: "Soldador" },
    risks: [{ description: "Ruído", agentType: "physical" }],
    procedures: {
      clinical: { performedAt: "2026-10-20" },
      complementary: [
        { procedureCode: "0281", description: "Audiometria", performedAt: "2026-10-18" },
      ],
    },
    conclusion: { result: "fit", label: "Apto" },
    examiner: { name: "Dr. Fictício", registration: "CRM 1/MA", examDate: "2026-10-20" },
  };
  const v3 = { ...stable, schemaVersion: 3 };
  const v4 = {
    ...stable,
    schemaVersion: 4,
    company: { ...stable.company, logo: null },
    riskGroups: [{ label: "Físicos", agentTypes: ["physical"], risks: [] }],
    procedures: {
      clinical: {
        performedAt: "2026-10-20",
        modality: "in_person",
        modalityLabel: "Presencial",
      },
      complementary: [
        {
          procedureCode: "0281",
          description: "Audiometria",
          performedAt: "2026-10-18",
          origin: "this_exam",
        },
      ],
    },
    examiner: { ...stable.examiner, rqe: "4321" },
  };
  const signedA = { origin: "examiner" as const, conclusion: "fit" as const };
  const current = (content: unknown, sha256 = "a".repeat(64)) => ({
    sha256,
    content,
    schemaVersion: 4,
  });

  it("mesma versão: compara o SHA-256 da prévia assinada com o da composição atual", () => {
    const preview = { sha256: "a".repeat(64), content: v4 };
    expect(
      signedAsoOutdated(signedA, { preview, current: current(v4), conclusion: "fit" }),
    ).toEqual({ outdated: false, comparable: true });
    expect(
      signedAsoOutdated(signedA, {
        preview,
        current: current(v4, "b".repeat(64)),
        conclusion: "fit",
      }),
    ).toEqual({ outdated: true, comparable: true });
  });

  it("conferência com bloqueio hoje: não comparável e não marcado como desatualizado", () => {
    expect(
      signedAsoOutdated(signedA, {
        preview: { sha256: "a".repeat(64), content: v4 },
        current: null,
        conclusion: "fit",
      }),
    ).toEqual({ outdated: false, comparable: false, reason: "conference_blocked" });
  });

  it("prévia de versão anterior: compara só os fatos estáveis, não o hash", () => {
    const preview = { sha256: "c".repeat(64), content: v3 };
    // Hash diferente só pela mudança de esquema (logo, RQE, grupos, modalidade): não diverge.
    expect(
      signedAsoOutdated(signedA, { preview, current: current(v4), conclusion: "fit" }),
    ).toEqual({ outdated: false, comparable: true });
    // A6: prévia v1–v3 não registrava aproveitamento; com aproveitamento vigente hoje a comparação
    // não é possível (lado seguro: não comparável, bloqueia o S-2220; a entrega segue a impressão
    // digital dos fatos intrínsecos, auditoria Q-08).
    const withReuse = {
      ...v4,
      procedures: {
        ...v4.procedures,
        complementary: [
          ...v4.procedures.complementary,
          {
            procedureCode: "0693",
            description: "Hemograma",
            performedAt: "2026-09-01",
            origin: "previous_exam",
          },
        ],
      },
    };
    expect(
      signedAsoOutdated(signedA, {
        preview,
        current: current(withReuse),
        conclusion: "fit",
      }),
    ).toEqual({ outdated: false, comparable: false, reason: "reuse_after_preview" });
    // ...salvo se outro fato estável já mudou: aí é desatualizado.
    expect(
      signedAsoOutdated(signedA, {
        preview,
        current: current({ ...withReuse, conclusion: { result: "unfit" } }),
        conclusion: "fit",
      }),
    ).toEqual({ outdated: true, comparable: true });
    // Mudança real: conclusão, risco, complementar, data, examinador, trabalhador.
    for (const changed of [
      { ...v4, conclusion: { result: "unfit" } },
      { ...v4, risks: [...v4.risks, { description: "Calor", agentType: "physical" }] },
      { ...v4, procedures: { ...v4.procedures, complementary: [] } },
      {
        ...v4,
        procedures: { ...v4.procedures, clinical: { performedAt: "2026-10-21" } },
      },
      { ...v4, examiner: { ...v4.examiner, registration: "CRM 2/MA" } },
      { ...v4, employee: { ...v4.employee, cpf: "11111111111" } },
      { ...v4, examType: { code: "dismissal" } },
    ])
      expect(
        signedAsoOutdated(signedA, {
          preview,
          current: current(changed),
          conclusion: "fit",
        }),
      ).toEqual({ outdated: true, comparable: true });
    // Prévia v1 sem `schemaVersion` também é versão anterior.
    expect(
      signedAsoOutdated(signedA, {
        preview: { sha256: "d".repeat(64), content: stable },
        current: current(v4),
        conclusion: "fit",
      }).outdated,
    ).toBe(false);
  });

  it("A6: prévia v4 × composição v5 compara também o aproveitamento (aceite, revogação, outra origem)", () => {
    const reused = {
      procedureCode: "0693",
      description: "Hemograma",
      performedAt: "2026-09-01",
      origin: "previous_exam",
    };
    const withReuse = (content: typeof v4, item = reused) => ({
      ...content,
      procedures: {
        ...content.procedures,
        complementary: [...content.procedures.complementary, item],
      },
    });
    const v5 = { ...v4, schemaVersion: 5, specificAptitudes: [] };
    const v5Current = (content: unknown) => ({
      sha256: "e".repeat(64),
      content,
      schemaVersion: 5,
    });
    const compare = (signedContent: unknown, currentContent: unknown) =>
      signedAsoOutdated(signedA, {
        preview: { sha256: "f".repeat(64), content: signedContent },
        current: v5Current(currentContent),
        conclusion: "fit",
      });
    // Mesmo aproveitamento dos dois lados: em dia.
    expect(compare(withReuse(v4), withReuse(v5))).toEqual({
      outdated: false,
      comparable: true,
    });
    // Aproveitamento aceito depois da assinatura, revogado depois dela, ou com outra origem (data):
    // desatualizado.
    expect(compare(v4, withReuse(v5))).toEqual({ outdated: true, comparable: true });
    expect(compare(withReuse(v4), v5)).toEqual({ outdated: true, comparable: true });
    expect(
      compare(withReuse(v4), withReuse(v5, { ...reused, performedAt: "2026-08-15" })),
    ).toEqual({ outdated: true, comparable: true });
    // O mesmo procedimento feito neste exame não é o mesmo que o aproveitado.
    expect(
      compare(withReuse(v4), withReuse(v5, { ...reused, origin: "this_exam" })),
    ).toEqual({ outdated: true, comparable: true });
  });

  it("fluxo A sem a prévia assinada: divergente", () => {
    expect(
      signedAsoOutdated(signedA, {
        preview: null,
        current: current(v4),
        conclusion: "fit",
      }),
    ).toEqual({ outdated: true, comparable: true });
  });

  it("fluxo B: só a conclusão é comparada; sem conclusão efetiva nada é inferido", () => {
    const signed = { origin: "external_clinic" as const, conclusion: "fit" as const };
    const now = { preview: null, current: null };
    expect(signedAsoOutdated(signed, { ...now, conclusion: "fit" })).toEqual({
      outdated: false,
      comparable: true,
    });
    expect(signedAsoOutdated(signed, { ...now, conclusion: "unfit" }).outdated).toBe(
      true,
    );
    expect(signedAsoOutdated(signed, { ...now, conclusion: null }).outdated).toBe(false);
  });
});

describe("vigência única (lote 4)", () => {
  const doc = (id: string, replacesId: string | null = null) => ({ id, replacesId });
  it("cadeia íntegra: a vigente é a única não substituída", () => {
    expect(currentSignedAso([doc("a"), doc("b", "a"), doc("c", "b")])?.id).toBe("c");
  });

  it("legado com duas vigentes: nenhuma é escolhida (falha fechada)", () => {
    const legacy = [doc("a"), doc("b")];
    expect(signedCurrentRows(legacy).map((d) => d.id)).toEqual(["a", "b"]);
    expect(currentSignedAso(legacy)).toBeNull();
    expect(currentSignedAso([...legacy, doc("c", "a")])).toBeNull();
  });
});

describe("asoExamFactsStamp (NOB-110, A2/A3)", () => {
  const procedure = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    procedureCode: "0281",
    otherDescription: null,
    performedAt: "2026-10-18",
    resultStatus: "available",
    resultInterpretation: "normal",
    ...over,
  });
  const facts: AsoExamStampFacts = {
    exam: {
      id: "e1",
      employeeId: "f1",
      companyId: "c1",
      doctorId: "m1",
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    },
    employee: {
      fullName: "Pessoa Fictícia",
      cpf: "00000000191",
      gesId: "g1",
      jobRoleId: "j1",
      dismissalDate: null,
    },
    company: { razaoSocial: "Empresa Fictícia", cnpj: "11222333000181" },
    examiner: { id: "m1", name: "Dr. Fictício", crm: "1", registrationUf: "MA" },
    procedures: [procedure("p1"), procedure("p2", { procedureCode: "0693" })],
    priorProcedures: [procedure("p0")],
    waivers: [],
    reuses: [],
    examinerConclusion: null,
    specificAptitudes: [{ activityCode: "height", result: "fit" }],
  };
  it("determinístico: a ordem das listas não muda o carimbo", () => {
    expect(
      asoExamFactsStamp({ ...facts, procedures: [...facts.procedures].reverse() }),
    ).toBe(asoExamFactsStamp(facts));
  });
  it("qualquer dado do exame usado no ASO e no S-2220 muda o carimbo", () => {
    const base = asoExamFactsStamp(facts);
    for (const changed of [
      { ...facts, exam: { ...facts.exam, performedAt: "2026-10-21" } },
      { ...facts, exam: { ...facts.exam, examType: "dismissal" } },
      { ...facts, exam: { ...facts.exam, aptitude: "unfit" } },
      { ...facts, exam: { ...facts.exam, doctorId: "m2" } },
      { ...facts, employee: { ...facts.employee, cpf: "11111111111" } },
      { ...facts, company: { ...facts.company, cnpj: null } },
      { ...facts, procedures: [procedure("p1")] },
      {
        ...facts,
        procedures: [procedure("p1", { resultStatus: "pending" }), facts.procedures[1]],
      },
      { ...facts, reuses: [{ id: "r1", sourceProcedureId: "p0" }] },
      { ...facts, waivers: [{ id: "w1" }] },
      { ...facts, examinerConclusion: { id: "k1", conclusion: "fit" } },
      { ...facts, specificAptitudes: [] },
    ] as AsoExamStampFacts[])
      expect(asoExamFactsStamp(changed)).not.toBe(base);
  });
});

/**
 * NOB-110 (auditoria Q-08): o "não comparável" bloqueia o S-2220, não a entrega (que só é recusada
 * por fato intrínseco, impressão digital). Antes os textos diziam que a entrega ficava bloqueada.
 */
describe("Q-08: textos do não comparável coerentes com o comportamento", () => {
  it.each([ASO_SIGNED_REUSE_NOT_COMPARABLE_MESSAGE, ASO_SIGNED_NOT_COMPARABLE_MESSAGE])(
    "%s",
    (message) => {
      expect(message).toMatch(/S-2220 fica bloqueado/);
      expect(message).not.toMatch(/entrega e S-2220 ficam bloqueados/);
      expect(message).toMatch(/impressão digital/);
    },
  );
});

describe("asoSigningVersionProblem (NOB-110, P1-01)", () => {
  const ok: AsoSigningFacts = {
    hasExaminer: true,
    actorIsExaminer: true,
    annulled: false,
    clinicalRecordProblem: null,
    prerequisiteProblem: null,
    document: { version: 2, contentSha256: "a".repeat(64) },
    latestVersion: 2,
    currentSha256: "a".repeat(64),
  };

  it("libera só a prévia mais recente, igual à composição, para o examinador verificado", () => {
    expect(asoSigningVersionProblem(ok)).toBeNull();
  });

  it("recusa quem não é o examinador verificado antes de qualquer outro motivo", () => {
    expect(
      asoSigningVersionProblem({ ...ok, actorIsExaminer: false, annulled: true }),
    ).toEqual({ kind: "forbidden", message: ASO_SIGNING_FORBIDDEN_MESSAGE });
    expect(asoSigningVersionProblem({ ...ok, hasExaminer: false })?.kind).toBe(
      "validation",
    );
  });

  it("mantém todos os gates do registro: anulado, pré-requisito, registro clínico, versão e SHA", () => {
    expect(asoSigningVersionProblem({ ...ok, annulled: true })?.kind).toBe("validation");
    expect(asoSigningVersionProblem({ ...ok, prerequisiteProblem: "pendente" })).toEqual({
      kind: "validation",
      message: "pendente",
    });
    expect(
      asoSigningVersionProblem({ ...ok, clinicalRecordProblem: "sem registro" }),
    ).toEqual({
      kind: "validation",
      message: "sem registro",
    });
    for (const stale of [
      { latestVersion: 3 },
      { currentSha256: "b".repeat(64) },
      { currentSha256: null },
    ])
      expect(asoSigningVersionProblem({ ...ok, ...stale })).toEqual({
        kind: "validation",
        message: ASO_SIGNED_PREVIEW_STALE_MESSAGE,
      });
  });
});
