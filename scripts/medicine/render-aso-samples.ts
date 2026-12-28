/**
 * Amostras do PDF da prévia do ASO (NOB-110) para conferência visual do leiaute. Dados 100%
 * fictícios, marcados "EXEMPLO"; nada é lido do banco nem do storage. O conteúdo passa pelo mesmo
 * `composeAso` do app e pelo mesmo template (`buildAsoPdfHtml`); só a conversão HTML → PDF é feita
 * aqui direto no Gotenberg local (sem token).
 *
 *   node --conditions=react-server --import tsx scripts/medicine/render-aso-samples.ts <pasta-de-saída> [gotenbergUrl] [trecho-do-nome]
 *
 * gotenbergUrl padrão: http://localhost:3001. As amostras não são versionadas.
 *
 * `aso-exemplo-manutencao-altura.pdf` (NOB-110): trabalho em altura declarado como atividade
 * crítica no plano aprovado e a aptidão registrada pelo examinador, na seção "Aptidões específicas".
 *
 * `aso-v6-exemplo-empregador-caepf.pdf` (NOB-110 F6c1): conteúdo v6 de empregador pessoa física
 * (produtor rural fictício) inscrito por CAEPF, sem CNPJ.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";

import {
  asoContentHash,
  asoReadiness,
  composeAso,
  type AsoFacts,
} from "../../src/shared/domains/medicine/aso";
import { buildAsoPdfHtml } from "../../src/shared/domains/medicine/aso-pdf-template";

// Como no app: o registro chega formatado por `formatProfessionalRegistration` ("CRM 70002/MA").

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
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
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

const base: AsoFacts = {
  exam: {
    examType: "admissional",
    performedAt: "2026-11-30",
    aptitude: "fit",
    companyId: "c-exemplo",
    clinicalExamModality: "in_person",
  },
  examinerConclusion: null,
  employee: {
    fullName: "EXEMPLO Maria da Silva Fictícia",
    cpf: "00000000191",
    companyId: "c-exemplo",
    jobRole: "Auxiliar administrativo (EXEMPLO)",
    gesId: "g-exemplo",
    gesName: "Administrativo",
  },
  company: { razaoSocial: "EXEMPLO Comércio Fictício Ltda", cnpj: "11222333000181" },
  examiner: {
    name: "Dr. EXEMPLO Examinador Fictício",
    profession: "physician",
    registration: "CRM 70002/MA",
    registrationUf: "MA",
    rqe: null,
  },
  coordinator: {
    name: "Dra. EXEMPLO Coordenadora Fictícia",
    registration: "CRM 70001/MA",
    rqe: "961",
  },
  risks: {
    validated: [
      { description: "Postura sentada prolongada (EXEMPLO)", agentType: "ergonomic" },
    ],
    pending: 0,
    usableSources: 1,
  },
  riskAbsence: null,
  procedures: [],
  plannedProcedures: null,
};

const LONG =
  "Descrição longa fictícia para testar quebra de linha no PDF da prévia do ASO, com termos técnicos, " +
  "unidades de medida, referências normativas e observações administrativas que não são dado clínico (EXEMPLO)";

const samples: { file: string; facts: AsoFacts; logo: string | null }[] = [
  { file: "aso-exemplo-admissional-sem-logo.pdf", facts: base, logo: null },
  {
    file: "aso-exemplo-periodico-muitos-riscos.pdf",
    logo: fictitiousLogoDataUrl(),
    facts: {
      ...base,
      exam: { ...base.exam, examType: "periodic", aptitude: "fit_with_restrictions" },
      examinerConclusion: { conclusion: "fit", confirmedAt: "2026-11-30T14:00:00.000Z" },
      company: {
        razaoSocial: "EXEMPLO Indústria Metalúrgica Fictícia S.A.",
        cnpj: "33444555000166",
        logo: { path: "org-exemplo/logos/00000000-0000-4000-8000-000000000001.png" },
      },
      employee: { ...base.employee, jobRole: "Soldador (EXEMPLO)", gesName: "Produção" },
      examiner: { ...base.examiner!, rqe: "4321" },
      risks: {
        validated: [
          { description: "Ruído contínuo acima do nível de ação", agentType: "physical" },
          { description: "Calor (IBUTG)", agentType: "physical" },
          {
            description: "Radiação não ionizante (arco de solda)",
            agentType: "physical",
          },
          { description: "Fumos metálicos (manganês)", agentType: "chemical" },
          { description: "Névoas de óleo de corte", agentType: "chemical" },
          {
            description: "Contato com fluidos biológicos (EXEMPLO)",
            agentType: "biological",
          },
          { description: "Levantamento manual de cargas", agentType: "ergonomic" },
          { description: "Postura em pé prolongada", agentType: "ergonomic" },
          {
            description: "Metas excessivas e pressão por produtividade",
            agentType: "psychosocial",
          },
          { description: "Trabalho em turnos alternados", agentType: "psychosocial" },
          { description: "Projeção de partículas", agentType: "accident" },
          { description: "Partes móveis de máquinas", agentType: "mechanical" },
        ],
        pending: 0,
        usableSources: 1,
      },
      procedures: [
        { procedureCode: "0281", otherDescription: null, performedAt: "2026-11-25" },
        { procedureCode: "0693", otherDescription: null, performedAt: "2026-11-26" },
        {
          procedureCode: "9999",
          otherDescription: "Dosagem fictícia de manganês urinário (EXEMPLO)",
          performedAt: "2026-11-27",
        },
      ],
      plannedProcedures: [
        { procedureCode: "0281", otherDescription: null },
        { procedureCode: "0693", otherDescription: null },
      ],
    },
  },
  {
    file: "aso-exemplo-textos-longos.pdf",
    logo: fictitiousLogoDataUrl(),
    facts: {
      ...base,
      exam: { ...base.exam, examType: "change_of_function", aptitude: "unfit" },
      company: {
        razaoSocial: `EXEMPLO ${"Companhia Brasileira de Serviços Técnicos Especializados e Manutenção Industrial ".repeat(2)}Fictícia Ltda`,
        cnpj: "11222333000181",
      },
      employee: {
        ...base.employee,
        fullName:
          "EXEMPLO Maria Aparecida dos Santos de Oliveira Albuquerque Cavalcanti Fictícia",
        jobRole:
          "Técnico de segurança do trabalho e manutenção de sistemas de ar condicionado em altura (EXEMPLO)",
      },
      examiner: {
        ...base.examiner!,
        name: "Dr. EXEMPLO Francisco de Assis Bezerra de Menezes Albuquerque Neto",
        rqe: "12345",
      },
      coordinator: {
        name: "Dra. EXEMPLO Ana Beatriz Cavalcanti de Albuquerque Figueiredo",
        registration: "CRM 70001/MA",
        rqe: "961",
      },
      risks: {
        validated: [
          { description: LONG, agentType: "chemical" },
          { description: `${LONG} — segunda linha`, agentType: "psychosocial" },
          { description: "Trabalho em altura acima de 2 metros", agentType: "accident" },
        ],
        pending: 0,
        usableSources: 1,
      },
      procedures: [
        {
          procedureCode: "9999",
          otherDescription: LONG.slice(0, 180),
          performedAt: "2026-11-20",
        },
      ],
    },
  },
  {
    file: "aso-exemplo-manutencao-altura.pdf",
    logo: fictitiousLogoDataUrl(),
    facts: {
      ...base,
      exam: { ...base.exam, examType: "periodic" },
      company: {
        razaoSocial: "EXEMPLO Indústria Metalúrgica Fictícia S.A.",
        cnpj: "33444555000166",
      },
      employee: {
        ...base.employee,
        fullName: "EXEMPLO João Pereira Fictício",
        jobRole: "Eletricista de manutenção (EXEMPLO)",
        gesName: "Manutenção",
      },
      examiner: { ...base.examiner!, rqe: "4321" },
      risks: {
        validated: [
          { description: "Eletricidade (baixa tensão)", agentType: "accident" },
          { description: "Trabalho em altura acima de 2 metros", agentType: "accident" },
          { description: "Ruído intermitente", agentType: "physical" },
          {
            description: "Postura forçada em manutenção de equipamentos",
            agentType: "ergonomic",
          },
        ],
        pending: 0,
        usableSources: 1,
      },
      procedures: [
        { procedureCode: "0281", otherDescription: null, performedAt: "2026-11-25" },
      ],
      plannedProcedures: [{ procedureCode: "0281", otherDescription: null }],
      // Atividade crítica do plano aprovado (NR-7 7.5.3) e a aptidão registrada pelo examinador.
      requiredSpecificActivities: ["height_work"],
      specificAptitudes: [{ activityCode: "height_work", result: "fit" }],
    },
  },
  {
    file: "aso-v6-exemplo-empregador-caepf.pdf",
    logo: null,
    facts: {
      ...base,
      exam: { ...base.exam, examType: "periodic" },
      company: {
        razaoSocial: "EXEMPLO José Fictício (produtor rural pessoa física)",
        cnpj: null,
        registrationType: "caepf",
        caepf: "12345678901234",
      },
      employee: {
        ...base.employee,
        fullName: "EXEMPLO Antônio Trabalhador Rural Fictício",
        jobRole: "Trabalhador agropecuário em geral (EXEMPLO)",
        gesName: "Lavoura",
      },
      examiner: { ...base.examiner!, rqe: "4321" },
      risks: {
        validated: [
          { description: "Radiação solar (EXEMPLO)", agentType: "physical" },
          { description: "Manuseio de ferramentas manuais", agentType: "accident" },
        ],
        pending: 0,
        usableSources: 1,
      },
    },
  },
];

async function main() {
  const [outDir, gotenberg = "http://localhost:3001", only] = process.argv.slice(2);
  if (!outDir) throw new Error("Informe a pasta de saída.");
  const dir = resolve(outDir);
  mkdirSync(dir, { recursive: true });
  for (const [index, sample] of samples.entries()) {
    if (only && !sample.file.includes(only)) continue;
    const blocking = asoReadiness(sample.facts).filter((i) => i.severity === "blocking");
    if (blocking.length)
      throw new Error(
        `${sample.file}: amostra com pendência (${blocking.map((i) => i.code).join(", ")})`,
      );
    const content = composeAso(sample.facts);
    const html = buildAsoPdfHtml(content, {
      logoDataUrl: sample.logo,
      version: index + 1,
      contentSha256: asoContentHash(content),
      generatedAt: "2026-12-01T13:00:00.000Z",
    });
    const form = new FormData();
    form.append("files", new Blob([html], { type: "text/html" }), "index.html");
    const response = await fetch(`${gotenberg}/forms/chromium/convert/html`, {
      method: "POST",
      body: form,
    });
    if (!response.ok) throw new Error(`Gotenberg ${response.status} em ${sample.file}`);
    const target = resolve(dir, sample.file);
    writeFileSync(target, Buffer.from(await response.arrayBuffer()));
    writeFileSync(target.replace(/\.pdf$/, ".html"), html);
    console.log(target);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
