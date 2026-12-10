/**
 * Conferência de 6 campos do ASO de clínica externa (NOB-163, questionário P4): cada campo,
 * normalização, CPF mascarado nas mensagens, pendência clínica e situação/efetividade. Fictício.
 */
import {
  activeExternalRelease,
  clinicalDivergences,
  externalAsoDivergences,
  externalAsoModalityProblem,
  externalAsoOutdated,
  externalAsoWarnings,
  externalAsoRefusalMessage,
  externalConferenceEffective,
  externalConferenceInputSchema,
  externalConferenceStatus,
  externalReleaseInputSchema,
  externalReleaseWording,
  maskCpf,
  normalizePersonName,
  registrationDivergences,
  type ExternalAsoDocFacts,
  type ExternalAsoExamFacts,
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

  it("conclusão diferente da aptidão ou exame 'apto com restrição': pendência clínica", () => {
    const unfit = externalAsoDivergences({ ...doc, conclusion: "unfit" }, exam);
    expect(unfit).toEqual([
      expect.objectContaining({ field: "conclusion", kind: "clinical", found: "Inapto" }),
    ]);
    const restricted = externalAsoDivergences(doc, {
      ...exam,
      aptitude: "fit_with_restrictions",
    });
    expect(clinicalDivergences(restricted)).toHaveLength(1);
    expect(registrationDivergences(restricted)).toHaveLength(0);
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
    expect(message).toMatch(/2 campos divergentes/);
    expect(message).toContain(
      'Tipo de exame: no exame "Periódico"; no documento "Demissional".',
    );
    expect(message).toContain(
      'Data do exame: no exame "2026-10-20"; no documento "2026-10-01".',
    );
    // A pendência clínica não entra na recusa.
    expect(message).not.toContain("Conclusão");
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

  it("desatualização: exame mudou depois do registro (cadastro ou pendência clínica)", () => {
    const snapshot = externalAsoDivergences({ ...doc, conclusion: "unfit" }, exam);
    const unfitDoc = { ...doc, conclusion: "unfit" as const };
    expect(externalAsoOutdated(unfitDoc, snapshot, exam)).toBe(false);
    expect(externalAsoOutdated(unfitDoc, snapshot, { ...exam, aptitude: "unfit" })).toBe(
      true,
    );
    expect(externalAsoOutdated(doc, [], { ...exam, performedAt: "2026-10-19" })).toBe(
      true,
    );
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

  it("complementar previsto não atendido é pendência CLÍNICA (não bloqueia o registro)", () => {
    const list = externalAsoDivergences(doc, { ...exam, pendingComplementary: pending });
    expect(registrationDivergences(list)).toEqual([]);
    expect(clinicalDivergences(list)).toEqual([
      expect.objectContaining({
        field: "complementary",
        kind: "clinical",
        expected: "0281 Audiometria: previsto no plano aprovado",
        found: "não registrado neste exame",
      }),
      expect.objectContaining({
        field: "complementary",
        found: "registrado com resultado pendente",
      }),
    ]);
  });

  it("complementar resolvido depois não desatualiza o ASO externo (só a conclusão conta)", () => {
    const snapshot = externalAsoDivergences(doc, {
      ...exam,
      pendingComplementary: pending,
    });
    expect(externalAsoOutdated(doc, snapshot, exam)).toBe(false);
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
