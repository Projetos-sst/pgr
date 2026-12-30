/**
 * Amostras do PDF da prévia do PCMSO (NOB-109) para conferência visual do leiaute. Dados 100%
 * fictícios, marcados "EXEMPLO"; nada é lido do banco nem do storage. O conteúdo passa pelo mesmo
 * `composePcmso` do app e pelo mesmo template (`buildPcmsoPdfHtml` + rodapé); só a conversão
 * HTML → PDF é feita aqui direto no Gotenberg local (sem token).
 *
 *   node --conditions=react-server --import tsx scripts/medicine/render-pcmso-samples.ts <pasta-de-saída> [gotenbergUrl]
 *
 * gotenbergUrl padrão: http://localhost:3001. As amostras não são versionadas.
 *
 * Saída: prévia simples, prévia multissetor (com plano por tipo de exame, cronograma nominal de
 * ~25 trabalhadores fictícios e campanhas de saúde do ciclo), `cronograma-exemplo.pdf` (só o
 * cronograma da multissetor) e `campanhas-exemplo.pdf` (plano anual de campanhas da empresa
 * EXEMPLO multissetor, NOB-108). PCMSO definitivo (conteúdo v7): `pcmso-definitivo-com-riscos.pdf`
 * (GES com riscos validados, um GES com a inexistência declarada (A) e um com avaliação incompleta
 * (E); estrutura, efetivo reconciliável, revisões e anexos por GES), `pcmso-definitivo-sem-riscos.pdf`
 * (empresa sem risco validado: inexistência declarada (A), inventário não validado (B) e riscos
 * aguardando validação (C)) e `pcmso-definitivo-sem-fonte.pdf` (a mesma empresa sem fonte de
 * riscos, D), com CNPJ zerado, CRM "00000/XX" e nomes marcados FICTÍCIO/EXEMPLO. As duas últimas
 * não passam na conferência do app (sem risco validado bloqueia): servem só ao leiaute. Todas as prévias v7 saem com o cabeçalho de
 * identificação e paginação, o rodapé de prévia e os marcadores do PDF, como no app.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";

import type { ExamType } from "../../src/shared/domains/pgr/health-exams";
import { clinicalExamPeriodicityText } from "../../src/shared/domains/medicine/exam-plan";
import type {
  NominalScheduleEmployee,
  NominalScheduleExam,
  NominalScheduleProcedure,
} from "../../src/shared/domains/medicine/nominal-schedule";
import {
  composePcmso,
  pcmsoContentHash,
  type PcmsoCompositionInput,
} from "../../src/shared/domains/medicine/pcmso-composition";
import {
  campaignMonthLabel,
  formatCampaignPeriod,
  HEALTH_CAMPAIGN_NO_CLINICAL_DATA_NOTICE,
  HEALTH_CAMPAIGN_STATUS_LABELS,
  healthCampaignOriginLabel,
  type HealthCampaignForCycle,
} from "../../src/shared/domains/medicine/health-campaigns";
import {
  getHealthCampaignCatalogEntry,
  HEALTH_CAMPAIGN_CATALOG_VERSION,
  healthCampaignSourceLabel,
} from "../../src/shared/domains/medicine/health-campaign-catalog";
import {
  buildPcmsoPdfFooterHtml,
  buildPcmsoPdfHeaderHtml,
  buildPcmsoPdfHtml,
  isDefinitivePcmso,
  PCMSO_PDF_PAGE,
  pcmsoPdfPage,
  pcmsoTocAnchorIds,
  type ArchivedPcmsoContent,
} from "../../src/shared/domains/medicine/pcmso-pdf-template";
import { pdfNamedDestinationPages } from "../../src/shared/integrations/pdf/named-destinations";
import {
  headcountReconciliationProblems,
  type PcmsoStructureSources,
} from "../../src/shared/domains/medicine/pcmso-definitive";
import {
  getPcmsoTextBlock,
  PCMSO_TEXT_TEMPLATE_VERSION,
  pcmsoTextSha256,
} from "../../src/shared/domains/medicine/pcmso-text-template";

/** PNG mínimo (faixas coloridas) gerado em memória, para a amostra com logo. */
function fictitiousLogoDataUrl(): string {
  const width = 240;
  const height = 80;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      const inMark = x < 80 && Math.hypot(x - 40, y - 40) < 30;
      const [r, g, b] = inMark ? [91, 99, 245] : x < 80 ? [255, 255, 255] : [30, 41, 59];
      row.set([r, g, b], 1 + x * 3);
    }
    rows.push(row);
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

const coordinator = {
  name: "Dra. EXEMPLO Coordenadora Fictícia",
  crm: "70001",
  registrationUf: "MA",
  rqe: "961",
  rqeExceptionReason: null,
  startsOn: "2026-01-01",
};
const examiners = [
  { name: "Dra. EXEMPLO Coordenadora Fictícia", registration: "CRM 70001/MA" },
  { name: "Dr. EXEMPLO Examinador Fictício", registration: "CRM 70002/MA" },
];
// Campanhas de saúde têm cadastro desde a NOB-108: nenhuma seção pendente nas amostras.
const pending: PcmsoCompositionInput["pendingSections"] = [];

/**
 * Plano anual fictício de campanhas da empresa EXEMPLO multissetor (NOB-108): algumas do catálogo
 * de sugestões (Ministério da Saúde e leis federais), uma ocupacional própria, uma realizada e uma
 * cancelada (que não entra no PCMSO). Ciclo da prévia: 01/11/2026 a 31/10/2027.
 */
const campaignPlan: (HealthCampaignForCycle & {
  performedOn?: string;
  executionRecord?: string;
  participantsCount?: number;
})[] = [
  {
    catalogCode: "MS-NOVEMBRO-AZUL",
    theme: "Novembro Azul — saúde do homem (EXEMPLO)",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    targetAudience: "Trabalhadores homens de todos os setores",
    responsibleName: "Enfermeira do trabalho EXEMPLO",
    status: "done",
    performedOn: "2026-11-18",
    executionRecord:
      "Palestra de 30 minutos nos três turnos e distribuição de material informativo (EXEMPLO).",
    participantsCount: 96,
  },
  {
    catalogCode: "MS-DIA-MUNDIAL-AUDICAO",
    theme: "Dia Mundial da Audição — conservação auditiva (EXEMPLO)",
    periodStart: "2027-03-03",
    periodEnd: "2027-03-10",
    targetAudience: "Expostos a ruído: Caldeiraria, Corte e Solda",
    responsibleName: "Técnico de segurança EXEMPLO",
    status: "planned",
  },
  {
    catalogCode: "MS-INFLUENZA-2026",
    theme: "Vacinação contra influenza (EXEMPLO)",
    periodStart: "2027-04-05",
    periodEnd: "2027-05-29",
    targetAudience: "Todos os trabalhadores; prioridade aos grupos indicados pelo SUS",
    responsibleName: "Enfermeira do trabalho EXEMPLO",
    status: "planned",
  },
  {
    catalogCode: "MS-28-ABRIL-VITIMAS-TRABALHO",
    theme: "28 de Abril — memória das vítimas de acidentes do trabalho (EXEMPLO)",
    periodStart: "2027-04-26",
    periodEnd: "2027-04-30",
    targetAudience: "Todos os trabalhadores e lideranças",
    responsibleName: "SESMT EXEMPLO",
    status: "planned",
  },
  {
    catalogCode: null,
    theme: "Ginástica laboral e pausas ativas (EXEMPLO)",
    periodStart: "2027-06-01",
    periodEnd: "2027-06-30",
    targetAudience: "Montagem e Expedição",
    responsibleName: "Fisioterapeuta EXEMPLO (contratada)",
    status: "in_progress",
  },
  {
    catalogCode: "MS-SETEMBRO-AMARELO",
    theme: "Setembro Amarelo — prevenção do suicídio e saúde mental (EXEMPLO)",
    periodStart: "2027-09-01",
    periodEnd: "2027-09-30",
    targetAudience: "Todos os trabalhadores",
    responsibleName: "Psicóloga EXEMPLO (contratada)",
    status: "planned",
  },
  {
    catalogCode: "MS-OUTUBRO-ROSA",
    theme: "Outubro Rosa — câncer de mama e colo do útero (EXEMPLO)",
    periodStart: "2027-10-01",
    periodEnd: "2027-10-31",
    targetAudience: "Trabalhadoras de todos os setores",
    responsibleName: "Enfermeira do trabalho EXEMPLO",
    status: "planned",
  },
  {
    catalogCode: "MS-JULHO-AMARELO",
    theme: "Julho Amarelo — hepatites virais (EXEMPLO)",
    periodStart: "2027-07-01",
    periodEnd: "2027-07-31",
    targetAudience: "Todos os trabalhadores",
    responsibleName: "Enfermeira do trabalho EXEMPLO",
    status: "cancelled",
  },
];

type Item = PcmsoCompositionInput["plan"]["items"][number];
type ScheduleFields = {
  examTypes: ExamType[];
  periodicityMonths: number | null;
  clinicName: string | null;
  gesId: string | null;
};
const kept = (
  exposureGroup: string,
  jobRole: string,
  procedureCode: string,
  periodicity: string,
  otherDescription: string | null = null,
  schedule: Partial<ScheduleFields> = {},
): Item => ({
  exposureGroup,
  jobRole,
  procedureCode,
  otherDescription,
  decision: "kept",
  periodicity,
  origin: "suggested",
  ...schedule,
});

const ALL_TYPES: ExamType[] = [
  "admissional",
  "periodic",
  "change_of_function",
  "return_to_work",
  "dismissal",
];
const CLINIC_CENTER = "Clínica EXEMPLO Saúde Ocupacional — Centro";
const CLINIC_LAB = "Laboratório EXEMPLO Análises Clínicas";

/** Exame clínico (0295) em todos os tipos, periódico pela sugestão da NR-7 7.5.8, II. */
const clinicalExam = (
  exposureGroup: string,
  jobRole: string,
  months: number,
  schedule: Partial<ScheduleFields> = {},
): Item =>
  kept(exposureGroup, jobRole, "0295", clinicalExamPeriodicityText(months), null, {
    examTypes: ALL_TYPES,
    periodicityMonths: months,
    ...schedule,
  });

/** Tipos e meses do exame complementar a partir do texto de periodicidade da amostra. */
function typesFromText(
  periodicity: string,
): Pick<ScheduleFields, "examTypes" | "periodicityMonths"> {
  const months = /semestral/i.test(periodicity)
    ? 6
    : /24 meses/i.test(periodicity)
      ? 24
      : /anual/i.test(periodicity)
        ? 12
        : null;
  const examTypes: ExamType[] = ["admissional"];
  if (months) examTypes.push("periodic");
  if (/demissional/i.test(periodicity)) examTypes.push("dismissal");
  return { examTypes, periodicityMonths: months };
}

const simple: PcmsoCompositionInput = {
  cycleStart: "2026-12-01",
  company: {
    razaoSocial: "EXEMPLO Escritório Contábil Fictício Ltda",
    cnpj: "11222333000181",
    cnae: "6920-6/01",
    mainActivity: "Atividades de contabilidade (EXEMPLO)",
    riskGrade: 1,
    activeEmployees: 7,
  },
  coordinator,
  riskSources: [
    {
      id: "s-exemplo-1",
      kind: "internal",
      origin: "PGR interno",
      title: "PGR EXEMPLO 2026",
      version: "Revisão 1",
      reference: "pgr-exemplo",
      documentDate: "2026-10-15",
      preparedBy: "Técnica de segurança EXEMPLO",
      validatedRisks: 2,
      lastValidatedOn: "2026-11-10",
    },
  ],
  risks: [
    {
      exposureGroup: "Administrativo",
      jobRole: "Auxiliar administrativo",
      description: "Postura sentada prolongada",
      agentType: "ergonomic",
      possibleInjuries: "Lombalgia; distúrbios osteomusculares",
    },
    {
      exposureGroup: "Administrativo",
      jobRole: "Recepcionista",
      description: "Uso contínuo de computador",
      agentType: "ergonomic",
      possibleInjuries: "Fadiga visual; distúrbios osteomusculares",
    },
  ],
  plan: {
    id: "p-exemplo-1",
    version: 1,
    approvedAt: "2026-11-20T13:00:00.000Z",
    approvedByName: coordinator.name,
    items: [
      clinicalExam("Administrativo", "Recepcionista", 12, {
        clinicName: CLINIC_CENTER,
        gesId: "ges-simples",
      }),
      kept(
        "Administrativo",
        "Recepcionista",
        "0296",
        "Admissional e a cada 24 meses",
        null,
        {
          examTypes: ["admissional", "periodic"],
          periodicityMonths: 24,
          clinicName: null,
          gesId: "ges-simples",
        },
      ),
    ],
  },
  scheduleSources: {
    companyId: "c-exemplo-1",
    today: "2026-12-01",
    employees: [
      {
        id: "e-s1",
        name: "Joana Ribeiro (EXEMPLO)",
        status: "active",
        gesId: "ges-simples",
        gesName: "Administrativo",
        jobRoleTitle: "Recepcionista",
        admissionDate: "2024-02-05",
      },
      {
        id: "e-s2",
        name: "Carlos Mendes (EXEMPLO)",
        status: "active",
        gesId: "ges-simples",
        gesName: "Administrativo",
        jobRoleTitle: "Recepcionista",
        admissionDate: "2026-12-15",
      },
    ],
    examsByEmployee: {
      "e-s1": typedCompanyExams("2024-02-05", "2026-02-10", "c-exemplo-1"),
    },
  },
  examiners,
  interpretationCriteria: [
    {
      id: "k-exemplo-1",
      procedureCode: "0296",
      otherDescription: null,
      version: 1,
      criteria:
        "Critério fictício de EXEMPLO definido pela coordenadora para a acuidade visual.",
      conduct: "Conduta fictícia de EXEMPLO: encaminhar para avaliação oftalmológica.",
      authorName: coordinator.name,
      authoredAt: "2026-11-21T13:00:00.000Z",
    },
  ],
  analyticalReport: null,
  pendingSections: pending,
};

const sectors: [
  string,
  string[],
  [string, string, string | null][],
  [string, string][],
][] = [
  [
    "Produção — Usinagem",
    ["Operador de torno CNC", "Fresador", "Auxiliar de produção"],
    [
      [
        "Ruído contínuo acima do nível de ação",
        "physical",
        "Perda auditiva induzida por ruído",
      ],
      ["Névoas de óleo de corte", "chemical", "Dermatoses; irritação de vias aéreas"],
      ["Projeção de partículas", "accident", "Lesões oculares"],
      ["Levantamento manual de cargas", "ergonomic", "Lombalgia"],
    ],
    [
      ["0281", "Admissional, anual e demissional"],
      ["0296", "Admissional e anual"],
      ["0693", "Admissional e anual"],
    ],
  ],
  [
    "Produção — Solda",
    ["Soldador", "Montador de estruturas metálicas"],
    [
      ["Fumos metálicos (manganês)", "chemical", "Manganismo; doença respiratória"],
      ["Radiação não ionizante (arco de solda)", "physical", "Lesões oculares e de pele"],
      ["Calor (IBUTG)", "physical", "Desidratação; exaustão pelo calor"],
      ["Ruído contínuo", "physical", "Perda auditiva induzida por ruído"],
    ],
    [
      ["0281", "Admissional, anual e demissional"],
      ["1057", "Admissional e a cada 24 meses"],
      ["0385", "Admissional e semestral"],
    ],
  ],
  [
    "Pintura",
    ["Pintor industrial", "Preparador de tintas"],
    [
      [
        "Vapores de solventes orgânicos (tolueno, xileno)",
        "chemical",
        "Efeitos neurológicos; dermatoses",
      ],
      ["Névoa de tinta", "chemical", "Irritação de vias aéreas"],
      ["Trabalho em espaço confinado", "accident", null],
    ],
    [
      ["0693", "Admissional e semestral"],
      ["1057", "Admissional e anual"],
      ["9999", "Admissional e semestral"],
    ],
  ],
  [
    "Manutenção",
    ["Eletricista de manutenção", "Mecânico de manutenção", "Técnico de refrigeração"],
    [
      ["Eletricidade (baixa tensão)", "accident", "Choque elétrico; queimaduras"],
      ["Trabalho em altura acima de 2 metros", "accident", "Quedas"],
      ["Ruído intermitente", "physical", "Perda auditiva induzida por ruído"],
      [
        "Postura forçada em manutenção de equipamentos",
        "ergonomic",
        "Distúrbios osteomusculares",
      ],
    ],
    [
      // Sem ECG, EEG nem glicemia por padrão (Resolução SCMA 01/2004 revogada; posição da
      // ANAMT): complementar só com indicação pelos riscos do PGR. Trabalho em altura é atividade
      // crítica declarada pela coordenadora no plano (NOB-110): o ASO consigna a aptidão.
      ["0281", "Admissional e anual"],
    ],
  ],
  [
    "Logística e expedição",
    ["Operador de empilhadeira", "Conferente", "Motorista de caminhão"],
    [
      [
        "Ruído de motores e de equipamentos de movimentação",
        "physical",
        "Perda auditiva induzida por ruído",
      ],
      ["Vibração de corpo inteiro", "physical", "Lombalgia"],
      ["Trabalho noturno e em turnos alternados", "psychosocial", "Distúrbios do sono"],
      ["Atropelamento por veículos internos", "accident", null],
    ],
    // Sem ECG por padrão para motorista: não há indicação universal; exames pelos riscos do PGR.
    [
      ["0281", "Admissional, anual e demissional"],
      ["0296", "Admissional e anual"],
    ],
  ],
  [
    "Administrativo",
    ["Analista administrativo", "Assistente de recursos humanos", "Recepcionista"],
    [
      ["Uso contínuo de computador", "ergonomic", "Fadiga visual"],
      [
        "Metas excessivas e pressão por produtividade",
        "psychosocial",
        "Estresse ocupacional",
      ],
    ],
    [["0296", "Admissional e a cada 24 meses"]],
  ],
];

const MULTI_COMPANY = "c-exemplo-2";
const gesIdOf = (sectorIndex: number) => `ges-exemplo-${sectorIndex + 1}`;

/** ~25 trabalhadores fictícios (nomes marcados EXEMPLO), espalhados pelos setores e funções. */
const WORKERS: [string, number, number, string, string | null, string | null][] = [
  // nome, setor, função, admissão, último exame na empresa, exame em OUTRA empresa
  ["Adriana Lopes (EXEMPLO)", 0, 0, "2019-03-11", "2026-02-14", null],
  ["Bruno Carvalho (EXEMPLO)", 0, 0, "2021-07-05", "2025-11-20", null],
  ["Caio Nascimento (EXEMPLO)", 0, 1, "2018-09-17", "2026-05-08", null],
  ["Daniela Freitas (EXEMPLO)", 0, 2, "2026-12-07", null, "2026-10-01"],
  ["Eduardo Pires (EXEMPLO)", 1, 0, "2016-01-25", "2026-03-30", null],
  ["Fernanda Rocha (EXEMPLO)", 1, 0, "2022-04-04", "2026-08-19", null],
  ["Gustavo Teixeira (EXEMPLO)", 1, 1, "2020-10-12", "2025-10-02", null],
  ["Helena Barbosa (EXEMPLO)", 2, 0, "2017-06-19", "2026-06-23", null],
  ["Igor Monteiro (EXEMPLO)", 2, 0, "2023-02-13", "2026-01-12", null],
  ["Juliana Castro (EXEMPLO)", 2, 1, "2025-09-01", "2025-08-28", null],
  ["Kleber Antunes (EXEMPLO)", 3, 0, "2015-11-03", "2026-04-17", null],
  ["Larissa Gomes (EXEMPLO)", 3, 1, "2019-05-27", "2026-09-09", null],
  ["Marcos Vieira (EXEMPLO)", 3, 1, "2024-03-18", "2026-03-04", null],
  ["Natália Duarte (EXEMPLO)", 3, 2, "2021-12-06", "2025-12-15", null],
  ["Otávio Ramos (EXEMPLO)", 4, 0, "2020-08-24", "2026-07-21", null],
  ["Patrícia Moreira (EXEMPLO)", 4, 0, "2023-11-13", "2026-11-03", null],
  ["Rafael Cunha (EXEMPLO)", 4, 1, "2018-02-26", "2026-02-02", null],
  ["Sabrina Correia (EXEMPLO)", 4, 2, "2022-06-20", "2026-06-10", null],
  ["Tiago Martins (EXEMPLO)", 4, 2, "2026-11-23", null, null],
  ["Úrsula Fernandes (EXEMPLO)", 5, 0, "2017-04-10", "2025-04-22", null],
  ["Vinícius Araújo (EXEMPLO)", 5, 1, "2021-01-18", "2026-01-26", null],
  ["Wesley Batista (EXEMPLO)", 5, 2, "2024-08-05", "2026-08-12", null],
  ["Yasmin Cardoso (EXEMPLO)", 5, 0, "2023-03-27", "2025-03-31", null],
  ["Zeca Moura (EXEMPLO)", 1, 1, "2025-05-12", "2025-05-06", "2024-12-01"],
];

const multiEmployees: NominalScheduleEmployee[] = [
  ...WORKERS.map(([name, sector, role, admissionDate], i) => ({
    id: `e-m${i + 1}`,
    name,
    status: "active",
    gesId: gesIdOf(sector),
    gesName: sectors[sector][0],
    jobRoleTitle: sectors[sector][1][role],
    admissionDate,
  })),
  // Sem GES no cadastro: vira linha de aviso, sem exame inventado.
  {
    id: "e-m-sem-ges",
    name: "Alex Prado (EXEMPLO)",
    status: "active",
    gesId: null,
    gesName: null,
    jobRoleTitle: null,
    admissionDate: "2026-10-05",
  },
  // Desligado: fora do cronograma (só ativos).
  {
    id: "e-m-desligado",
    name: "Desligado Fictício (EXEMPLO)",
    status: "dismissed",
    gesId: gesIdOf(0),
    gesName: sectors[0][0],
    jobRoleTitle: sectors[0][1][0],
    admissionDate: "2015-01-05",
  },
];

/**
 * D2 (NOB-110): exames da amostra com o tipo (`examType`). Sem tipo, o cronograma nominal não
 * infere o admissional (F6a) e TODO trabalhador antigo aparecia com admissional atrasado. A
 * amostra registra o admissional na admissão e o último exame como periódico; exame realizado até
 * a admissão é o próprio admissional. Fictício (EXEMPLO); a regra clínica para quem não tem
 * admissional registrado é pergunta ao Dr. Alcides, não muda aqui.
 */
function typedCompanyExams(
  admissionDate: string,
  last: string,
  companyId: string,
): NominalScheduleExam[] {
  if (last <= admissionDate)
    return [{ performedAt: last, companyId, examType: "admissional" }];
  return [
    { performedAt: admissionDate, companyId, examType: "admissional" },
    { performedAt: last, companyId, examType: "periodic" },
  ];
}

const multiExams: Record<string, NominalScheduleExam[]> = Object.fromEntries(
  WORKERS.map(([, , , admissionDate, last, other], i) => [
    `e-m${i + 1}`,
    [
      ...(last ? typedCompanyExams(admissionDate, last, MULTI_COMPANY) : []),
      // Exame em outra empresa não conta para o periódico (MED-07).
      ...(other ? [{ performedAt: other, companyId: "c-outra-exemplo" }] : []),
    ],
  ]),
);

/**
 * Complementares realizados: em geral no mesmo dia do último exame clínico; a audiometria de
 * Adriana é de 2024 (o exame clínico de 2026 não a renova, então ela aparece atrasada).
 */
const multiProcedures: Record<string, NominalScheduleProcedure[]> = Object.fromEntries(
  WORKERS.map(([name, sector, , , last], i) => [
    `e-m${i + 1}`,
    last
      ? sectors[sector][3].map(([code]) => ({
          procedureCode: code,
          otherDescription: code === "9999" ? "Ácido hipúrico urinário (EXEMPLO)" : null,
          performedAt:
            code === "0281" && name.startsWith("Adriana") ? "2024-02-10" : last,
          companyId: MULTI_COMPANY,
        }))
      : [],
  ]),
);

const multi: PcmsoCompositionInput = {
  cycleStart: "2026-11-01",
  company: {
    razaoSocial: "EXEMPLO Indústria Metalúrgica e Comércio de Estruturas Fictícia S.A.",
    cnpj: "33444555000166",
    cnae: "2511-0/00",
    mainActivity: "Fabricação de estruturas metálicas (EXEMPLO)",
    riskGrade: 3,
    // Mesma contagem do app (ativos e afastados do cadastro): reconciliável com o efetivo.
    activeEmployees: multiEmployees.filter((e) => e.status !== "dismissed").length,
  },
  companyLogo: { path: "org-exemplo/logos/00000000-0000-4000-8000-000000000001.png" },
  coordinator,
  riskSources: [
    {
      id: "s-exemplo-2",
      kind: "internal",
      origin: "PGR interno",
      title: "PGR EXEMPLO Metalúrgica 2026",
      version: "Revisão 3",
      reference: "pgr-exemplo-2",
      documentDate: "2026-09-30",
      preparedBy: "Eng. de segurança EXEMPLO",
      validatedRisks: 19,
      lastValidatedOn: "2026-10-20",
    },
    {
      id: "s-exemplo-3",
      kind: "external",
      origin: "PGR externo validado",
      title: "PGR EXEMPLO da prestadora de manutenção",
      version: "2026.2",
      reference: "Documento externo nº EXEMPLO-778/2026",
      documentDate: "2026-08-12",
      preparedBy: "Consultoria EXEMPLO",
      validatedRisks: 4,
      lastValidatedOn: "2026-10-22",
    },
  ],
  risks: sectors.flatMap(([ges, roles, risks]) =>
    roles.flatMap((role) =>
      risks.map(([description, agentType, possibleInjuries]) => ({
        exposureGroup: ges,
        jobRole: role,
        description,
        agentType,
        possibleInjuries,
      })),
    ),
  ),
  plan: {
    id: "p-exemplo-2",
    version: 3,
    approvedAt: "2026-10-28T15:00:00.000Z",
    approvedByName: coordinator.name,
    items: sectors.flatMap(([ges, roles, , exams], sectorIndex) => {
      const gesId = gesIdOf(sectorIndex);
      // Administrativo sem clínica definida: o cronograma mostra "a definir", sem inventar local.
      const clinicFor = (code: string) =>
        ges === "Administrativo"
          ? null
          : code === "0295" || code === "0281"
            ? CLINIC_CENTER
            : CLINIC_LAB;
      return roles.flatMap((role) => [
        clinicalExam(ges, role, 12, { clinicName: clinicFor("0295"), gesId }),
        ...exams.map(([code, periodicity]) =>
          kept(
            ges,
            role,
            code,
            periodicity,
            code === "9999" ? "Ácido hipúrico urinário (EXEMPLO)" : null,
            { ...typesFromText(periodicity), clinicName: clinicFor(code), gesId },
          ),
        ),
      ]);
    }),
    // Atividade crítica declarada pela coordenadora no plano aprovado (NR-7 7.5.3; NOB-110).
    criticalActivities: [
      { exposureGroup: "Manutenção", jobRole: "", activityCode: "height_work" },
    ],
  },
  scheduleSources: {
    companyId: MULTI_COMPANY,
    today: "2026-12-01",
    employees: multiEmployees,
    examsByEmployee: multiExams,
    proceduresByEmployee: multiProcedures,
  },
  examiners: [
    ...examiners,
    { name: "Dra. EXEMPLO Médica do Trabalho Auxiliar", registration: "CRM 70003/PI" },
  ],
  textBlocks: [
    {
      key: "program_scope",
      version: 2,
      body: "Este PCMSO abrange os empregados da unidade fabril EXEMPLO e os trabalhadores próprios alocados na expedição. Prestadores de serviço seguem o PCMSO das respectivas empresas, com troca de informações sobre os riscos compartilhados (texto fictício de EXEMPLO).",
      revertedToDefault: false,
      adoptedDefaultSha256: null,
      templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
      authorName: coordinator.name,
      authoredAt: "2026-10-29T12:00:00.000Z",
    },
    {
      key: "health_actions",
      version: 1,
      body: "Campanha fictícia de EXEMPLO de conservação auditiva no 1º trimestre do ciclo.\n\nCampanha fictícia de EXEMPLO de vacinação contra influenza em abril, aberta a todos os empregados.",
      revertedToDefault: false,
      adoptedDefaultSha256: null,
      templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
      authorName: coordinator.name,
      authoredAt: "2026-10-29T12:10:00.000Z",
    },
    {
      key: "first_aid",
      version: 1,
      body: getPcmsoTextBlock("first_aid")!.defaultBody,
      revertedToDefault: true,
      adoptedDefaultSha256: pcmsoTextSha256(getPcmsoTextBlock("first_aid")!.defaultBody),
      templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
      authorName: coordinator.name,
      authoredAt: "2026-10-29T12:20:00.000Z",
    },
  ],
  interpretationCriteria: [
    {
      id: "k-exemplo-2",
      procedureCode: "0281",
      otherDescription: null,
      version: 2,
      criteria:
        "Critério fictício de EXEMPLO definido pela coordenadora para a audiometria, com comparação ao exame de referência.",
      conduct:
        "Conduta fictícia de EXEMPLO: repetir o exame após repouso auditivo e reavaliar a proteção auditiva.",
      authorName: coordinator.name,
      authoredAt: "2026-10-29T13:00:00.000Z",
    },
    {
      id: "k-exemplo-3",
      procedureCode: "0693",
      otherDescription: null,
      version: 1,
      criteria:
        "Critério fictício de EXEMPLO definido pela coordenadora para o hemograma.",
      conduct:
        "Conduta fictícia de EXEMPLO: repetir e encaminhar se persistir alteração.",
      authorName: coordinator.name,
      authoredAt: "2026-10-29T13:05:00.000Z",
    },
  ],
  healthCampaigns: campaignPlan,
  analyticalReport: {
    id: "00000000-0000-4000-8000-0000000000a1",
    version: 2,
    periodStart: "2025-11-01",
    periodEnd: "2026-10-31",
    contentSha256: "5e1f2d3c4b5a69788796a5b4c3d2e1f00112233445566778899aabbccddeeff0",
    finalizedOn: "2026-10-30",
  },
  pendingSections: pending,
};

// ── PCMSO definitivo (v7): dados obviamente fictícios ──────────────────────────────────────
const FICTITIOUS_CNPJ = "00000000000000";
const fictitiousCoordinator = {
  ...coordinator,
  name: "Dra. FICTÍCIA Coordenadora (EXEMPLO)",
  crm: "00000",
  registrationUf: "XX",
  rqe: "00000",
};
const fictitiousExaminers = [
  { name: "Dra. FICTÍCIA Coordenadora (EXEMPLO)", registration: "CRM 00000/XX" },
  { name: "Dr. FICTÍCIO Examinador (EXEMPLO)", registration: "CRM 00001/XX" },
];
const fictitiousAddress = {
  street: "Rua Fictícia de Exemplo",
  number: "0",
  complement: null,
  district: "Bairro Exemplo",
  city: "Cidade Fictícia",
  state: "XX",
  zipCode: "00000000",
};

/** Estrutura da metalúrgica EXEMPLO: os setores com risco + um GES sem risco validado. */
const ALMOXARIFADO = "Almoxarifado";
const FACTORY_UNIT = "Unidade fabril FICTÍCIA (EXEMPLO)";
const DEPOT_UNIT = "Depósito FICTÍCIO (EXEMPLO)";
/** Ativos do cronograma da metalúrgica definitiva: os da multissetor mais o almoxarife. */
const definitiveActive: NominalScheduleEmployee[] = [
  ...multiEmployees,
  {
    id: "e-m-almox",
    name: "Almoxarife FICTÍCIO (EXEMPLO)",
    status: "active",
    gesId: "ges-almox",
    gesName: ALMOXARIFADO,
    jobRoleTitle: "Almoxarife",
    admissionDate: "2023-05-02",
  },
].filter((e) => e.status === "active");
/**
 * Cadastro da metalúrgica (só a classificação, como o app lê): os ativos do cronograma e dois
 * afastados fictícios, que não entram no cronograma nominal (só ativos). O total da caracterização
 * é a contagem desta mesma lista, como no app: os números fecham entre as seções.
 */
const definitiveWorkforce = [
  ...definitiveActive.map((e) => ({
    status: "active" as const,
    gesName: e.gesName,
    jobRoleTitle: e.jobRoleTitle,
    workUnitName: e.gesId === "ges-almox" ? DEPOT_UNIT : e.gesId ? FACTORY_UNIT : null,
  })),
  {
    status: "on_leave" as const,
    gesName: sectors[1][0],
    jobRoleTitle: sectors[1][1][0],
    workUnitName: FACTORY_UNIT,
  },
  {
    status: "on_leave" as const,
    gesName: sectors[4][0],
    jobRoleTitle: sectors[4][1][2],
    workUnitName: FACTORY_UNIT,
  },
];
const definitiveStructure: PcmsoStructureSources = {
  workUnits: [
    {
      name: FACTORY_UNIT,
      type: "branch",
      status: "active",
      city: "Cidade Fictícia",
      state: "XX",
    },
    {
      name: DEPOT_UNIT,
      type: "workfront",
      status: "active",
      city: "Cidade Fictícia",
      state: "XX",
    },
  ],
  ges: [
    ...sectors.map(([name], i) => ({
      id: gesIdOf(i),
      name,
      workUnitName: FACTORY_UNIT,
    })),
    { id: "ges-almox", name: ALMOXARIFADO, workUnitName: DEPOT_UNIT },
  ],
  gesJobRoles: [
    ...sectors.flatMap(([, roles], i) =>
      roles.map((role, r) => ({
        gesId: gesIdOf(i),
        jobRoleTitle: role,
        // Previsto fictício; uma função sem jornada para mostrar o "sem dado".
        workerCount:
          (WORKERS.filter(([, s, f]) => s === i && f === r).length || 1) +
          (r === 0 ? 1 : 0),
        workSchedule:
          i === 2 && r === 1
            ? null
            : i === 4
              ? "Turnos alternados 06h–14h / 14h–22h (EXEMPLO)"
              : "Segunda a sexta, 07h–16h48, 1h de intervalo (EXEMPLO)",
      })),
    ),
    {
      gesId: "ges-almox",
      jobRoleTitle: "Almoxarife",
      workerCount: 1,
      workSchedule: "Segunda a sexta, 08h–17h (EXEMPLO)",
    },
  ],
  employees: definitiveWorkforce,
};

const definitiveWithRisks: PcmsoCompositionInput = {
  ...multi,
  company: {
    ...multi.company,
    razaoSocial: "EXEMPLO Indústria Metalúrgica FICTÍCIA S.A.",
    cnpj: FICTITIOUS_CNPJ,
    cnae: "2511-0/00",
    activeEmployees: definitiveWorkforce.length,
  },
  companyLogo: null,
  coordinator: fictitiousCoordinator,
  examiners: fictitiousExaminers,
  identification: {
    nomeFantasia: "Metalúrgica FICTÍCIA (EXEMPLO)",
    phone: "(00) 0000-0000",
    address: fictitiousAddress,
  },
  structure: definitiveStructure,
  /**
   * Situação dos riscos por GES (v7): Almoxarifado com a inexistência DECLARADA (A); Pintura com
   * riscos validados e um risco novo aguardando validação (E). Os demais GES têm riscos validados.
   */
  riskInventory: {
    sourceCount: 2,
    pendingRisks: [
      { exposureGroup: "Pintura", jobRole: "Pintor industrial", gesId: gesIdOf(2) },
    ],
    absenceDeclarations: [
      {
        gesId: "ges-almox",
        exposureGroup: ALMOXARIFADO,
        jobRole: "",
        jobRoleId: null,
        sourceTitle: "PGR EXEMPLO Metalúrgica 2026",
        sourceVersion: "Revisão 3",
        declaredByName: "Eng. de segurança EXEMPLO",
        declaredOn: "2026-10-20",
      },
    ],
  },
  plan: {
    ...multi.plan,
    approvedByName: fictitiousCoordinator.name,
    // GES sem risco: só o exame clínico, com a periodicidade decidida pela coordenadora.
    items: [
      ...multi.plan.items,
      clinicalExam(ALMOXARIFADO, "Almoxarife", 24, {
        clinicName: CLINIC_CENTER,
        gesId: "ges-almox",
      }),
    ],
  },
  scheduleSources: { ...multi.scheduleSources!, employees: definitiveActive },
  interpretationCriteria: multi.interpretationCriteria.map((c) => ({
    ...c,
    authorName: fictitiousCoordinator.name,
  })),
  textBlocks: (multi.textBlocks ?? []).map((b) => ({
    ...b,
    authorName: fictitiousCoordinator.name,
  })),
  signedRevisions: [
    {
      previewVersion: 1,
      signedOn: "2026-01-20",
      signerName: fictitiousCoordinator.name,
      signerRegistration: "00000",
      signerUf: "XX",
      replacesId: null,
      changeKind: null,
      replaceReason: null,
    },
    {
      previewVersion: 3,
      signedOn: "2026-07-14",
      signerName: fictitiousCoordinator.name,
      signerRegistration: "00000",
      signerUf: "XX",
      replacesId: "assinado-1",
      changeKind: "clinical_revision",
      replaceReason: "Novo risco químico validado no PGR da Pintura (EXEMPLO).",
    },
  ],
};

const definitiveWithoutRisks: PcmsoCompositionInput = {
  cycleStart: "2026-12-01",
  company: {
    razaoSocial: "EXEMPLO Escritório FICTÍCIO de Serviços Ltda",
    cnpj: FICTITIOUS_CNPJ,
    cnae: "8211-3/00",
    mainActivity: "Serviços combinados de escritório (EXEMPLO)",
    riskGrade: 1,
    activeEmployees: 5,
  },
  coordinator: fictitiousCoordinator,
  riskSources: [
    {
      id: "s-exemplo-sem-risco",
      kind: "internal",
      origin: "PGR interno",
      title: "PGR EXEMPLO do escritório FICTÍCIO",
      version: "Revisão 1",
      reference: "pgr-exemplo-sem-risco",
      documentDate: "2026-11-05",
      preparedBy: "Técnica de segurança FICTÍCIA (EXEMPLO)",
      validatedRisks: 0,
      lastValidatedOn: null,
    },
  ],
  risks: [],
  plan: {
    id: "p-exemplo-sem-risco",
    version: 1,
    approvedAt: "2026-11-25T13:00:00.000Z",
    approvedByName: fictitiousCoordinator.name,
    items: [
      clinicalExam("Administrativo", "", 24, {
        clinicName: CLINIC_CENTER,
        gesId: "ges-adm",
      }),
      clinicalExam("Recepção", "", 24, { clinicName: null, gesId: "ges-rec" }),
    ],
  },
  scheduleSources: {
    companyId: "c-exemplo-sem-risco",
    today: "2026-12-01",
    employees: [
      [
        "e-r1",
        "Trabalhadora FICTÍCIA 1 (EXEMPLO)",
        "ges-adm",
        "Administrativo",
        "Assistente administrativo",
        "2022-03-01",
      ],
      [
        "e-r2",
        "Trabalhador FICTÍCIO 2 (EXEMPLO)",
        "ges-adm",
        "Administrativo",
        "Assistente administrativo",
        "2025-08-11",
      ],
      [
        "e-r3",
        "Trabalhadora FICTÍCIA 3 (EXEMPLO)",
        "ges-rec",
        "Recepção",
        "Recepcionista",
        "2024-01-15",
      ],
      [
        "e-r4",
        "Trabalhador FICTÍCIO 4 (EXEMPLO)",
        "ges-rec",
        "Recepção",
        "Recepcionista",
        "2026-12-10",
      ],
      [
        "e-r5",
        "Trabalhadora FICTÍCIA 5 (EXEMPLO)",
        "ges-arq",
        "Arquivo",
        "Arquivista",
        "2024-06-03",
      ],
    ].map(([id, name, gesId, gesName, jobRoleTitle, admissionDate]) => ({
      id,
      name,
      status: "active",
      gesId,
      gesName,
      jobRoleTitle,
      admissionDate,
    })),
    examsByEmployee: {
      "e-r1": typedCompanyExams("2022-03-01", "2025-03-02", "c-exemplo-sem-risco"),
      "e-r2": typedCompanyExams("2025-08-11", "2025-08-05", "c-exemplo-sem-risco"),
      "e-r3": typedCompanyExams("2024-01-15", "2026-01-10", "c-exemplo-sem-risco"),
    },
  },
  examiners: fictitiousExaminers,
  identification: {
    nomeFantasia: null,
    phone: null,
    address: fictitiousAddress,
  },
  structure: {
    workUnits: [
      {
        name: "Escritório FICTÍCIO (EXEMPLO)",
        type: "branch",
        status: "active",
        city: "Cidade Fictícia",
        state: "XX",
      },
    ],
    ges: [
      {
        id: "ges-adm",
        name: "Administrativo",
        workUnitName: "Escritório FICTÍCIO (EXEMPLO)",
      },
      { id: "ges-rec", name: "Recepção", workUnitName: "Escritório FICTÍCIO (EXEMPLO)" },
      { id: "ges-arq", name: "Arquivo", workUnitName: "Escritório FICTÍCIO (EXEMPLO)" },
    ],
    gesJobRoles: [
      {
        gesId: "ges-adm",
        jobRoleTitle: "Assistente administrativo",
        workerCount: 2,
        workSchedule: "Segunda a sexta, 09h–18h (EXEMPLO)",
      },
      {
        gesId: "ges-rec",
        jobRoleTitle: "Recepcionista",
        workerCount: 2,
        workSchedule: null,
      },
      {
        gesId: "ges-arq",
        jobRoleTitle: "Arquivista",
        workerCount: 1,
        workSchedule: "Segunda a sexta, 09h–18h (EXEMPLO)",
      },
    ],
    employees: [
      ["Administrativo", "Assistente administrativo"],
      ["Administrativo", "Assistente administrativo"],
      ["Recepção", "Recepcionista"],
      ["Recepção", "Recepcionista"],
      ["Arquivo", "Arquivista"],
    ].map(([gesName, jobRoleTitle]) => ({
      status: "active" as const,
      gesName,
      jobRoleTitle,
      workUnitName: "Escritório FICTÍCIO (EXEMPLO)",
    })),
  },
  /**
   * Situação dos riscos por GES (v7): Administrativo com a inexistência DECLARADA pelo profissional
   * autorizado (A); Recepção sem risco validado nem declaração (B); Arquivo só com risco aguardando
   * validação (C). Só A gera "Inexistência de riscos ocupacionais específicos".
   */
  riskInventory: {
    sourceCount: 1,
    pendingRisks: [
      {
        exposureGroup: "Arquivo",
        jobRole: "",
        gesId: "ges-arq",
      },
    ],
    absenceDeclarations: [
      {
        gesId: "ges-adm",
        exposureGroup: "Administrativo",
        jobRole: "",
        jobRoleId: null,
        sourceTitle: "PGR EXEMPLO do escritório FICTÍCIO",
        sourceVersion: "Revisão 1",
        declaredByName: "Técnica de segurança FICTÍCIA (EXEMPLO)",
        declaredOn: "2026-11-20",
      },
    ],
  },
  signedRevisions: [],
  interpretationCriteria: [],
  analyticalReport: null,
  pendingSections: pending,
};

/** Caso D: a mesma empresa sem nenhuma fonte de riscos do PGR registrada (só inspeção local). */
const definitiveWithoutSource: PcmsoCompositionInput = {
  ...definitiveWithoutRisks,
  riskSources: [],
  riskInventory: { sourceCount: 0, pendingRisks: [], absenceDeclarations: [] },
};

const samples = [
  {
    file: "pcmso-definitivo-com-riscos.pdf",
    input: definitiveWithRisks,
    logo: fictitiousLogoDataUrl(),
    version: 5,
  },
  {
    file: "pcmso-definitivo-sem-riscos.pdf",
    input: definitiveWithoutRisks,
    logo: null,
    version: 1,
  },
  {
    file: "pcmso-definitivo-sem-fonte.pdf",
    input: definitiveWithoutSource,
    logo: null,
    version: 1,
  },
  { file: "pcmso-exemplo-simples.pdf", input: simple, logo: null, version: 1 },
  {
    file: "pcmso-exemplo-multissetor.pdf",
    input: multi,
    logo: fictitiousLogoDataUrl(),
    version: 4,
  },
  // Impressão avulsa do cronograma nominal da mesma prévia multissetor.
  {
    file: "cronograma-exemplo.pdf",
    input: multi,
    logo: fictitiousLogoDataUrl(),
    version: 4,
    scheduleOnly: true,
  },
];

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

/**
 * Plano anual de campanhas da empresa EXEMPLO (amostra avulsa; o app mostra o mesmo na tela
 * `/companies/{id}/health-campaigns`). Por mês, com origem, fonte do catálogo e realização.
 */
function campaignsPlanHtml(): string {
  const company = multi.company;
  const rows = [...campaignPlan].sort((a, b) =>
    a.periodStart.localeCompare(b.periodStart),
  );
  const months = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = campaignMonthLabel(row.periodStart);
    months.set(key, [...(months.get(key) ?? []), row]);
  }
  const body = [...months.entries()]
    .map(
      ([month, list]) =>
        `<tr class="month"><td colspan="6">${month}</td></tr>${list
          .map((c) => {
            const entry = c.catalogCode
              ? getHealthCampaignCatalogEntry(c.catalogCode)
              : null;
            return `<tr class="${c.status}"><td><strong>${escapeHtml(c.theme)}</strong><br><span class="muted">${escapeHtml(
              entry
                ? healthCampaignSourceLabel(entry)
                : healthCampaignOriginLabel(c.catalogCode),
            )}</span></td><td class="nw">${formatCampaignPeriod(c.periodStart, c.periodEnd)}</td><td>${escapeHtml(
              c.targetAudience,
            )}</td><td>${escapeHtml(c.responsibleName)}</td><td class="nw">${
              HEALTH_CAMPAIGN_STATUS_LABELS[c.status]
            }</td><td>${
              c.status === "done" && c.performedOn && c.executionRecord
                ? `${formatCampaignPeriod(c.performedOn, c.performedOn)}: ${escapeHtml(c.executionRecord)}${
                    c.participantsCount != null
                      ? ` (${c.participantsCount} participantes)`
                      : ""
                  }`
                : "—"
            }</td></tr>`;
          })
          .join("")}`,
    )
    .join("");
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Plano anual de campanhas de saúde — EXEMPLO</title>
<style>
body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #1e293b; margin: 0; }
h1 { font-size: 16px; margin: 0 0 4px; }
p { margin: 2px 0; }
.banner { border: 1px solid #b42828; color: #b42828; font-weight: 700; padding: 4px 6px; margin-bottom: 8px; }
.muted { color: #64748b; font-size: 8.5px; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; }
th, td { border: 1px solid #cbd5e1; padding: 4px; vertical-align: top; text-align: left; }
th { background: #eef2ff; }
tr.month td { background: #f1f5f9; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; font-size: 9px; }
tr.cancelled td { color: #94a3b8; text-decoration: line-through; }
.nw { white-space: nowrap; }
</style></head><body>
<div class="banner">EXEMPLO — dados fictícios para conferência do leiaute</div>
<h1>Plano anual de campanhas de saúde</h1>
<p><strong>${escapeHtml(company.razaoSocial)}</strong> · ciclo do PCMSO 01/11/2026 a 31/10/2027</p>
<p class="muted">O calendário do Ministério da Saúde e as leis federais de campanhas são sugestão (catálogo ${HEALTH_CAMPAIGN_CATALOG_VERSION}); nenhuma campanha é obrigação da NR-7. Cada campanha tem tema, período, público-alvo, responsável e registro da realização. ${escapeHtml(
    HEALTH_CAMPAIGN_NO_CLINICAL_DATA_NOTICE,
  )}</p>
<table><thead><tr><th style="width:28%">Tema e origem</th><th>Período</th><th style="width:18%">Público-alvo</th><th style="width:14%">Responsável</th><th>Situação</th><th style="width:22%">Realização</th></tr></thead>
<tbody>${body}</tbody></table>
<p class="muted">Campanha cancelada fica no plano e no histórico, mas não entra no PCMSO.</p>
</body></html>`;
}

async function convert(
  gotenberg: string,
  html: string,
  footer: string | null,
  definitive: { header: string; content: ArchivedPcmsoContent } | null = null,
) {
  const form = new FormData();
  form.append("files", new Blob([html], { type: "text/html" }), "index.html");
  if (definitive)
    form.append(
      "files",
      new Blob([definitive.header], { type: "text/html" }),
      "header.html",
    );
  if (footer)
    form.append("files", new Blob([footer], { type: "text/html" }), "footer.html");
  const page = definitive ? pcmsoPdfPage(definitive.content) : PCMSO_PDF_PAGE;
  for (const [key, value] of Object.entries(page)) form.append(key, value);
  if (definitive) form.append("generateDocumentOutline", "true");
  const response = await fetch(`${gotenberg}/forms/chromium/convert/html`, {
    method: "POST",
    body: form,
  });
  if (!response.ok) throw new Error(`Gotenberg ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  const [outDir, gotenberg = "http://localhost:3001"] = process.argv.slice(2);
  if (!outDir) throw new Error("Informe a pasta de saída.");
  const dir = resolve(outDir);
  mkdirSync(dir, { recursive: true });
  for (const sample of samples) {
    const content = composePcmso(sample.input);
    // Amostra com efetivo que não fecha entre as seções (ou divergência sem sinalização) não sai.
    const problems = content.headcount
      ? headcountReconciliationProblems(content.headcount)
      : [];
    if (problems.length)
      throw new Error(`${sample.file}: efetivo não reconciliável: ${problems.join(" ")}`);
    const archived = content as unknown as ArchivedPcmsoContent;
    const options = {
      logoDataUrl: sample.logo,
      version: sample.version,
      contentSha256: pcmsoContentHash(content),
      generatedAt: "2026-12-01T13:00:00.000Z",
      scheduleOnly: "scheduleOnly" in sample ? sample.scheduleOnly : false,
    };
    let html = buildPcmsoPdfHtml(archived, options);
    const header = buildPcmsoPdfHeaderHtml(archived, options);
    const target = resolve(dir, sample.file);
    const render = (body: string) =>
      convert(
        gotenberg,
        body,
        buildPcmsoPdfFooterHtml(archived, options),
        !options.scheduleOnly && header && isDefinitivePcmso(archived)
          ? { header, content: archived }
          : null,
      );
    let pdf = await render(html);
    // Mesma segunda passagem do app (pcmso-pdf-core): páginas do sumário pelos destinos nomeados.
    const ids = options.scheduleOnly ? [] : pcmsoTocAnchorIds(archived);
    const pages = ids.length ? pdfNamedDestinationPages(pdf) : {};
    if (ids.length && ids.every((id) => pages[id])) {
      html = buildPcmsoPdfHtml(archived, { ...options, tocPages: pages });
      pdf = await render(html);
    }
    writeFileSync(target, pdf);
    writeFileSync(target.replace(/\.pdf$/, ".html"), html);
    console.log(target);
  }
  const plan = campaignsPlanHtml();
  const target = resolve(dir, "campanhas-exemplo.pdf");
  writeFileSync(target, await convert(gotenberg, plan, null));
  writeFileSync(target.replace(/\.pdf$/, ".html"), plan);
  console.log(target);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
