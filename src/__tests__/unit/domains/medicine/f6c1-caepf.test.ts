/**
 * @jest-environment node
 *
 * NOB-110 (F6c1, lacuna 2): CNPJ ou CAEPF da organização (NR-7 7.5.19.1 a). Reproduz os bloqueios
 * por CNPJ (ASO `company_document`, prontidão do PCMSO `company_identity`) e confere: inscrição
 * escolhida no cadastro, só formato do CAEPF (DV a conferir), ASO v6 com tipo + número, v5 × v6
 * com o mesmo fato estável, PDF/recibo/PCMSO pelo tipo, e o S-2220 do empregador pessoa física
 * pelo CPF (`tpInsc` 2), validado no XSD vendorizado. CNPJ segue igual. Dados fictícios.
 */
import {
  asoContentHash,
  asoReadiness,
  composeAso,
  ASO_CONTENT_SCHEMA_VERSION,
  type AsoFacts,
} from "@/shared/domains/medicine/aso";
import {
  buildAsoPdfHtml,
  type ArchivedAsoContent,
} from "@/shared/domains/medicine/aso-pdf-template";
import {
  asoExamFactsStamp,
  asoStableFactsEqual,
  type AsoExamStampFacts,
} from "@/shared/domains/medicine/aso-signed";
import { externalAsoDivergences } from "@/shared/domains/medicine/aso-external-conference";
import { buildExamProposal } from "@/shared/domains/medicine/exam-proposal";
import {
  checkPcmsoReadiness,
  type PcmsoReadinessInput,
} from "@/shared/domains/medicine/pcmso-readiness";
import {
  buildResultReceiptContent,
  RESULT_RECEIPT_CONTENT_SCHEMA_VERSION,
} from "@/shared/domains/medicine/result-receipt-content";
import { buildResultReceiptHtml } from "@/shared/domains/medicine/result-receipt-template";
import {
  buildPcmsoPdfHtml,
  type ArchivedPcmsoContent,
} from "@/shared/domains/medicine/pcmso-pdf-template";
import { companyInputSchema } from "@/shared/domains/pgr/companies";
import {
  companyAsoDocument,
  s2220Employer,
} from "@/shared/domains/pgr/company-registration";
import { buildS2220FromSignedAso, s2220EventId } from "@/shared/domains/esocial/s2220";
import { s2220InputStamp } from "@/shared/domains/esocial/s2220-stamp";
import { selectS2220Schema } from "@/shared/domains/esocial/s2220-schema";
import { validateS2220Xml } from "@/shared/integrations/esocial/s2220-xsd";
import { s2220Source } from "@/shared/domains/esocial/__tests__/s2220-fixtures";

const CAEPF = "12345678901234";
const EMPLOYER_CPF = "52998224725";

function facts(overrides: Partial<AsoFacts> = {}): AsoFacts {
  return {
    exam: {
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
      companyId: "c1",
    },
    examinerConclusion: null,
    employee: {
      fullName: "Pessoa Fictícia",
      cpf: "00000000191",
      companyId: "c1",
      jobRole: "Trabalhador rural",
      gesId: "g1",
      gesName: "Lavoura",
    },
    company: { razaoSocial: "Produtor Fictício", cnpj: "11222333000181" },
    examiner: {
      name: "Dr. Examinador",
      profession: "physician",
      registration: "CRM 1/MA",
      registrationUf: "MA",
    },
    coordinator: { name: "Dra. Coordenadora", registration: "CRM 2/MA", rqe: "3" },
    risks: {
      validated: [{ description: "Ruído", agentType: "physical" }],
      pending: 0,
      usableSources: 1,
    },
    procedures: [],
    plannedProcedures: [],
    riskAbsence: null,
    ...overrides,
  };
}
const caepfCompany = {
  razaoSocial: "Produtor Fictício",
  cnpj: null,
  registrationType: "caepf" as const,
  caepf: CAEPF,
};

describe("inscrição da empresa (company-registration)", () => {
  it("documento do ASO pelo tipo escolhido; o outro número não substitui a escolha", () => {
    expect(companyAsoDocument({ cnpj: "11.222.333/0001-81" })).toMatchObject({
      ok: true,
      type: "cnpj",
      number: "11222333000181",
    });
    expect(companyAsoDocument(caepfCompany)).toMatchObject({
      ok: true,
      type: "caepf",
      number: CAEPF,
      label: "CAEPF",
    });
    expect(
      companyAsoDocument({
        registrationType: "caepf",
        cnpj: "11222333000181",
        caepf: null,
      }),
    ).toMatchObject({ ok: false, type: "caepf" });
    expect(
      companyAsoDocument({ registrationType: "cnpj", cnpj: null, caepf: CAEPF }),
    ).toMatchObject({ ok: false, type: "cnpj" });
  });

  it("S-2220: CNPJ → tpInsc 1 com a raiz; CAEPF → empregador pessoa física pelo CPF (tpInsc 2)", () => {
    expect(s2220Employer({ cnpj: "11222333000181" })).toEqual({
      ok: true,
      tpInsc: "1",
      nrInsc: "11222333",
    });
    expect(s2220Employer({ ...caepfCompany, employerCpf: EMPLOYER_CPF })).toEqual({
      ok: true,
      tpInsc: "2",
      nrInsc: EMPLOYER_CPF,
    });
    expect(s2220Employer({ ...caepfCompany, employerCpf: null })).toMatchObject({
      ok: false,
      problems: [{ code: "employer.cpf" }],
    });
    expect(s2220Employer({ ...caepfCompany, employerCpf: "52998224700" })).toMatchObject({
      ok: false,
      problems: [{ code: "employer.cpf" }],
    });
  });

  it("cadastro: CAEPF só com formato (14 dígitos), CPF do empregador com DV e só com CAEPF", () => {
    const base = { razaoSocial: "Produtor Fictício", riskGrade: 2 };
    const ok = companyInputSchema.parse({
      ...base,
      registrationType: "caepf",
      caepf: "123.456.789/012-34",
      employerCpf: "529.982.247-25",
    });
    expect(ok).toMatchObject({
      registrationType: "caepf",
      caepf: CAEPF,
      employerCpf: EMPLOYER_CPF,
    });
    // Sem o tipo: o repositório decide (criação = CNPJ; edição mantém a inscrição atual).
    expect(companyInputSchema.parse(base).registrationType).toBeUndefined();
    const issues = (input: Record<string, unknown>) => {
      const r = companyInputSchema.safeParse({ ...base, ...input });
      return r.success ? [] : r.error.issues.map((i) => i.path.join("."));
    };
    expect(issues({ registrationType: "caepf" })).toEqual(["caepf"]);
    expect(issues({ registrationType: "caepf", caepf: "1234" })).toContain("caepf");
    expect(
      issues({ registrationType: "caepf", caepf: CAEPF, employerCpf: "11111111111" }),
    ).toEqual(["employerCpf"]);
    expect(issues({ registrationType: "cnpj", employerCpf: EMPLOYER_CPF })).toEqual([
      "employerCpf",
    ]);
    // CAEPF ou CPF do empregador sem o tipo: recusa no tipo (nunca ignorados).
    expect(issues({ employerCpf: EMPLOYER_CPF })).toEqual(["registrationType"]);
    expect(issues({ caepf: CAEPF })).toEqual(["registrationType"]);
    expect(issues({ registrationType: "cnae" })).toEqual(["registrationType"]);
  });
});

describe("ASO v6 (CNPJ ou CAEPF)", () => {
  it("reprodução: empresa só com CAEPF hoje bloqueia (company_document); com a escolha CAEPF, não", () => {
    const onlyCaepf = facts({
      company: { razaoSocial: "Produtor Fictício", cnpj: null, caepf: CAEPF },
    });
    expect(asoReadiness(onlyCaepf).map((i) => i.code)).toContain("company_document");
    expect(
      asoReadiness(facts({ company: caepfCompany })).map((i) => i.code),
    ).not.toContain("company_document");
    const missing = asoReadiness(
      facts({ company: { ...caepfCompany, caepf: null } }),
    ).find((i) => i.code === "company_document");
    expect(missing?.severity).toBe("blocking");
    expect(missing?.message).toMatch(/CAEPF/);
  });

  it("CNPJ continua igual: sem CNPJ bloqueia; com CNPJ, não", () => {
    expect(
      asoReadiness(facts({ company: { razaoSocial: "X", cnpj: null } })).map(
        (i) => i.code,
      ),
    ).toContain("company_document");
    expect(asoReadiness(facts()).map((i) => i.code)).not.toContain("company_document");
  });

  it("conteúdo v6: tipo + número; CAEPF não vira CNPJ", () => {
    expect(ASO_CONTENT_SCHEMA_VERSION).toBe(6);
    const cnpj = composeAso(facts());
    expect(cnpj.company).toEqual({
      razaoSocial: "Produtor Fictício",
      registrationType: "cnpj",
      registration: "11222333000181",
      logo: null,
    });
    const caepf = composeAso(facts({ company: caepfCompany }));
    expect(caepf.company).toMatchObject({
      registrationType: "caepf",
      registration: CAEPF,
    });
    expect(asoContentHash(caepf)).not.toBe(asoContentHash(cnpj));
    expect(JSON.stringify(caepf)).not.toContain('"cnpj"');
  });

  it("PDF v6 imprime CAEPF ou CNPJ pelo tipo", () => {
    const opts = {
      version: 1,
      contentSha256: "a".repeat(64),
      generatedAt: "2026-10-21T15:00:00Z",
    };
    const caepf = buildAsoPdfHtml(
      composeAso(facts({ company: caepfCompany })) as unknown as ArchivedAsoContent,
      opts,
    );
    expect(caepf).toContain(`<td class="k">CAEPF</td><td>${CAEPF}</td>`);
    expect(caepf).toContain(`· CAEPF ${CAEPF}`);
    expect(caepf).not.toContain(">CNPJ<");
    const cnpj = buildAsoPdfHtml(
      composeAso(facts()) as unknown as ArchivedAsoContent,
      opts,
    );
    expect(cnpj).toContain('<td class="k">CNPJ</td><td>11.222.333/0001-81</td>');
  });

  it("fatos estáveis: prévia v5 (cnpj) e v6 com o mesmo CNPJ são o mesmo fato; trocar para CAEPF muda", () => {
    const v6 = composeAso(facts());
    const v5 = {
      ...v6,
      schemaVersion: 5,
      company: { razaoSocial: "Produtor Fictício", cnpj: "11222333000181", logo: null },
    };
    expect(asoStableFactsEqual(v5, v6)).toBe(true);
    expect(asoStableFactsEqual(v5, composeAso(facts({ company: caepfCompany })))).toBe(
      false,
    );
  });

  it("carimbo dos fatos do exame: CNPJ idêntico ao anterior; CAEPF entra só quando escolhido", () => {
    const stampFacts = (company: AsoExamStampFacts["company"]): AsoExamStampFacts => ({
      exam: {
        id: "e1",
        employeeId: "w1",
        companyId: "c1",
        doctorId: null,
        examType: "periodic",
        performedAt: "2026-10-20",
        aptitude: "fit",
      },
      employee: {
        fullName: "P",
        cpf: "1",
        gesId: null,
        jobRoleId: null,
        dismissalDate: null,
      },
      company,
      examiner: null,
      procedures: [],
      priorProcedures: [],
      waivers: [],
      reuses: [],
      examinerConclusion: null,
      specificAptitudes: [],
    });
    const legacy = asoExamFactsStamp(
      stampFacts({ razaoSocial: "X", cnpj: "11222333000181" }),
    );
    expect(
      asoExamFactsStamp(
        stampFacts({
          razaoSocial: "X",
          cnpj: "11222333000181",
          registrationType: "cnpj",
          caepf: CAEPF,
        }),
      ),
    ).toBe(legacy);
    expect(
      asoExamFactsStamp(
        stampFacts({
          razaoSocial: "X",
          cnpj: "11222333000181",
          registrationType: "caepf",
          caepf: CAEPF,
        }),
      ),
    ).not.toBe(legacy);
  });

  it("fluxo B: o documento confere com o CAEPF escolhido (14 dígitos, sem máscara de CNPJ)", () => {
    const exam = {
      workerName: "Pessoa Fictícia",
      workerCpf: "00000000191",
      companyCnpj: CAEPF,
      companyRegistrationType: "caepf" as const,
      examType: "periodic" as const,
      performedAt: "2026-10-20",
      aptitude: "fit" as const,
      examiner: { name: "Dr. Examinador", crm: "1", uf: "MA" },
    };
    const doc = {
      workerName: "Pessoa Fictícia",
      workerCpf: "00000000191",
      companyCnpj: CAEPF,
      examType: "periodic" as const,
      examDate: "2026-10-20",
      signerName: "Dr. Examinador",
      signerRegistration: "1",
      signerUf: "MA",
      conclusion: "fit" as const,
    };
    expect(externalAsoDivergences(doc, exam).map((d) => d.field)).not.toContain(
      "companyCnpj",
    );
    const wrong = externalAsoDivergences({ ...doc, companyCnpj: "11222333000181" }, exam);
    expect(wrong.find((d) => d.field === "companyCnpj")).toMatchObject({
      expected: CAEPF,
      found: "11222333000181",
    });
    const none = externalAsoDivergences(doc, { ...exam, companyCnpj: null });
    expect(none.find((d) => d.field === "companyCnpj")?.expected).toMatch(/sem CAEPF/);
  });
});

describe("recibo de resultado v2", () => {
  const input = (company: Parameters<typeof buildResultReceiptContent>[0]["company"]) =>
    buildResultReceiptContent({
      worker: { fullName: "Pessoa Fictícia", cpf: "00000000191" },
      company,
      procedure: { code: "0281", otherDescription: null, performedAt: "2026-10-18" },
      delivery: {
        occurredAt: new Date("2026-11-03T13:30:00Z"),
        method: "physical_copy",
        channelDescription: null,
        deliveredByKind: "office",
        deliveredByName: "Atendente Fictícia",
      },
    });
  it("tipo + número; o PDF imprime CAEPF ou CNPJ", () => {
    expect(RESULT_RECEIPT_CONTENT_SCHEMA_VERSION).toBe(2);
    const caepf = input(caepfCompany);
    expect(caepf.company).toEqual({
      razaoSocial: "Produtor Fictício",
      registrationType: "caepf",
      registration: CAEPF,
    });
    const opts = { contentSha256: "c".repeat(64), recordedAt: "2026-11-03T14:00:00Z" };
    expect(buildResultReceiptHtml(caepf, opts)).toContain(
      `<td class="k">CAEPF</td><td>${CAEPF}</td>`,
    );
    const cnpj = input({ razaoSocial: "Empresa", cnpj: "11222333000181" });
    expect(buildResultReceiptHtml(cnpj, opts)).toContain(
      '<td class="k">CNPJ</td><td>11.222.333/0001-81</td>',
    );
  });
});

describe("PCMSO", () => {
  const readinessInput = (company: Partial<PcmsoReadinessInput["company"]>) =>
    ({
      companyId: "c1",
      company: {
        razaoSocial: "Produtor Fictício",
        cnpj: "11222333000181",
        cnae: "0111-3",
        mainActivity: "Lavoura",
        riskGrade: 3,
        ...company,
      },
      activeEmployees: 3,
      coordinator: { medicoName: "Dra.", rqe: "1", rqeExceptionReason: null },
      proposal: buildExamProposal([]),
      usableRisks: [],
      activePhysicians: 1,
      examPlan: { approved: null, draftVersion: null },
      interpretationCriteriaMissing: null,
      analyticalReport: null,
    }) as PcmsoReadinessInput;
  const identity = (r: ReturnType<typeof checkPcmsoReadiness>) =>
    r.items.find((i) => i.code === "company_identity");

  it("reprodução: prontidão exigia CNPJ; com CAEPF escolhido, passa; sem o número do tipo, bloqueia", () => {
    expect(
      identity(checkPcmsoReadiness(readinessInput({ cnpj: null, caepf: CAEPF }))),
    ).toBeTruthy();
    expect(
      identity(checkPcmsoReadiness(readinessInput({ ...caepfCompany }))),
    ).toBeUndefined();
    expect(
      identity(
        checkPcmsoReadiness(readinessInput({ registrationType: "caepf", caepf: null })),
      )?.message,
    ).toBe("Informe a razão social e o CAEPF da empresa.");
    expect(identity(checkPcmsoReadiness(readinessInput({ cnpj: null })))?.message).toBe(
      "Informe a razão social e o CNPJ da empresa.",
    );
    expect(identity(checkPcmsoReadiness(readinessInput({})))).toBeUndefined();
  });

  it("PDF do PCMSO imprime o CAEPF quando o conteúdo o traz", () => {
    const html = buildPcmsoPdfHtml(
      {
        schemaVersion: 6,
        company: {
          razaoSocial: "Produtor Fictício",
          cnpj: "",
          registrationType: "caepf",
          registration: CAEPF,
        },
      } as ArchivedPcmsoContent,
      { version: 1, contentSha256: "d".repeat(64), generatedAt: "2026-12-01T13:00:00Z" },
    );
    expect(html).toContain(`<td class="k">CAEPF</td><td>${CAEPF}</td>`);
  });
});

describe("S-2220 do empregador pessoa física (CAEPF → CPF, tpInsc 2)", () => {
  const pkg = selectS2220Schema("2026-12-10")!;
  const caepfSource = s2220Source({
    employer: { cnpj: null, registrationType: "caepf", employerCpf: EMPLOYER_CPF },
  });

  it("ideEmpregador com tpInsc 2 e o CPF; Id do evento com o tpInsc certo; passa no XSD", async () => {
    const result = buildS2220FromSignedAso(caepfSource);
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.xml).toContain(
      `<ideEmpregador><tpInsc>2</tpInsc><nrInsc>${EMPLOYER_CPF}</nrInsc></ideEmpregador>`,
    );
    expect(result.xml).not.toContain(CAEPF);
    expect(result.eventId).toBe(
      s2220EventId(EMPLOYER_CPF, caepfSource.generatedAt, 1, "2"),
    );
    expect(result.eventId.startsWith(`ID2${EMPLOYER_CPF}000`)).toBe(true);
    await expect(validateS2220Xml(result.xml, pkg)).resolves.toEqual([]);
  });

  it("CAEPF sem CPF do empregador: pendência bloqueante employer.cpf", () => {
    const result = buildS2220FromSignedAso(
      s2220Source({
        employer: { cnpj: null, registrationType: "caepf", employerCpf: null },
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.map((p) => p.code)).toContain("employer.cpf");
  });

  it("CNPJ continua com tpInsc 1 e a raiz; o carimbo do CPF difere do da raiz", () => {
    const result = buildS2220FromSignedAso(s2220Source());
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.xml).toContain(
      "<ideEmpregador><tpInsc>1</tpInsc><nrInsc>11222333</nrInsc>",
    );
    expect(result.eventId.startsWith("ID111222333000000")).toBe(true);
    const stampFacts = (employer: (typeof caepfSource)["employer"]) => ({
      environment: caepfSource.environment,
      employer,
      employee: caepfSource.employee,
      exam: caepfSource.exam,
      signedAso: caepfSource.signedAso,
      procedures: [],
      coordinator: caepfSource.coordinator,
    });
    expect(s2220InputStamp(stampFacts(caepfSource.employer))).not.toBe(
      s2220InputStamp(stampFacts({ cnpj: "11222333000181" })),
    );
  });
});
