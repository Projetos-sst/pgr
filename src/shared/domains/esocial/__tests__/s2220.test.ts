import {
  buildS2220FromSignedAso,
  isValidCpf,
  s2220EligibilityProblems,
  s2220DtAsoOf,
  s2220EventId,
  s2220ExamLockKey,
  s2220GenerateInputSchema,
  s2220ProblemFields,
  s2220ResequenceEventId,
  s2220WithEventId,
  TP_EXAME_OCUP,
  type S2220BuildResult,
  type S2220SignedAsoState,
} from "../s2220";
import {
  isMissingSignatureError,
  S2220_SCHEMA_PACKAGES,
  selectS2220Schema,
} from "../s2220-schema";
import type { ExamType } from "@/shared/domains/pgr/health-exams";

import { AUDIOMETRY_ID, GENERIC_ID, OTHER_ID, s2220Source } from "./s2220-fixtures";

function xmlOf(result: S2220BuildResult): string {
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.xml;
}

function problemCodes(result: S2220BuildResult): string[] {
  return result.ok ? [] : result.problems.map((p) => p.code);
}

describe("buildS2220FromSignedAso: mapeamento", () => {
  it.each<[ExamType, string]>([
    ["admissional", "0"],
    ["periodic", "1"],
    ["return_to_work", "2"],
    ["change_of_function", "3"],
    ["dismissal", "9"],
  ])("tipo %s → tpExameOcup %s", (examType, code) => {
    expect(TP_EXAME_OCUP[examType]).toBe(code);
    const xml = xmlOf(
      buildS2220FromSignedAso(
        s2220Source({ exam: { examType, performedAt: "2026-12-02" } }),
      ),
    );
    expect(xml).toContain(`<tpExameOcup>${code}</tpExameOcup>`);
  });

  it("monta empregador, vínculo, ASO, exame clínico e médico emitente", () => {
    const xml = xmlOf(buildS2220FromSignedAso(s2220Source()));
    expect(xml).toContain(
      '<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtMonit/v_S_01_03_00">',
    );
    expect(xml).toContain("<tpAmb>2</tpAmb>");
    expect(xml).toContain("<ideEmpregador><tpInsc>1</tpInsc><nrInsc>11222333</nrInsc>");
    expect(xml).toContain(
      "<ideVinculo><cpfTrab>52998224725</cpfTrab><matricula>MAT-0001</matricula></ideVinculo>",
    );
    expect(xml).toContain("<dtAso>2026-12-03</dtAso><resAso>1</resAso>");
    expect(xml).toContain(
      "<exame><dtExm>2026-12-02</dtExm><procRealizado>0295</procRealizado></exame>",
    );
    expect(xml).toContain(
      "<medico><nmMed>Ana Exemplo Examinadora</nmMed><nrCRM>123456</nrCRM><ufCRM>SP</ufCRM></medico>",
    );
    expect(xml).not.toContain("respMonit");
    expect(xml).not.toContain("indResult");
  });

  it("inapto → resAso 2; produção → tpAmb 1", () => {
    const base = s2220Source();
    const xml = xmlOf(
      buildS2220FromSignedAso(
        s2220Source({
          environment: "production",
          signedAso: { ...base.signedAso, conclusion: "unfit" },
        }),
      ),
    );
    expect(xml).toContain("<resAso>2</resAso>");
    expect(xml).toContain("<tpAmb>1</tpAmb>");
  });

  it("coordenador em vigor → respMonit sem CPF", () => {
    const xml = xmlOf(
      buildS2220FromSignedAso(
        s2220Source({
          coordinator: {
            kind: "in_force",
            name: "Carla Coordenadora",
            crm: "98-765",
            uf: "rj",
          },
        }),
      ),
    );
    expect(xml).toContain(
      "<respMonit><nmResp>Carla Coordenadora</nmResp><nrCRM>98765</nrCRM><ufCRM>RJ</ufCRM></respMonit>",
    );
    expect(xml).not.toContain("cpfResp");
  });

  it("Id do evento segue o padrão TS_Id (raiz do CNPJ + carimbo em São Paulo)", () => {
    const id = s2220EventId("11222333", new Date("2026-12-10T13:30:05Z"));
    expect(id).toBe("ID1112223330000002026121010300500001");
    expect(id).toHaveLength(36);
    expect(id).toMatch(/^ID\d{1}[A-Z0-9]{12}\d{21}$/);
  });
});

describe("buildS2220FromSignedAso: Id único e regras locais do leiaute", () => {
  it("usa o sequencial sorteado; trocar o sequencial troca só as 5 últimas posições", () => {
    const xml = xmlOf(buildS2220FromSignedAso(s2220Source({ eventSequence: 4271 })));
    expect(xml).toContain('<evtMonit Id="ID1112223330000002026121010300004271">');
    const from = "ID1112223330000002026121010300004271";
    const to = s2220ResequenceEventId(from, 99999);
    expect(to).toBe("ID1112223330000002026121010300099999");
    expect(s2220WithEventId(xml, from, to)).toContain(`<evtMonit Id="${to}">`);
    expect(s2220DtAsoOf(xml)).toBe("2026-12-03");
    expect(s2220DtAsoOf("<eSocial/>")).toBeNull();
  });

  it("o lock da geração é por exame (não por ASO)", () => {
    expect(s2220ExamLockKey("org_a", "exam-1")).toBe("esocial-s2220:org_a:exam-1");
  });

  it("admissional: recusa com outro S-2220 do funcionário com dtAso anterior", () => {
    const admissional = (otherDtAsos: string[]) =>
      buildS2220FromSignedAso(
        s2220Source({
          exam: { examType: "admissional", performedAt: "2026-12-02" },
          otherDtAsos,
        }),
      );
    expect(problemCodes(admissional(["2026-11-01"]))).toEqual(["aso.admissional_order"]);
    // Mesma data ou posterior: o admissional continua sendo o primeiro.
    expect(admissional(["2026-12-03", "2026-12-05"]).ok).toBe(true);
    // Fora do admissional, a regra não se aplica.
    expect(buildS2220FromSignedAso(s2220Source({ otherDtAsos: ["2026-11-01"] })).ok).toBe(
      true,
    );
  });

  it("fora do admissional, dtAso não pode ser anterior à admissão cadastrada", () => {
    const withAdmission = (
      admissionDate: string | null,
      examType: ExamType = "periodic",
    ) =>
      buildS2220FromSignedAso(
        s2220Source({
          employee: { cpf: "529.982.247-25", registration: "MAT-0001", admissionDate },
          exam: { examType, performedAt: "2026-12-02" },
        }),
      );
    expect(problemCodes(withAdmission("2026-12-04"))).toEqual(["aso.before_admission"]);
    expect(withAdmission("2026-12-03").ok).toBe(true);
    expect(withAdmission(null).ok).toBe(true);
    // O admissional é feito antes da admissão.
    expect(withAdmission("2026-12-20", "admissional").ok).toBe(true);
  });

  it("caracteres de controle inválidos no XML 1.0 são removidos (tab, LF e CR ficam)", () => {
    const xml = xmlOf(
      buildS2220FromSignedAso(
        s2220Source({
          signedAso: {
            ...s2220Source().signedAso,
            signerName: "Ana\u0000 Exemplo\u0007\u001F\uFFFF Examinadora",
          },
        }),
      ),
    );
    expect(xml).toContain("<nmMed>Ana Exemplo Examinadora</nmMed>");
  });
});

describe("buildS2220FromSignedAso: procedimentos", () => {
  it("ordena por data e código, com obsProc no código genérico e ordExame na audiometria", () => {
    const xml = xmlOf(
      buildS2220FromSignedAso(
        s2220Source({
          procedures: [
            {
              id: GENERIC_ID,
              procedureCode: "9999",
              otherDescription: "Teste de acuidade cromática",
              performedAt: "2026-12-02",
            },
            {
              id: AUDIOMETRY_ID,
              procedureCode: "0281",
              otherDescription: null,
              performedAt: "2026-11-20",
            },
          ],
          audiometryOrders: [{ procedureId: AUDIOMETRY_ID, order: "sequential" }],
        }),
      ),
    );
    const exames = xml.match(/<exame>.*?<\/exame>/g) ?? [];
    expect(exames).toEqual([
      "<exame><dtExm>2026-11-20</dtExm><procRealizado>0281</procRealizado><ordExame>2</ordExame></exame>",
      "<exame><dtExm>2026-12-02</dtExm><procRealizado>0295</procRealizado></exame>",
      "<exame><dtExm>2026-12-02</dtExm><procRealizado>9999</procRealizado><obsProc>Teste de acuidade cromática</obsProc></exame>",
    ]);
  });

  it("audiometria inicial → ordExame 1; código não genérico sem obsProc", () => {
    const xml = xmlOf(
      buildS2220FromSignedAso(
        s2220Source({
          procedures: [
            {
              id: AUDIOMETRY_ID,
              procedureCode: "0281",
              otherDescription: null,
              performedAt: "2026-12-01",
            },
            {
              id: OTHER_ID,
              procedureCode: "0693",
              otherDescription: null,
              performedAt: "2026-12-01",
            },
          ],
          audiometryOrders: [{ procedureId: AUDIOMETRY_ID, order: "initial" }],
        }),
      ),
    );
    expect(xml).toContain("<procRealizado>0281</procRealizado><ordExame>1</ordExame>");
    expect(xml).toContain("<procRealizado>0693</procRealizado></exame>");
  });

  it("0295 também lançado como procedimento na data do exame vira uma linha só", () => {
    const xml = xmlOf(
      buildS2220FromSignedAso(
        s2220Source({
          procedures: [
            {
              id: OTHER_ID,
              procedureCode: "0295",
              otherDescription: null,
              performedAt: "2026-12-02",
            },
          ],
        }),
      ),
    );
    expect(xml.match(/<procRealizado>0295<\/procRealizado>/g)).toHaveLength(1);
  });

  it("escapa caracteres reservados do XML", () => {
    const xml = xmlOf(
      buildS2220FromSignedAso(
        s2220Source({
          procedures: [
            {
              id: GENERIC_ID,
              procedureCode: "9999",
              otherDescription: "Teste <A> & B",
              performedAt: "2026-12-02",
            },
          ],
        }),
      ),
    );
    expect(xml).toContain("<obsProc>Teste &lt;A&gt; &amp; B</obsProc>");
  });
});

describe("buildS2220FromSignedAso: dado obrigatório ausente bloqueia", () => {
  it("código genérico sem descrição → obsProc", () => {
    const result = buildS2220FromSignedAso(
      s2220Source({
        procedures: [
          {
            id: GENERIC_ID,
            procedureCode: "0998",
            otherDescription: null,
            performedAt: "2026-12-02",
          },
        ],
      }),
    );
    expect(problemCodes(result)).toEqual([`procedure.${GENERIC_ID}.obsProc`]);
  });

  it("audiometria sem ordem informada → ordExame", () => {
    const result = buildS2220FromSignedAso(
      s2220Source({
        procedures: [
          {
            id: AUDIOMETRY_ID,
            procedureCode: "0281",
            otherDescription: null,
            performedAt: "2026-12-02",
          },
        ],
      }),
    );
    expect(problemCodes(result)).toEqual([`procedure.${AUDIOMETRY_ID}.ordExame`]);
  });

  it("lista todas as pendências de uma vez, sem XML", () => {
    const base = s2220Source();
    const result = buildS2220FromSignedAso(
      s2220Source({
        employer: { cnpj: null },
        employee: { cpf: "111.111.111-11", registration: "  " },
        signedAso: { ...base.signedAso, signerRegistration: "CRM-SP", signerUf: "XX" },
        coordinator: { kind: "overlap" },
        procedures: [
          {
            id: OTHER_ID,
            procedureCode: "0693",
            otherDescription: null,
            performedAt: "2026-12-05",
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    expect(problemCodes(result).sort()).toEqual(
      [
        "employer.cnpj",
        "employee.cpf",
        "employee.registration",
        "examiner.crm",
        "examiner.uf",
        "coordinator.overlap",
        `procedure.${OTHER_ID}.date`,
      ].sort(),
    );
  });

  it("CNPJ inválido, ASO com data futura, coordenador sem UF", () => {
    const base = s2220Source();
    const result = buildS2220FromSignedAso(
      s2220Source({
        employer: { cnpj: "11222333000100" },
        signedAso: { ...base.signedAso, signedOn: "2026-12-11" },
        coordinator: { kind: "in_force", name: "Carla", crm: "123", uf: null },
      }),
    );
    expect(problemCodes(result).sort()).toEqual(
      ["aso.date", "coordinator.uf", "employer.cnpj"].sort(),
    );
  });

  it("mesmo código e data com descrições diferentes bloqueia", () => {
    const result = buildS2220FromSignedAso(
      s2220Source({
        procedures: [
          {
            id: GENERIC_ID,
            procedureCode: "9999",
            otherDescription: "A",
            performedAt: "2026-12-02",
          },
          {
            id: OTHER_ID,
            procedureCode: "9999",
            otherDescription: "B",
            performedAt: "2026-12-02",
          },
        ],
      }),
    );
    expect(problemCodes(result)).toEqual([`procedure.${OTHER_ID}.duplicate`]);
  });

  it("problemas viram `fields` do 422", () => {
    expect(
      s2220ProblemFields([
        { code: "a", message: "x" },
        { code: "a", message: "y" },
      ]),
    ).toEqual({ a: "x y" });
  });

  it("CPF: dígito verificador", () => {
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("52998224724")).toBe(false);
    expect(isValidCpf("00000000000")).toBe(false);
  });
});

describe("s2220GenerateInputSchema", () => {
  it("default sem audiometria; recusa ordem desconhecida e campo extra", () => {
    expect(s2220GenerateInputSchema.parse({})).toEqual({ audiometryOrders: [] });
    expect(() =>
      s2220GenerateInputSchema.parse({
        audiometryOrders: [{ procedureId: AUDIOMETRY_ID, order: "third" }],
      }),
    ).toThrow();
    expect(() => s2220GenerateInputSchema.parse({ dtAso: "2026-01-01" })).toThrow();
  });
});

describe("s2220EligibilityProblems", () => {
  const ok: S2220SignedAsoState = {
    replacedById: null,
    outdated: false,
    outdatedComparable: true,
    effective: true,
    externalStatus: "not_applicable",
  };

  it("ASO vigente, correspondente e efetivo: sem pendência", () => {
    expect(s2220EligibilityProblems(ok, { currentResolved: true })).toEqual([]);
  });

  it("substituído, desatualizado, não comparável, fluxo B pendente, vigência ambígua", () => {
    const codes = (state: typeof ok, currentResolved = true) =>
      s2220EligibilityProblems(state, { currentResolved }).map((p) => p.code);
    expect(codes({ ...ok, replacedById: "x" })).toEqual(["aso.replaced"]);
    expect(codes({ ...ok, outdated: true })).toEqual(["aso.outdated"]);
    expect(codes({ ...ok, outdatedComparable: false })).toEqual(["aso.not_comparable"]);
    expect(
      codes({ ...ok, effective: false, externalStatus: "pending_clinical_release" }),
    ).toEqual(["aso.not_effective"]);
    expect(codes(ok, false)).toEqual(["aso.current_ambiguous"]);
  });
});

describe("selectS2220Schema: pacote pela data de geração", () => {
  it.each([
    ["2026-11-30", null],
    ["2026-12-01", "2026-12-01"],
    ["2026-12-13", "2026-12-01"],
    ["2026-12-14", "2026-12-14"],
    ["2027-01-17", "2026-12-14"],
    ["2027-01-18", "2027-01-18"],
    ["2028-05-01", "2027-01-18"],
  ])("%s → %s", (date, expected) => {
    expect(selectS2220Schema(date)?.productionDate ?? null).toBe(expected);
  });

  it("os 3 pacotes apontam para a mesma cópia (arquivos do S-2220 idênticos)", () => {
    expect(new Set(S2220_SCHEMA_PACKAGES.map((p) => p.directory))).toEqual(
      new Set(["2026-12-01"]),
    );
  });

  it("só a ausência de ds:Signature no envelope é tolerada", () => {
    expect(
      isMissingSignatureError(
        "Schemas validity error : Element '{http://www.esocial.gov.br/schema/evt/evtMonit/v_S_01_03_00}eSocial': Missing child element(s). Expected is ( {http://www.w3.org/2000/09/xmldsig#}Signature ).",
      ),
    ).toBe(true);
    expect(
      isMissingSignatureError(
        "Schemas validity error : Element '{http://www.esocial.gov.br/schema/evt/evtMonit/v_S_01_03_00}aso': Missing child element(s). Expected is ( medico ).",
      ),
    ).toBe(false);
  });
});
