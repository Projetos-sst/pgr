/**
 * Conferência de 6 campos do ASO de clínica externa (NOB-163, questionário P4): cada campo
 * (inclusive a conclusão) bloqueia o registro, complementar previsto pendente bloqueia, resultado
 * alterado é a única pendência clínica, normalização, CPF mascarado e situação/efetividade
 * (inclusive o coordenador signatário). Fictício.
 */
import {
  activeExternalRelease,
  clinicalDivergences,
  describeDivergence,
  externalAsoDivergences,
  externalAsoModalityProblem,
  externalAsoOutdated,
  externalAsoWarnings,
  externalAsoRefusalMessage,
  externalConferenceEffective,
  externalConferenceInputSchema,
  externalConferenceStatus,
  externalReleaseInForce,
  externalReleaseInputSchema,
  externalReleaseWording,
  maskCpf,
  normalizePersonName,
  registrationDivergences,
  type ExternalAsoDocFacts,
  type ExternalAsoExamFacts,
  externalReleaseRecordSchema,
} from "@/shared/domains/medicine/aso-external-conference";

const exam: ExternalAsoExamFacts = {
  workerName: "José da Conceição  Araújo",
  workerCpf: "123.456.789-01",
  companyCnpj: "11222333000181",
  examType: "periodic",
  performedAt: "2026-10-20",
  aptitude: "fit",
  examiner: { name: "Dra. Clínica Externa", crm: "88.001", uf: "PI" },
};
const doc: ExternalAsoDocFacts = {
  workerName: "jose da conceicao araujo",
  workerCpf: "12345678901",
  companyCnpj: "11.222.333/0001-81",
  examType: "periodic",
  examDate: "2026-10-20",
  signerName: "Dra. Clínica Externa",
  signerRegistration: "88001",
  signerUf: "pi",
  conclusion: "fit",
};
const fields = (list: { field: string }[]) => list.map((d) => d.field);

describe("externalAsoDivergences", () => {
  it("tudo confere (formatação, acentos, maiúsculas e espaços tolerados): sem divergência", () => {
    expect(externalAsoDivergences(doc, exam)).toEqual([]);
  });

  it("normaliza nomes: aparar, juntar espaços, sem acento e sem diferenciar maiúsculas", () => {
    expect(normalizePersonName("  ÁLVARO   de  Souza ")).toBe("alvaro de souza");
  });

  it.each([
    ["workerName", { workerName: "José da Conceição" }],
    ["workerCpf", { workerCpf: "123.456.789-02" }],
    ["companyCnpj", { companyCnpj: "11222333000199" }],
    ["examType", { examType: "admissional" as const }],
    ["examDate", { examDate: "2026-10-21" }],
    ["examiner", { signerRegistration: "88002" }],
    ["examiner", { signerUf: "MA" }],
  ])("campo %s divergente é de cadastro (bloqueia)", (field, patch) => {
    const list = externalAsoDivergences({ ...doc, ...patch }, exam);
    expect(fields(list)).toEqual([field]);
    expect(list[0].kind).toBe("registration");
  });

  it("nome do examinador não é comparado: CRM/UF decidem", () => {
    expect(externalAsoDivergences({ ...doc, signerName: "Outro Nome" }, exam)).toEqual(
      [],
    );
  });

  it("exame sem examinador registrado: divergência de cadastro", () => {
    const [d] = externalAsoDivergences(doc, { ...exam, examiner: null });
    expect(d).toMatchObject({
      field: "examiner",
      kind: "registration",
      expected: "examinador não registrado no exame",
    });
  });

  it("CRM do cadastro com letras não é adivinhado", () => {
    const [d] = externalAsoDivergences(doc, {
      ...exam,
      examiner: { ...exam.examiner!, crm: "88001-PI" },
    });
    expect(d.field).toBe("examiner");
    expect(d.note).toMatch(/tem letras/);
  });

  it("empresa do exame sem CNPJ: divergência de cadastro", () => {
    const [d] = externalAsoDivergences(doc, { ...exam, companyCnpj: null });
    expect(d).toMatchObject({ field: "companyCnpj", kind: "registration" });
  });

  it("conclusão diferente da aptidão ou exame 'apto com restrição': bloqueia o registro (P4)", () => {
    const unfit = externalAsoDivergences({ ...doc, conclusion: "unfit" }, exam);
    expect(unfit).toEqual([
      expect.objectContaining({
        field: "conclusion",
        kind: "registration",
        found: "Inapto",
        note: expect.stringMatching(/Corrija a aptidão do exame/),
      }),
    ]);
    const restricted = externalAsoDivergences(doc, {
      ...exam,
      aptitude: "fit_with_restrictions",
    });
    expect(clinicalDivergences(restricted)).toHaveLength(0);
    expect(registrationDivergences(restricted)).toEqual([
      expect.objectContaining({
        field: "conclusion",
        note: expect.stringMatching(/apto com restrição/),
      }),
    ]);
  });

  it("CPF sai mascarado (só os 2 últimos dígitos) na divergência e na mensagem", () => {
    const list = externalAsoDivergences({ ...doc, workerCpf: "98765432100" }, exam);
    expect(list[0]).toMatchObject({
      expected: "***.***.***-01",
      found: "***.***.***-00",
    });
    const message = externalAsoRefusalMessage(list);
    expect(message).toContain("CPF do trabalhador");
    expect(message).not.toMatch(/12345678901|123\.456\.789|98765432100|987\.654/);
    expect(maskCpf("1")).toBe("***.***.***-**");
  });

  it("mensagem de recusa lista cada campo com exame × documento", () => {
    const list = externalAsoDivergences(
      { ...doc, examType: "dismissal", examDate: "2026-10-01", conclusion: "unfit" },
      exam,
    );
    const message = externalAsoRefusalMessage(list);
    expect(message).toMatch(/3 campos divergentes/);
    expect(message).toContain(
      'Tipo de exame: no exame "Periódico"; no documento "Demissional".',
    );
    expect(message).toContain(
      'Data do exame: no exame "2026-10-20"; no documento "2026-10-01".',
    );
    // A conclusão divergente também bloqueia (P4).
    expect(message).toContain('Conclusão: no exame "Apto (registro do exame)"');
  });
});

describe("situação e efetividade do ASO externo", () => {
  const external = { origin: "external_clinic" as const, docWorkerName: "Func A" };
  it("fluxo A, legado, conferido, pendente e liberado", () => {
    expect(
      externalConferenceStatus(
        { origin: "examiner", docWorkerName: null, clinicalReleaseRequired: false },
        false,
      ),
    ).toBe("not_applicable");
    expect(
      externalConferenceStatus(
        { ...external, docWorkerName: null, clinicalReleaseRequired: false },
        false,
      ),
    ).toBe("legacy");
    expect(
      externalConferenceStatus({ ...external, clinicalReleaseRequired: false }, false),
    ).toBe("conferred");
    expect(
      externalConferenceStatus({ ...external, clinicalReleaseRequired: true }, false),
    ).toBe("pending_clinical_release");
    expect(
      externalConferenceStatus({ ...external, clinicalReleaseRequired: true }, true),
    ).toBe("clinically_released");
    // Nunca automático: o examinador-coordenador signatário registra a avaliação pela conta dele.
    expect(
      externalConferenceStatus(
        { ...external, clinicalReleaseRequired: true },
        { kind: "examiner_attestation" },
      ),
    ).toBe("examiner_attested");
    expect(
      externalConferenceStatus(
        { ...external, clinicalReleaseRequired: true },
        { kind: "coordinator_release" },
      ),
    ).toBe("clinically_released");
    // Complementar a revisar depois do registro, sem liberação: derivado na leitura.
    expect(
      externalConferenceStatus(
        { ...external, clinicalReleaseRequired: false },
        null,
        true,
      ),
    ).toBe("pending_clinical_review");
    expect(
      externalConferenceStatus(
        { ...external, clinicalReleaseRequired: false },
        { kind: "coordinator_release" },
        true,
      ),
    ).toBe("clinically_released");
    // Resultado pendente hoje: não efetivo, mesmo com liberação.
    expect(
      externalConferenceStatus(
        { ...external, clinicalReleaseRequired: true },
        { kind: "coordinator_release" },
        false,
        true,
      ),
    ).toBe("pending_result");
    expect(externalConferenceEffective("pending_result")).toBe(false);
    expect(externalConferenceEffective("examiner_attested")).toBe(true);
    expect(externalConferenceEffective("pending_clinical_review")).toBe(false);
    expect(externalConferenceEffective("pending_clinical_release")).toBe(false);
    expect(externalConferenceEffective("legacy")).toBe(true);
    expect(externalConferenceEffective("clinically_released")).toBe(true);
  });

  it("liberação vigente: a última não revogada", () => {
    const r1 = { id: "r1", action: "released" as const, revokesId: null };
    const v1 = { id: "v1", action: "revoked" as const, revokesId: "r1" };
    const r2 = { id: "r2", action: "released" as const, revokesId: null };
    expect(activeExternalRelease([r1])).toBe(r1);
    expect(activeExternalRelease([r1, v1])).toBeNull();
    expect(activeExternalRelease([r1, v1, r2])).toBe(r2);
  });

  it("A1: a liberação só vale para o conjunto de complementares que revisou (impressão digital)", () => {
    const r1 = {
      id: "r1",
      action: "released" as const,
      revokesId: null,
      reviewedFingerprint: "fp-1",
    };
    const legacy = { ...r1, id: "r0", reviewedFingerprint: null };
    const v1 = {
      id: "v1",
      action: "revoked" as const,
      revokesId: "r1",
      reviewedFingerprint: null,
    };
    const r2 = { ...r1, id: "r2", reviewedFingerprint: "fp-2" };
    // Mesmo conjunto: vale.
    expect(externalReleaseInForce([r1], "fp-1")).toEqual({
      inForce: r1,
      superseded: null,
    });
    // Conjunto mudou depois da liberação (alterado novo, complementar novo, aproveitamento): não vale.
    expect(externalReleaseInForce([r1], "fp-2")).toEqual({
      inForce: null,
      superseded: r1,
    });
    // Legado sem impressão digital (anterior à 0106) nunca confere: lado seguro.
    expect(externalReleaseInForce([legacy], "fp-1")).toEqual({
      inForce: null,
      superseded: legacy,
    });
    expect(externalReleaseInForce([legacy], null).inForce).toBeNull();
    // Nova liberação sobre o estado atual volta a valer; revogada não conta.
    expect(externalReleaseInForce([r1, r2], "fp-2").inForce).toBe(r2);
    expect(externalReleaseInForce([r1, v1], "fp-1")).toEqual({
      inForce: null,
      superseded: null,
    });
    // Liberação superada: o ASO volta a pendente de revisão (antes ficava "liberado").
    const external = { origin: "external_clinic" as const, docWorkerName: "Func A" };
    for (const required of [true, false])
      expect(
        externalConferenceStatus(
          { ...external, clinicalReleaseRequired: required },
          null,
          true,
          false,
          true,
        ),
      ).toBe("pending_clinical_review");
    expect(
      externalConferenceStatus(
        { ...external, clinicalReleaseRequired: true },
        null,
        false,
        false,
        true,
      ),
    ).toBe("pending_clinical_review");
    expect(externalConferenceEffective("pending_clinical_review")).toBe(false);
    // Superada e nada a revisar hoje, sem pendência no registro: conferido (como sem liberação).
    expect(
      externalConferenceStatus(
        { ...external, clinicalReleaseRequired: false },
        null,
        false,
        false,
        true,
      ),
    ).toBe("conferred");
  });

  it("texto da liberação mantém a autoria da conclusão com o examinador", () => {
    expect(
      externalReleaseWording({
        signerName: "Dra. Clínica Externa",
        signerRegistration: "88001",
        signerUf: "PI",
      }),
    ).toBe(
      "Liberação clínica pelo coordenador do PCMSO — a conclusão continua sendo do médico examinador Dra. Clínica Externa, CRM 88001/PI.",
    );
  });

  it("desatualização: o exame atual deixou de conferir com o documento (inclusive a conclusão)", () => {
    expect(externalAsoOutdated(doc, [], exam)).toBe(false);
    expect(externalAsoOutdated(doc, [], { ...exam, aptitude: "unfit" })).toBe(true);
    expect(externalAsoOutdated(doc, [], { ...exam, performedAt: "2026-10-19" })).toBe(
      true,
    );
    // Registro legado com conclusão divergente (regra anterior à revisão clínica): desatualizado.
    const unfitDoc = { ...doc, conclusion: "unfit" as const };
    expect(
      externalAsoOutdated(unfitDoc, externalAsoDivergences(unfitDoc, exam), exam),
    ).toBe(true);
  });
});

describe("entradas", () => {
  it("justificativa da liberação: pelo menos 15 caracteres", () => {
    expect(externalReleaseInputSchema.safeParse({ justification: "curta" }).success).toBe(
      false,
    );
    expect(
      externalReleaseInputSchema.parse({
        justification: "  Restrição compatível com a função.  ",
      }).justification,
    ).toBe("Restrição compatível com a função.");
  });

  it("conferência prévia exige os 5 campos do documento e a conclusão", () => {
    const result = externalConferenceInputSchema.safeParse({ conclusion: "fit" });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(5);
    expect(
      externalConferenceInputSchema.parse({
        docWorkerName: "Func A",
        docWorkerCpf: "123.456.789-01",
        docCompanyCnpj: "11.222.333/0001-81",
        docExamType: "periodic",
        docExamDate: "2026-10-20",
        conclusion: "fit",
      }),
    ).toMatchObject({ docWorkerCpf: "12345678901", signerUf: "" });
  });
});

describe("follow-up P4: complementares, modalidade e nome do examinador", () => {
  const pending = [
    { procedureCode: "0281", label: "Audiometria", state: "missing" as const },
    { procedureCode: "0295", label: "Espirometria", state: "result_pending" as const },
  ];

  it("complementar previsto faltando ou com resultado pendente BLOQUEIA o registro (P3)", () => {
    const list = externalAsoDivergences(doc, { ...exam, pendingComplementary: pending });
    expect(clinicalDivergences(list)).toEqual([]);
    expect(registrationDivergences(list)).toEqual([
      expect.objectContaining({
        field: "complementary",
        kind: "registration",
        expected: "0281 Audiometria: previsto no plano aprovado",
        found: "não registrado neste exame",
      }),
      expect.objectContaining({
        field: "complementary",
        found: "registrado com resultado pendente",
      }),
    ]);
    const message = externalAsoRefusalMessage(list);
    expect(message).toMatch(/0281 Audiometria/);
    expect(message).toMatch(/o ASO fica pendente até o exame ser realizado/);
  });

  it("complementar alterado ou sem interpretação é a única pendência clínica (liberável)", () => {
    const list = externalAsoDivergences(doc, {
      ...exam,
      alteredComplementary: [
        { procedureCode: "0281", label: "Audiometria", reason: "altered" },
        { procedureCode: "1057", label: "Espirometria", reason: "not_informed" },
      ],
    });
    expect(registrationDivergences(list)).toEqual([]);
    expect(clinicalDivergences(list)).toEqual([
      expect.objectContaining({
        field: "alteredResult",
        kind: "clinical",
        expected: "0281 Audiometria",
        found: "resultado alterado",
      }),
      expect.objectContaining({
        field: "alteredResult",
        kind: "clinical",
        expected: "1057 Espirometria",
        found: "interpretação do resultado não informada",
      }),
    ]);
    expect(describeDivergence(list[0])).toMatch(/médico responsável pelo PCMSO em vigor/);
  });

  it("interpretação alterada depois do registro: o documento não desatualiza, mas o ASO deixa de ser efetivo", () => {
    // O documento assinado continua conferindo (nada nele mudou)...
    expect(
      externalAsoOutdated(doc, [], {
        ...exam,
        pendingComplementary: pending,
        alteredComplementary: [{ procedureCode: "0281", label: "Audiometria" }],
      }),
    ).toBe(false);
    // ...mas a revisão clínica é derivada na leitura: sem liberação, não é efetivo.
    const status = externalConferenceStatus(
      { origin: "external_clinic", docWorkerName: "X", clinicalReleaseRequired: false },
      null,
      true,
    );
    expect(status).toBe("pending_clinical_review");
    expect(externalConferenceEffective(status)).toBe(false);
  });

  it("modalidade: remoto recusa sem liberação; sem modalidade pede o preenchimento; presencial ok", () => {
    expect(externalAsoModalityProblem("remote")).toMatch(
      /telemedicina.*não é aceito.*CFM Res\. 2\.323\/2022 art\. 6º I.*não pode ser liberado/,
    );
    expect(externalAsoModalityProblem(null)).toMatch(/Informe a modalidade/);
    expect(externalAsoModalityProblem("in_person")).toBeNull();
  });

  it("nome do examinador diferente com CRM/UF conferindo: só aviso", () => {
    const named = { ...doc, signerName: "Dr. Fulano Fictício" };
    expect(externalAsoDivergences(named, exam)).toEqual([]);
    expect(externalAsoWarnings(named, exam)).toEqual([
      expect.objectContaining({
        field: "examinerName",
        expected: "Dra. Clínica Externa",
        found: "Dr. Fulano Fictício",
        message: expect.stringMatching(/não bloqueia/),
      }),
    ]);
    // Nome igual após normalização: sem aviso.
    expect(
      externalAsoWarnings({ ...doc, signerName: " DRA.  clinica externa" }, exam),
    ).toEqual([]);
    // CRM divergente já é divergência de cadastro: sem aviso de nome.
    expect(externalAsoWarnings({ ...named, signerRegistration: "88002" }, exam)).toEqual(
      [],
    );
    expect(externalAsoWarnings(named, { ...exam, examiner: null })).toEqual([]);
  });
});

describe("externalReleaseRecordSchema (A1: impressão digital do que o coordenador viu)", () => {
  const justification = "Restrição compatível com a função, conferida no PCMSO.";
  it("exige o SHA-256 em hexadecimal; sem ele, ou forjado, recusa com a mensagem de estado mudado", () => {
    const fp = "a".repeat(64);
    expect(
      externalReleaseRecordSchema.parse({ justification, reviewedFingerprint: fp }),
    ).toEqual({ justification, reviewedFingerprint: fp });
    for (const reviewedFingerprint of [
      undefined,
      "",
      "forjado",
      "A".repeat(64),
      "a".repeat(63),
    ])
      expect(
        externalReleaseRecordSchema.safeParse({ justification, reviewedFingerprint })
          .error?.issues[0].message,
      ).toMatch(/O estado clínico mudou desde que você abriu a tela/);
  });
});
