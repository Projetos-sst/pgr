import {
  HEALTH_RECORDS_FLOOR_MONTHS,
  healthRecordGuard,
  type HealthRecordGuardInput,
} from "@/shared/domains/retention/health-record-guard";

const base: HealthRecordGuardInput = {
  employeeStatus: "dismissed",
  dismissalDate: "2026-03-15",
  lastRecordOn: "2026-03-01",
  birthDate: "1980-06-10",
  annexV: { carcinogen: "no", ionizingRadiation: "no" },
};

describe("healthRecordGuard (NR-7 7.6.1.1, Anexo V 4.1 e 5.4, Lei 13.787)", () => {
  it("piso: 240 meses após o desligamento (fronteira exata)", () => {
    const g = healthRecordGuard(base);
    expect(HEALTH_RECORDS_FLOOR_MONTHS).toBe(240);
    expect(g).toMatchObject({
      status: "computed",
      minimumUntil: "2046-03-15",
      pending: [],
    });
    expect(g.bases.map((b) => b.reference)).toEqual([
      "NR-7 7.6.1.1",
      "Lei 13.787/2018 art. 6º",
    ]);
  });

  it("29/02: o dia inexistente cai no último dia do mês", () => {
    const g = healthRecordGuard({
      ...base,
      dismissalDate: "2024-02-29",
      lastRecordOn: "2023-01-01",
    });
    expect(g.minimumUntil).toBe("2044-02-29");
    const g2 = healthRecordGuard({
      ...base,
      dismissalDate: "2024-02-29",
      lastRecordOn: "2023-01-01",
      annexV: { carcinogen: "no", ionizingRadiation: "yes" },
      birthDate: "1950-01-01",
    });
    // 30 anos depois de 29/02/2024 → 28/02/2054 (2054 não é bissexto).
    expect(g2.bases.at(-1)?.until).toBe("2054-02-28");
  });

  it("último registro posterior ao desligamento vence (Lei 13.787)", () => {
    const g = healthRecordGuard({ ...base, lastRecordOn: "2027-08-20" });
    expect(g.minimumUntil).toBe("2047-08-20");
  });

  it("cancerígeno (sim ou desconhecido): 40 anos após o desligamento", () => {
    for (const carcinogen of ["yes", "unknown"] as const) {
      const g = healthRecordGuard({
        ...base,
        annexV: { carcinogen, ionizingRadiation: "no" },
      });
      expect(g.minimumUntil).toBe("2066-03-15");
    }
  });

  it("radiação: 75 anos de idade antes e depois do desligamento + 30 anos", () => {
    const old = healthRecordGuard({
      ...base,
      birthDate: "1950-01-01",
      annexV: { carcinogen: "no", ionizingRadiation: "yes" },
    });
    // 75 anos em 2025 < desligamento + 30 (2056): vale 2056.
    expect(old.minimumUntil).toBe("2056-03-15");
    const young = healthRecordGuard({
      ...base,
      birthDate: "2000-05-01",
      annexV: { carcinogen: "no", ionizingRadiation: "yes" },
    });
    // 75 anos em 2075 > 2056: vale 2075.
    expect(young.minimumUntil).toBe("2075-05-01");
  });

  it("radiação sem data de nascimento → indeterminado, com a pendência", () => {
    const g = healthRecordGuard({
      ...base,
      birthDate: null,
      annexV: { carcinogen: "unknown", ionizingRadiation: "unknown" },
    });
    expect(g).toMatchObject({
      status: "indeterminate",
      minimumUntil: null,
      pending: ["Informe a data de nascimento."],
    });
  });

  it("ativo ou afastado → a contagem ainda não começou", () => {
    for (const employeeStatus of ["active", "on_leave"] as const) {
      const g = healthRecordGuard({ ...base, employeeStatus });
      expect(g).toMatchObject({ status: "not_started", minimumUntil: null });
    }
  });

  it("desligado sem data de desligamento → indeterminado", () => {
    const g = healthRecordGuard({ ...base, dismissalDate: null });
    expect(g).toMatchObject({
      status: "indeterminate",
      pending: ["Informe a data de desligamento."],
    });
  });

  it("nunca devolve prazo menor que o piso, mesmo com último registro antigo", () => {
    const g = healthRecordGuard({ ...base, lastRecordOn: "1990-01-01" });
    expect(g.minimumUntil! >= "2046-03-15").toBe(true);
    const noRecord = healthRecordGuard({ ...base, lastRecordOn: null });
    expect(noRecord.minimumUntil).toBe("2046-03-15");
  });
});
