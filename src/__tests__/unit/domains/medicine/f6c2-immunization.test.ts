/**
 * NOB-110 (F6c2, lacuna 8): imunização ocupacional (NR-7 7.3.2 l). Reprodução: o sistema não
 * tinha como controlar a imunização por trabalhador. Regras puras: requisito digitado pelo
 * coordenador (sem lista vacina × risco), registro só com categoria de recusa, situação derivada
 * (falta de dado nunca vira "em dia"), anulação e contagem por GES sem nome. Dados fictícios.
 */
import {
  countPendenciesByGes,
  deriveImmunizationSituation,
  effectiveRecords,
  immunizationRecordInputSchema,
  immunizationRequirementInputSchema,
  immunizationRequirementUpdateSchema,
  immunizationVoidSchema,
  normalizeVaccineName,
  type ImmunizationRecordFact,
} from "@/shared/domains/medicine/immunization";

const GES = "aaaaaaaa-0000-4000-8000-0000000000c1";
const TODAY = "2026-12-14";
const req = { vaccineName: "Vacina Fictícia X", requiredDoses: 3, boosterMonths: null };
let seq = 0;
const rec = (over: Partial<ImmunizationRecordFact>): ImmunizationRecordFact => {
  seq += 1;
  return {
    id: `r${seq}`,
    kind: "dose",
    vaccineName: "Vacina Fictícia X",
    doseLabel: "1",
    administeredOn: "2026-01-10",
    notAdministeredReason: null,
    voidsId: null,
    recordedAt: `2026-01-10T12:00:${String(seq).padStart(2, "0")}Z`,
    ...over,
  };
};

describe("F6c2 · imunização ocupacional (lacuna 8)", () => {
  it("requisito: esquema digitado, referência obrigatória, sem lista do sistema", () => {
    const base = {
      gesId: GES,
      vaccineName: "Vacina Fictícia X",
      requiredDoses: "3",
      boosterMonths: "",
      basisReference: "Recomendação fictícia do Ministério da Saúde, documento EXEMPLO.",
    };
    const parsed = immunizationRequirementInputSchema.parse(base);
    expect(parsed).toMatchObject({ requiredDoses: 3, boosterMonths: undefined });
    expect(
      immunizationRequirementInputSchema.safeParse({ ...base, basisReference: "curta" })
        .success,
    ).toBe(false);
    expect(
      immunizationRequirementInputSchema.safeParse({ ...base, requiredDoses: undefined })
        .success,
    ).toBe(false);
    expect(
      immunizationRequirementInputSchema.safeParse({ ...base, requiredDoses: 11 })
        .success,
    ).toBe(false);
    expect(
      immunizationRequirementInputSchema.safeParse({ ...base, boosterMonths: 241 })
        .success,
    ).toBe(false);
    // Campo que não existe (ex.: lista sugerida) é recusado.
    expect(
      immunizationRequirementInputSchema.safeParse({ ...base, suggested: true }).success,
    ).toBe(false);
    // GES e vacina não mudam na alteração; retirar é status.
    expect(
      immunizationRequirementUpdateSchema.safeParse({
        requiredDoses: 2,
        basisReference: base.basisReference,
        status: "retired",
        vaccineName: "Outra",
      }).success,
    ).toBe(false);
  });

  it("registro: dose com data e comprovação; recusa só com a categoria", () => {
    expect(
      immunizationRecordInputSchema.safeParse({
        kind: "dose",
        vaccineName: "Vacina Fictícia X",
        doseLabel: "1",
        administeredOn: "2026-02-30",
        evidenceType: "card_presented",
      }).success,
    ).toBe(false);
    expect(
      immunizationRecordInputSchema.safeParse({
        kind: "not_administered",
        vaccineName: "Vacina Fictícia X",
        reason: "medical_reason",
      }).success,
    ).toBe(true);
    // Sem detalhe clínico: campo de texto livre na recusa é recusado.
    expect(
      immunizationRecordInputSchema.safeParse({
        kind: "not_administered",
        vaccineName: "Vacina Fictícia X",
        reason: "medical_reason",
        detail: "alergia",
      }).success,
    ).toBe(false);
    expect(
      immunizationRecordInputSchema.safeParse({ kind: "voided", vaccineName: "X" })
        .success,
    ).toBe(false);
    expect(
      immunizationVoidSchema.safeParse({ reason: "Data digitada errada." }).success,
    ).toBe(true);
    expect(
      immunizationVoidSchema.safeParse({ reason: "Quadro de J45 relatado." }).success,
    ).toBe(false);
  });

  it("sem registro → pendente; nunca em dia por falta de dado", () => {
    const s = deriveImmunizationSituation(req, [], TODAY);
    expect(s).toMatchObject({ status: "no_record", bucket: "pending", primaryDoses: 0 });
  });

  it("esquema incompleto → pendente; rótulos distintos contam", () => {
    const s = deriveImmunizationSituation(
      req,
      [rec({ doseLabel: "1" }), rec({ doseLabel: "1" }), rec({ doseLabel: "2" })],
      TODAY,
    );
    expect(s).toMatchObject({ status: "incomplete", bucket: "pending", primaryDoses: 2 });
    // Reforço não completa o esquema primário.
    expect(
      deriveImmunizationSituation(
        req,
        [rec({ doseLabel: "1" }), rec({ doseLabel: "2" }), rec({ doseLabel: "booster" })],
        TODAY,
      ).status,
    ).toBe("incomplete");
  });

  it("esquema completo sem reforço → em dia; com reforço vencido → atrasada", () => {
    const doses = [
      rec({ doseLabel: "1", administeredOn: "2015-01-10" }),
      rec({ doseLabel: "2", administeredOn: "2015-02-10" }),
      rec({ doseLabel: "3", administeredOn: "2015-08-10" }),
    ];
    expect(deriveImmunizationSituation(req, doses, TODAY)).toMatchObject({
      status: "up_to_date",
      bucket: "up_to_date",
      nextDueOn: null,
    });
    const withBooster = { ...req, boosterMonths: 120 };
    expect(deriveImmunizationSituation(withBooster, doses, TODAY)).toMatchObject({
      status: "booster_due",
      bucket: "overdue",
      nextDueOn: "2025-08-10",
    });
    // O reforço renova a contagem a partir da última dose.
    expect(
      deriveImmunizationSituation(
        withBooster,
        [...doses, rec({ doseLabel: "booster", administeredOn: "2026-03-01" })],
        TODAY,
      ),
    ).toMatchObject({ status: "up_to_date", nextDueOn: "2036-03-01" });
    // Venceu ontem → atrasada (no próprio dia ainda vale; ver o teste da revisão).
    expect(
      deriveImmunizationSituation(
        { ...req, requiredDoses: 1, boosterMonths: 12 },
        [rec({ doseLabel: "single", administeredOn: "2025-12-13" })],
        TODAY,
      ).bucket,
    ).toBe("overdue");
  });

  it("revisão P2: rótulos não se somam; só 1..N distintos contam; dose única à parte", () => {
    const two = { ...req, requiredDoses: 2 };
    // "Dose única" + "1ª dose" num esquema de 2 doses: mistura incoerente → a conferir.
    const mixed = deriveImmunizationSituation(
      two,
      [rec({ doseLabel: "single" }), rec({ doseLabel: "1" })],
      TODAY,
    );
    expect(mixed).toMatchObject({ status: "to_review", bucket: "pending" });
    expect(mixed.label).toMatch(/^A conferir/);
    // "1", "2", "4" num esquema de 3: a 4ª não conta; faltam doses.
    expect(
      deriveImmunizationSituation(
        req,
        [rec({ doseLabel: "1" }), rec({ doseLabel: "2" }), rec({ doseLabel: "4" })],
        TODAY,
      ),
    ).toMatchObject({ status: "incomplete", primaryDoses: 2 });
    // Dose única só completa o esquema de dose única.
    expect(
      deriveImmunizationSituation(
        { ...req, requiredDoses: 1 },
        [rec({ doseLabel: "single" })],
        TODAY,
      ),
    ).toMatchObject({ status: "up_to_date", primaryDoses: 1 });
    expect(
      deriveImmunizationSituation(two, [rec({ doseLabel: "single" })], TODAY),
    ).toMatchObject({ status: "to_review", bucket: "pending" });
    // Esquema de dose única com "1ª dose" também fecha; com "single" + "1" é a conferir.
    expect(
      deriveImmunizationSituation(
        { ...req, requiredDoses: 1 },
        [rec({ doseLabel: "1" })],
        TODAY,
      ),
    ).toMatchObject({ status: "up_to_date" });
    expect(
      deriveImmunizationSituation(
        { ...req, requiredDoses: 1 },
        [rec({ doseLabel: "single" }), rec({ doseLabel: "1" })],
        TODAY,
      ).status,
    ).toBe("to_review");
    // Anulada a dose incoerente, volta a valer a regra normal.
    const wrong = rec({ doseLabel: "single" });
    expect(
      deriveImmunizationSituation(
        two,
        [
          wrong,
          rec({ doseLabel: "1" }),
          rec({ doseLabel: "2" }),
          rec({
            kind: "voided",
            doseLabel: null,
            administeredOn: null,
            voidsId: wrong.id,
          }),
        ],
        TODAY,
      ).status,
    ).toBe("up_to_date");
  });

  it("revisão nit: reforço que vence hoje ainda vale (atrasada só depois)", () => {
    const one = { ...req, requiredDoses: 1, boosterMonths: 12 };
    expect(
      deriveImmunizationSituation(one, [rec({ administeredOn: "2025-12-14" })], TODAY),
    ).toMatchObject({ status: "up_to_date", nextDueOn: TODAY });
    expect(
      deriveImmunizationSituation(one, [rec({ administeredOn: "2025-12-13" })], TODAY),
    ).toMatchObject({ status: "booster_due", nextDueOn: "2026-12-13" });
  });

  it("recusa ou motivo médico mais recente → não aplicada (só a categoria)", () => {
    const s = deriveImmunizationSituation(
      req,
      [
        rec({ doseLabel: "1" }),
        rec({
          kind: "not_administered",
          doseLabel: null,
          administeredOn: null,
          notAdministeredReason: "declined",
        }),
      ],
      TODAY,
    );
    expect(s).toMatchObject({
      status: "not_administered",
      bucket: "not_administered",
      notAdministeredReason: "declined",
    });
    // Dose depois da recusa volta a valer a regra das doses.
    expect(
      deriveImmunizationSituation(
        { ...req, requiredDoses: 1 },
        [
          rec({
            kind: "not_administered",
            doseLabel: null,
            administeredOn: null,
            notAdministeredReason: "medical_reason",
          }),
          rec({ doseLabel: "1" }),
        ],
        TODAY,
      ).status,
    ).toBe("up_to_date");
  });

  it("anulação tira o registro e a si mesma da conta", () => {
    const wrong = rec({ doseLabel: "1" });
    const fix = rec({
      kind: "voided",
      voidsId: wrong.id,
      doseLabel: null,
      administeredOn: null,
    });
    expect(effectiveRecords([wrong, fix])).toEqual([]);
    expect(
      deriveImmunizationSituation({ ...req, requiredDoses: 1 }, [wrong, fix], TODAY)
        .status,
    ).toBe("no_record");
  });

  it("vacina comparada sem acento e sem caixa; outra vacina não conta", () => {
    expect(normalizeVaccineName("  VACINA  fictícia x ")).toBe("vacina ficticia x");
    expect(
      deriveImmunizationSituation(
        { ...req, requiredDoses: 1 },
        [rec({ vaccineName: "vacina ficticia x" })],
        TODAY,
      ).status,
    ).toBe("up_to_date");
    expect(
      deriveImmunizationSituation(
        { ...req, requiredDoses: 1 },
        [rec({ vaccineName: "Outra Vacina Y" })],
        TODAY,
      ).status,
    ).toBe("no_record");
  });

  it("contagem por GES sem nome; GES sem requisito ativo não aparece", () => {
    const workers = [
      { id: "w1", gesId: "g1" },
      { id: "w2", gesId: "g1" },
      { id: "w3", gesId: "g2" },
      { id: "w4", gesId: null },
    ];
    const counts = countPendenciesByGes(
      workers,
      [{ ...req, requiredDoses: 1, gesId: "g1" }],
      new Map([["w1", [rec({ doseLabel: "1" })]]]),
      TODAY,
    );
    expect(counts).toEqual([
      {
        gesId: "g1",
        workers: 2,
        requirements: 1,
        upToDate: 1,
        pending: 1,
        overdue: 0,
        notAdministered: 0,
        workersWithPendency: 1,
      },
    ]);
    expect(JSON.stringify(counts)).not.toMatch(/w1|w2/);
  });
});
