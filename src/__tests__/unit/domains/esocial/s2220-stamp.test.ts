import {
  isS2220InputStampV2,
  s2220CoordinatorOf,
  s2220InputStamp,
  s2220ProceduresOf,
  type S2220StampFacts,
} from "@/shared/domains/esocial/s2220-stamp";

/** Fatos fictícios de um S-2220 (NOB-110, auditoria Q-02/Q-03). */
const facts = (overrides: Partial<S2220StampFacts> = {}): S2220StampFacts => ({
  environment: "homologation",
  employer: { cnpj: "11.222.333/0001-81" },
  employee: { cpf: "529.982.247-25", registration: "MAT-1" },
  exam: { examType: "periodic", performedAt: "2026-10-20" },
  signedAso: {
    signedOn: "2026-10-21",
    conclusion: "fit",
    signerName: "Dra. Fictícia",
    signerRegistration: "88.001",
    signerUf: "pi",
  },
  procedures: [
    { procedureCode: "0281", otherDescription: null, performedAt: "2026-10-19" },
    { procedureCode: "0693", otherDescription: null, performedAt: "2026-10-18" },
  ],
  coordinator: { kind: "in_force", name: "Dra. Coordenadora", crm: "70001", uf: "MA" },
  ...overrides,
});

describe("carimbo v2 do S-2220 (NOB-110, Q-02/Q-03)", () => {
  it("versionado; mesma forma no XML → mesmo carimbo (máscara, ordem dos procedimentos, caixa da UF)", () => {
    const base = s2220InputStamp(facts());
    expect(base).toMatch(/^s2220-v2:[0-9a-f]{64}$/);
    expect(isS2220InputStampV2(base)).toBe(true);
    expect(isS2220InputStampV2('["legado v1"]')).toBe(false);
    expect(isS2220InputStampV2(null)).toBe(false);
    expect(
      s2220InputStamp(
        facts({
          employer: { cnpj: "11222333000999" }, // só a raiz (8 dígitos) vai ao XML
          employee: { cpf: "52998224725", registration: " MAT-1 " },
          signedAso: {
            ...facts().signedAso,
            signerRegistration: "88001",
            signerUf: "PI",
          },
          procedures: [...facts().procedures].reverse(),
        }),
      ),
    ).toBe(base);
  });

  it("cada fato que vai ao XML muda o carimbo (Q-02: tpAmb, matrícula, ASO, respMonit)", () => {
    const base = s2220InputStamp(facts());
    const variants: Partial<S2220StampFacts>[] = [
      { environment: "production" },
      { employer: { cnpj: "99.222.333/0001-81" } },
      { employee: { cpf: "11144477735", registration: "MAT-1" } },
      { employee: { cpf: "52998224725", registration: "MAT-2" } },
      { employee: { cpf: "52998224725", registration: null } },
      { exam: { examType: "return_to_work", performedAt: "2026-10-20" } },
      { exam: { examType: "periodic", performedAt: "2026-10-19" } },
      { signedAso: { ...facts().signedAso, signedOn: "2026-10-22" } },
      { signedAso: { ...facts().signedAso, conclusion: "unfit" } },
      { signedAso: { ...facts().signedAso, signerName: "Outra" } },
      { signedAso: { ...facts().signedAso, signerRegistration: "88002" } },
      { signedAso: { ...facts().signedAso, signerUf: "MA" } },
      { procedures: facts().procedures.slice(1) },
      {
        procedures: [
          ...facts().procedures,
          { procedureCode: "9999", otherDescription: "Outro", performedAt: "2026-10-18" },
        ],
      },
      { coordinator: { kind: "none" } },
      { coordinator: { kind: "overlap" } },
      { coordinator: { kind: "in_force", name: "Outra", crm: "70001", uf: "MA" } },
      {
        coordinator: {
          kind: "in_force",
          name: "Dra. Coordenadora",
          crm: "70002",
          uf: "MA",
        },
      },
      {
        coordinator: {
          kind: "in_force",
          name: "Dra. Coordenadora",
          crm: "70001",
          uf: "PI",
        },
      },
    ];
    const stamps = variants.map((v) => s2220InputStamp(facts(v)));
    for (const stamp of stamps) expect(stamp).not.toBe(base);
    expect(new Set(stamps).size).toBe(stamps.length);
  });

  it("procedimentos: os do exame e as fontes aproveitadas; fonte inexistente é apontada", () => {
    const own = [
      {
        id: "p1",
        procedureCode: "0281",
        otherDescription: null,
        performedAt: "2026-10-19",
      },
    ];
    const prior = [
      {
        id: "p0",
        procedureCode: "0693",
        otherDescription: null,
        performedAt: "2026-05-01",
      },
      {
        id: "px",
        procedureCode: "0296",
        otherDescription: null,
        performedAt: "2026-04-01",
      },
    ];
    expect(
      s2220ProceduresOf({
        procedures: own,
        reuses: [
          { procedureCode: "0693", sourceProcedureId: "p0" },
          { procedureCode: "0300", sourceProcedureId: "sumiu" },
        ],
        priorProcedures: prior,
      }),
    ).toEqual({ procedures: [own[0], prior[0]], missingSources: ["0300"] });
  });

  it("coordenador em vigor na data do exame (nenhum, sobreposição, único)", () => {
    const a = {
      startsOn: "2026-01-01",
      endsOn: null,
      medicoName: "A",
      medicoCrm: "1",
      medicoRegistrationUf: "MA",
    };
    expect(s2220CoordinatorOf([a], "2025-12-31")).toEqual({ kind: "none" });
    expect(s2220CoordinatorOf([a, { ...a, medicoName: "B" }], "2026-03-01")).toEqual({
      kind: "overlap",
    });
    expect(s2220CoordinatorOf([a], "2026-03-01")).toEqual({
      kind: "in_force",
      name: "A",
      crm: "1",
      uf: "MA",
    });
  });
});

describe("carimbo do S-2220 com empregador por CNPJ (F6c1)", () => {
  // Medido antes da F6c1 (7b99d956): o empregador pessoa física (CPF) entra sem mudar o carimbo
  // dos rascunhos de empresa com CNPJ.
  it("mesmo carimbo de antes para o empregador por CNPJ", () => {
    const stamp = s2220InputStamp(facts());
    // eslint-disable-next-line no-console
    if (process.env.ASO_HASH_DUMP) console.log("stamp", stamp);
    expect(stamp).toBe(
      "s2220-v2:c63a0b4f903fd05283b51635d34d4cc8baa9b692d996ae87fb5f5c4146608b98",
    );
  });
});
