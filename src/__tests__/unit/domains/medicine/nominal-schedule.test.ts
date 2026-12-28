/**
 * Cronograma nominal do PCMSO (questionário do médico, P2): casamento por id e por nome, mês do
 * periódico, atraso, admissional só sem exame, tipos sob demanda, avisos de cadastro, último exame
 * só da mesma empresa e CSV. Dados fictícios.
 */
import {
  buildNominalSchedule,
  filterNominalSchedule,
  freezeNominalSchedule,
  nominalScheduleCsv,
  sortNominalSchedule,
  type NominalScheduleEmployee,
  type NominalScheduleInput,
  type NominalSchedulePlanItem,
} from "@/shared/domains/medicine/nominal-schedule";

const COMPANY = "company-a";
const OTHER_COMPANY = "company-b";
const GES_PROD = "ges-prod";

const item = (
  overrides: Partial<NominalSchedulePlanItem> = {},
): NominalSchedulePlanItem => ({
  exposureGroup: "Produção",
  jobRole: "",
  gesId: GES_PROD,
  procedureCode: "0281",
  otherDescription: null,
  decision: "kept",
  examTypes: ["admissional", "periodic", "dismissal"],
  periodicityMonths: 12,
  clinicName: "Clínica Fictícia",
  ...overrides,
});

const employee = (
  overrides: Partial<NominalScheduleEmployee> = {},
): NominalScheduleEmployee => ({
  id: "e1",
  name: "Ana EXEMPLO",
  status: "active",
  gesId: GES_PROD,
  gesName: "Produção",
  jobRoleTitle: "Operadora",
  admissionDate: "2025-03-10",
  ...overrides,
});

function build(overrides: Partial<NominalScheduleInput> = {}) {
  return buildNominalSchedule({
    companyId: COMPANY,
    planItems: [item()],
    employees: [employee()],
    lastExamsByEmployee: {},
    cycle: { start: "2026-12-01", end: "2027-11-30" },
    today: "2026-12-10",
    ...overrides,
  });
}

/** Último exame clínico e audiometria (0281) no mesmo dia, na empresa. */
const sameDay = (performedAt: string, companyId = COMPANY) => ({
  lastExamsByEmployee: {
    e1: [{ performedAt, companyId, examType: "admissional" as const }],
  },
  lastProceduresByEmployee: {
    e1: [{ procedureCode: "0281", otherDescription: null, performedAt, companyId }],
  },
});

const planned = (schedule: ReturnType<typeof build>) =>
  schedule.rows.filter((r) => r.kind === "planned");

describe("buildNominalSchedule", () => {
  it("casa pelo id do GES e calcula o periódico a partir do último exame na empresa", () => {
    const schedule = build(sameDay("2026-04-15"));
    const rows = planned(schedule);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      typeLabel: "Periódico",
      periodicity: "12 meses",
      worker: "Ana EXEMPLO",
      functionAndGes: "Operadora · Produção",
      dueOn: "2027-04-15",
      dueMonth: "2027-04",
      monthLabel: "04/2027",
      status: "in_cycle",
      basis: "last_exam",
      clinic: "Clínica Fictícia",
      matchedBy: "id",
    });
    expect(schedule.warnings).toEqual([]);
  });

  it("id do GES diferente não casa, mesmo com o mesmo nome", () => {
    const schedule = build({ employees: [employee({ gesId: "outro-ges" })] });
    expect(planned(schedule)).toHaveLength(0);
    expect(schedule.rows[0]).toMatchObject({ kind: "warning", worker: "Ana EXEMPLO" });
  });

  it("sem id no item (PGR externo) casa pelo nome normalizado e avisa", () => {
    const schedule = build({
      planItems: [item({ gesId: null, exposureGroup: "  PRODUÇÃO " })],
      ...sameDay("2026-06-01"),
    });
    expect(planned(schedule)[0]).toMatchObject({
      matchedBy: "name",
      dueOn: "2027-06-01",
    });
    expect(schedule.warnings[0]).toMatch(/pelo nome/);
  });

  it("item com função só vale para a mesma função; sem função vale para o GES", () => {
    const schedule = build({
      planItems: [
        item({ jobRole: "Soldador", procedureCode: "1057" }),
        item({ jobRole: "", procedureCode: "0295" }),
      ],
      lastExamsByEmployee: {
        e1: [
          {
            performedAt: "2026-06-01",
            companyId: COMPANY,
            examType: "admissional" as const,
          },
        ],
      },
    });
    expect(planned(schedule).map((r) => r.procedureCode)).toEqual(["0295"]);
  });

  it("último exame de OUTRA empresa não conta: periódico pela admissão e admissional previsto", () => {
    const schedule = build({
      lastExamsByEmployee: {
        e1: [{ performedAt: "2026-11-01", companyId: OTHER_COMPANY }],
      },
    });
    const rows = planned(schedule);
    expect(rows.map((r) => r.typeLabel)).toEqual(["Admissional", "Periódico"]);
    expect(rows[0]).toMatchObject({ dueOn: "2025-03-10", status: "overdue" });
    expect(rows[1]).toMatchObject({
      dueOn: "2026-03-10",
      basis: "admission",
      status: "overdue",
    });
    expect(schedule.summary.overdue).toBe(2);
  });

  it("admissional só para quem não tem exame ADMISSIONAL na empresa (F6a, NR-7 7.5.8 I)", () => {
    const schedule = build({
      lastExamsByEmployee: {
        e1: [{ performedAt: "2026-01-20", companyId: COMPANY, examType: "admissional" }],
      },
    });
    expect(planned(schedule).map((r) => r.typeLabel)).toEqual(["Periódico"]);
    const periodicOnly = build({
      lastExamsByEmployee: {
        e1: [{ performedAt: "2026-01-20", companyId: COMPANY, examType: "periodic" }],
      },
    });
    expect(planned(periodicOnly).map((r) => r.typeLabel)).toEqual([
      "Admissional",
      "Periódico",
    ]);
  });

  it("vencimento depois do ciclo fica fora do ciclo", () => {
    const schedule = build({
      planItems: [item({ periodicityMonths: 24 })],
      ...sameDay("2026-06-01"),
    });
    expect(planned(schedule)[0]).toMatchObject({
      dueOn: "2028-06-01",
      status: "out_of_cycle",
    });
  });

  it("retorno, mudança de riscos e demissional são sob demanda, uma linha por grupo e exame", () => {
    const schedule = build({
      planItems: [
        item({
          examTypes: ["periodic", "change_of_function", "return_to_work", "dismissal"],
        }),
      ],
      employees: [
        employee(),
        employee({ id: "e2", name: "Bruno EXEMPLO", jobRoleTitle: "Operador" }),
      ],
    });
    const demand = schedule.rows.filter((r) => r.kind === "on_demand");
    expect(demand).toHaveLength(1);
    expect(demand[0]).toMatchObject({
      typeLabel: "Mudança de riscos ocupacionais, Retorno ao Trabalho, Demissional",
      periodicity: "sob demanda",
      monthLabel: "sob demanda",
      worker: "Todos do grupo (2 trabalhadores)",
      functionAndGes: "Todas as funções · Produção",
    });
  });

  it("item sem tipos (plano legado) vira linha 'a definir' e aviso", () => {
    const schedule = build({
      planItems: [item({ examTypes: null, periodicityMonths: null, clinicName: null })],
    });
    expect(schedule.rows[0]).toMatchObject({
      kind: "to_define",
      typeLabel: "a definir",
      periodicity: "a definir",
      monthLabel: "a definir",
      clinic: "a definir",
    });
    expect(schedule.warnings.join(" ")).toMatch(/sem tipos de exame/);
  });

  it("trabalhador sem GES/função gera linha de aviso; inativos e itens retirados ficam fora", () => {
    const schedule = build({
      planItems: [item(), item({ procedureCode: "1057", decision: "removed" })],
      employees: [
        employee({ id: "e9", name: "Sem Grupo EXEMPLO", gesId: null, gesName: null }),
        employee({ id: "e8", name: "Desligado EXEMPLO", status: "dismissed" }),
      ],
    });
    expect(schedule.rows).toHaveLength(1);
    // A função do cadastro continua visível na linha de aviso.
    expect(schedule.rows[0]).toMatchObject({
      kind: "warning",
      functionAndGes: "Operadora · sem GES",
      worker: "Sem Grupo EXEMPLO",
    });
    const noRole = build({
      employees: [employee({ gesId: null, gesName: null, jobRoleTitle: null })],
    });
    expect(noRole.rows[0].functionAndGes).toBe("Sem GES/função");
    expect(schedule.summary).toMatchObject({ employees: 1, warnings: 1 });
  });

  it("complementar conta do último do MESMO procedimento: audiometria 2024 + clínico 2026 → atrasada", () => {
    const schedule = build({
      planItems: [item(), item({ procedureCode: "0295", examTypes: ["periodic"] })],
      lastExamsByEmployee: {
        e1: [
          {
            performedAt: "2026-06-01",
            companyId: COMPANY,
            examType: "admissional" as const,
          },
        ],
      },
      lastProceduresByEmployee: {
        e1: [
          {
            procedureCode: "0281",
            otherDescription: null,
            performedAt: "2024-05-10",
            companyId: COMPANY,
          },
          // Audiometria em outra empresa não conta (MED-07).
          {
            procedureCode: "0281",
            otherDescription: null,
            performedAt: "2026-05-01",
            companyId: OTHER_COMPANY,
          },
        ],
      },
    });
    const byCode = Object.fromEntries(planned(schedule).map((r) => [r.procedureCode, r]));
    expect(byCode["0281"]).toMatchObject({
      dueOn: "2025-05-10",
      status: "overdue",
      basis: "last_exam",
    });
    expect(byCode["0295"]).toMatchObject({ dueOn: "2027-06-01", status: "in_cycle" });
  });

  it("retorno ao trabalho (exame sem o complementar) não renova o complementar", () => {
    // O retorno de 2026-11 entra como último exame na empresa: renova o clínico, não a audiometria.
    const schedule = build({
      planItems: [item(), item({ procedureCode: "0295", examTypes: ["periodic"] })],
      lastExamsByEmployee: {
        e1: [
          {
            performedAt: "2026-11-20",
            companyId: COMPANY,
            examType: "admissional" as const,
          },
        ],
      },
      lastProceduresByEmployee: {
        e1: [
          {
            procedureCode: "0281",
            otherDescription: null,
            performedAt: "2025-10-01",
            companyId: COMPANY,
          },
        ],
      },
    });
    const byCode = Object.fromEntries(planned(schedule).map((r) => [r.procedureCode, r]));
    expect(byCode["0281"]).toMatchObject({ dueOn: "2026-10-01", status: "overdue" });
    expect(byCode["0295"]).toMatchObject({ dueOn: "2027-11-20", status: "in_cycle" });
  });

  it("9999 casa também pela descrição; sem registro do complementar, conta da admissão", () => {
    const other = item({ procedureCode: "9999", otherDescription: "Ácido hipúrico" });
    const schedule = build({
      planItems: [other],
      lastExamsByEmployee: {
        e1: [
          {
            performedAt: "2026-06-01",
            companyId: COMPANY,
            examType: "admissional" as const,
          },
        ],
      },
      lastProceduresByEmployee: {
        e1: [
          {
            procedureCode: "9999",
            otherDescription: "Outro exame",
            performedAt: "2026-06-01",
            companyId: COMPANY,
          },
        ],
      },
    });
    expect(planned(schedule)[0]).toMatchObject({
      dueOn: "2026-03-10",
      basis: "admission",
    });
    const matched = build({
      planItems: [other],
      lastExamsByEmployee: {
        e1: [
          {
            performedAt: "2026-06-01",
            companyId: COMPANY,
            examType: "admissional" as const,
          },
        ],
      },
      lastProceduresByEmployee: {
        e1: [
          {
            procedureCode: "9999",
            otherDescription: " ácido HIPÚRICO ",
            performedAt: "2026-06-01",
            companyId: COMPANY,
          },
        ],
      },
    });
    expect(planned(matched)[0]).toMatchObject({
      dueOn: "2027-06-01",
      basis: "last_exam",
    });
  });

  it("periódico de 6 meses: todas as ocorrências no ciclo; atrasado seguido das recorrências", () => {
    const six = build({
      planItems: [item({ examTypes: ["periodic"], periodicityMonths: 6 })],
      ...sameDay("2026-10-01"),
    });
    expect(planned(six).map((r) => [r.dueOn, r.status])).toEqual([
      ["2027-04-01", "in_cycle"],
      ["2027-10-01", "in_cycle"],
    ]);
    const late = build({
      planItems: [item({ examTypes: ["periodic"], periodicityMonths: 6 })],
      ...sameDay("2026-03-01"),
    });
    expect(planned(late).map((r) => [r.dueOn, r.status])).toEqual([
      ["2026-09-01", "overdue"],
      ["2027-03-01", "in_cycle"],
      ["2027-09-01", "in_cycle"],
    ]);
    expect(new Set(planned(late).map((r) => r.key)).size).toBe(3);
    // 12 meses ou mais: uma linha só.
    expect(planned(build(sameDay("2026-03-01")))).toHaveLength(1);
  });

  it("sem admissão nem exame, o periódico fica com mês a definir", () => {
    const schedule = build({ employees: [employee({ admissionDate: null })] });
    expect(schedule.rows.map((r) => [r.typeLabel, r.monthLabel])).toEqual([
      ["Admissional", "a definir"],
      ["Periódico", "a definir"],
      ["Demissional", "sob demanda"],
    ]);
  });

  it("não expõe dado clínico: só as colunas do cronograma", () => {
    const frozen = freezeNominalSchedule(
      build({
        lastExamsByEmployee: {
          e1: [
            {
              performedAt: "2026-04-15",
              companyId: COMPANY,
              examType: "admissional" as const,
            },
          ],
        },
      }),
    );
    expect(Object.keys(frozen.rows[0]).sort()).toEqual(
      [
        "clinic",
        "exam",
        "functionAndGes",
        "kind",
        "monthLabel",
        "periodicity",
        "status",
        "typeLabel",
        "worker",
      ].sort(),
    );
    expect(JSON.stringify(frozen.rows)).not.toMatch(
      /aptid|apto|resultado|diagn[oó]stico/i,
    );
  });
});

describe("filtros e CSV", () => {
  const schedule = build({
    planItems: [item(), item({ procedureCode: "0295", examTypes: ["periodic"] })],
    ...sameDay("2026-04-15"),
  });

  it("filtra por mês, GES e tipo", () => {
    expect(filterNominalSchedule(schedule.rows, { month: "2027-04" })).toHaveLength(2);
    expect(filterNominalSchedule(schedule.rows, { month: "2027-05" })).toHaveLength(0);
    expect(filterNominalSchedule(schedule.rows, { ges: "produção" })).toHaveLength(3);
    expect(filterNominalSchedule(schedule.rows, { type: "dismissal" })).toHaveLength(1);
  });

  it("ordena por trabalhador, Função + GES e tipo; padrão/desconhecido mantém a ordem do mês", () => {
    const multi = build({
      planItems: [item()],
      employees: [
        employee({ id: "e1", name: "Bruno EXEMPLO", admissionDate: "2025-01-10" }),
        employee({
          id: "e2",
          name: "Ana EXEMPLO",
          jobRoleTitle: "Soldadora",
          admissionDate: "2025-06-10",
        }),
      ],
      lastExamsByEmployee: {
        e1: [
          {
            performedAt: "2026-02-01",
            companyId: COMPANY,
            examType: "admissional" as const,
          },
        ],
        e2: [
          {
            performedAt: "2026-08-01",
            companyId: COMPANY,
            examType: "admissional" as const,
          },
        ],
      },
    });
    const byMonth = sortNominalSchedule(multi.rows, "month");
    expect(byMonth.map((r) => r.key)).toEqual(multi.rows.map((r) => r.key));
    expect(sortNominalSchedule(multi.rows, "inventado").map((r) => r.key)).toEqual(
      multi.rows.map((r) => r.key),
    );
    const planned = (rows: typeof multi.rows) => rows.filter((r) => r.kind === "planned");
    expect(planned(byMonth).map((r) => r.worker)).toEqual([
      "Bruno EXEMPLO",
      "Ana EXEMPLO",
    ]);
    expect(
      planned(sortNominalSchedule(multi.rows, "worker")).map((r) => r.worker),
    ).toEqual(["Ana EXEMPLO", "Bruno EXEMPLO"]);
    expect(
      planned(sortNominalSchedule(multi.rows, "ges")).map((r) => r.functionAndGes),
    ).toEqual(["Operadora · Produção", "Soldadora · Produção"]);
    const byType = sortNominalSchedule(schedule.rows, "type");
    expect(byType.map((r) => r.examTypes[0])).toEqual([
      "periodic",
      "periodic",
      "dismissal",
    ]);
    // Ordenar não altera as linhas.
    expect(new Set(byType)).toEqual(new Set(schedule.rows));
  });

  it("CSV com BOM, ';' e as 7 colunas + situação", () => {
    const csv = nominalScheduleCsv(schedule.rows);
    const [header, first] = csv.replace(/^﻿/, "").split("\r\n");
    expect(csv.startsWith("﻿")).toBe(true);
    expect(header).toBe(
      "Função + GES;Exame;Tipo;Periodicidade;Trabalhador;Mês previsto;Clínica/local;Situação",
    );
    expect(first.split(";")).toHaveLength(8);
    expect(
      nominalScheduleCsv([{ ...schedule.rows[0], worker: 'Nome; "aspas"' }]),
    ).toContain('"Nome; ""aspas"""');
  });

  it("CSV neutraliza fórmula: célula iniciada por = + - @ tab ou CR ganha o prefixo '", () => {
    const cells = (worker: string) =>
      nominalScheduleCsv([{ ...schedule.rows[0], worker }])
        .replace(/^﻿/, "")
        .split("\r\n")[1];
    expect(cells('=HYPERLINK("http://x","y")').split(";")[4]).toBe(
      `"'=HYPERLINK(""http://x"",""y"")"`,
    );
    for (const evil of ["+1+1", "-2+3", "@SUM(A1)", "\tX"])
      expect(cells(evil).split(";")[4]).toBe(`'${evil}`);
    expect(cells("\r=1")).toContain(`"'\r=1"`);
    // Texto comum e travessão não mudam.
    expect(cells("Ana EXEMPLO").split(";")[4]).toBe("Ana EXEMPLO");
    expect(cells("— nota").split(";")[4]).toBe("— nota");
  });
});
