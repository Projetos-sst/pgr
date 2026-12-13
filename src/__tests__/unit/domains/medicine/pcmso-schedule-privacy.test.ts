/**
 * Privacidade do cronograma nominal incorporado ao PCMSO definitivo (v7): só o necessário à
 * finalidade (trabalhador, função/GES, exame, tipo, periodicidade, mês previsto, situação e local).
 * Mesmo que as fontes tragam dado a mais (CPF, nascimento, contato, resultado, aptidão,
 * diagnóstico), nada disso chega ao conteúdo arquivado nem ao PDF. Dados fictícios.
 */
import {
  composePcmso,
  type PcmsoCompositionInput,
} from "@/shared/domains/medicine/pcmso-composition";
import {
  buildPcmsoPdfHtml,
  type ArchivedPcmsoContent,
} from "@/shared/domains/medicine/pcmso-pdf-template";

/** Valores sensíveis fictícios que nunca podem aparecer no PCMSO. */
const SENSITIVE = {
  cpf: "52998224725",
  cpfMasked: "529.982.247-25",
  birthDate: "1987-04-23",
  birthDateBr: "23/04/1987",
  email: "trabalhadora.ficticia@exemplo.invalid",
  phone: "(00) 91234-5678",
  aptitude: "Inapto temporariamente FICTÍCIO",
  diagnosis: "Diagnóstico fictício CID-X99",
  result: "Resultado alterado fictício",
  record: "Anotação de prontuário fictícia",
};

const leakyEmployee = {
  id: "e1",
  name: "Trabalhadora FICTÍCIA (EXEMPLO)",
  status: "active",
  gesId: "g1",
  gesName: "Produção",
  jobRoleTitle: "Operadora Fictícia",
  admissionDate: "2024-03-04",
  // Campos que o repositório não lê; se viessem, não podem passar adiante.
  cpf: SENSITIVE.cpf,
  birthDate: SENSITIVE.birthDate,
  email: SENSITIVE.email,
  phone: SENSITIVE.phone,
  aptitude: SENSITIVE.aptitude,
  diagnosis: SENSITIVE.diagnosis,
};

function input(): PcmsoCompositionInput {
  return {
    cycleStart: "2026-12-01",
    company: {
      razaoSocial: "Empresa Fictícia Ltda",
      cnpj: "00000000000000",
      cnae: "0000-0",
      mainActivity: "Atividade fictícia",
      riskGrade: 2,
      activeEmployees: 1,
    },
    coordinator: {
      name: "Dra. Fictícia",
      crm: "00000",
      registrationUf: "XX",
      rqe: "00000",
      rqeExceptionReason: null,
      startsOn: "2026-01-01",
    },
    riskSources: [
      { id: "s1", kind: "internal", origin: "PGR interno", title: "PGR", version: "1" },
    ],
    risks: [
      {
        exposureGroup: "Produção",
        jobRole: "",
        description: "Ruído fictício",
        agentType: "physical",
        possibleInjuries: null,
      },
    ],
    plan: {
      id: "p1",
      version: 1,
      approvedAt: "2026-11-30T12:00:00.000Z",
      approvedByName: "Dra. Fictícia",
      items: [
        {
          exposureGroup: "Produção",
          jobRole: "",
          procedureCode: "0281",
          otherDescription: null,
          decision: "kept",
          periodicity: "Anual",
          origin: "suggested",
          examTypes: ["admissional", "periodic"],
          periodicityMonths: 12,
          clinicName: "Clínica Fictícia",
          gesId: "g1",
        },
      ],
    },
    scheduleSources: {
      companyId: "c1",
      today: "2026-12-01",
      employees: [leakyEmployee],
      examsByEmployee: {
        e1: [
          {
            performedAt: "2026-02-10",
            companyId: "c1",
            ...{ aptitude: SENSITIVE.aptitude, result: SENSITIVE.result },
          },
        ],
      },
      proceduresByEmployee: {
        e1: [
          {
            procedureCode: "0281",
            otherDescription: null,
            performedAt: "2026-02-10",
            companyId: "c1",
            ...{ result: SENSITIVE.result, record: SENSITIVE.record },
          },
        ],
      },
    },
    examiners: [],
    interpretationCriteria: [],
    analyticalReport: null,
    pendingSections: [],
    structure: {
      workUnits: [],
      ges: [{ id: "g1", name: "Produção", workUnitName: null }],
      gesJobRoles: [],
      employees: [
        {
          status: "active",
          gesName: "Produção",
          jobRoleTitle: "Operadora Fictícia",
          workUnitName: null,
          ...{ cpf: SENSITIVE.cpf, name: leakyEmployee.name },
        },
      ],
    },
  };
}

const options = {
  version: 1,
  contentSha256: "e".repeat(64),
  generatedAt: "2026-12-12T13:00:00.000Z",
};

describe("cronograma nominal no PCMSO (v7): só o necessário à finalidade", () => {
  const content = composePcmso(input());
  const html = buildPcmsoPdfHtml(content as unknown as ArchivedPcmsoContent, options);
  const schedule = html.slice(
    html.indexOf('id="cronograma"'),
    html.indexOf('id="cronograma-anual"'),
  );

  it("o conteúdo arquivado guarda só os campos permitidos de cada linha", () => {
    const allowed = [
      "kind",
      "status",
      "functionAndGes",
      "exam",
      "typeLabel",
      "periodicity",
      "worker",
      "monthLabel",
      "clinic",
    ];
    expect(content.schedule!.rows.length).toBeGreaterThan(0);
    for (const row of content.schedule!.rows)
      expect(Object.keys(row).every((key) => allowed.includes(key))).toBe(true);
    expect(content.schedule!.rows[0].worker).toBe("Trabalhadora FICTÍCIA (EXEMPLO)");
  });

  it("nenhum dado clínico ou pessoal desnecessário no conteúdo nem no PDF", () => {
    const archived = JSON.stringify(content);
    for (const value of Object.values(SENSITIVE)) {
      expect([value, archived.includes(value)]).toEqual([value, false]);
      expect([value, html.includes(value)]).toEqual([value, false]);
    }
    // O efetivo usa só a classificação: nem o nome aparece fora do cronograma.
    expect(JSON.stringify(content.headcount)).not.toContain(leakyEmployee.name);
  });

  it("o PDF mostra só as colunas da finalidade, sem termo clínico no cronograma", () => {
    const headers = [...schedule.matchAll(/<th class="[^"]*">([^<]*)<\/th>/g)].map(
      (m) => m[1],
    );
    expect(headers).toEqual([
      "Trabalhador",
      "Função + GES",
      "Exame",
      "Tipo",
      "Periodicidade",
      "Mês previsto",
      "Situação",
      "Local",
    ]);
    // Só a tabela (a nota do cronograma diz, de propósito, que ele não tem aptidão nem diagnóstico).
    const table = schedule.slice(
      schedule.indexOf('<table class="grid schedule schedule-v7"'),
    );
    const lower = table.toLowerCase();
    for (const term of [
      "nascimento",
      "aptidão",
      "inapto",
      "resultado",
      "diagnóstico",
      "prontuário",
      "e-mail",
      "telefone",
    ])
      expect([term, lower.includes(term)]).toEqual([term, false]);
    for (const term of ["cpf", "apto", "cid"])
      expect([term, new RegExp(`\\b${term}\\b`).test(lower)]).toEqual([term, false]);
  });
});
