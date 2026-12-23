import { readFileSync } from "node:fs";
import path from "node:path";

import PizZip from "pizzip";

import type {
  ConsolidatedGes,
  ConsolidatedRisk,
  PgrConsolidated,
} from "@/shared/domains/pgr/pgr-consolidated";
import {
  buildPgrDocxContent,
  type PgrDocxExtras,
} from "@/shared/domains/pgr/pgr-docx/from-consolidated";
import { buildPgrDocxData } from "@/shared/domains/pgr/pgr-docx/build-data";
import { PGR_DOCX_SAMPLE_CASES } from "@/shared/domains/pgr/pgr-docx/sample-cases";
import {
  PGR_DOCX_LOGO_PLACEHOLDER,
  PGR_DOCX_TEMPLATE_FILE,
} from "@/shared/domains/pgr/pgr-docx/template-file";
import { buildPgrHtml } from "@/shared/domains/pgr/pgr-pdf-template";
import { renderDocxTemplate } from "@/shared/integrations/docx/template-engine";
import type { PsychosocialEvaluationRecord } from "@/shared/domains/pgr/psychosocial-evaluation";

const address = {
  zipCode: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
};

const record: PsychosocialEvaluationRecord = {
  outcome: "not_identified",
  justification: "Trabalhadores ouvidos em reunião, sem relato de fatores",
  listeningMethod: "campaign",
  listeningDescription: null,
  campaignId: "11111111-1111-4111-8111-111111111111",
  campaignName: "Clima 2026",
  confirmedBy: "Pessoa Fictícia, técnica de segurança",
  confirmedOn: "2026-03-10",
  recordedBy: "user_1",
  recordedAt: "2026-03-10T12:00:00.000Z",
};

const psychosocialRisk = {
  id: "risk-psy",
  agentType: "psychosocial",
  description: "Ritmo de trabalho",
  hazard: "Pressão por prazo",
  sources: "Metas",
  propagation: null,
  exposureTime: "eventual",
  possibleInjuries: "Estresse",
  noxiousAgentCode: null,
  measurementUnit: null,
  concentrationIntensity: null,
  riskLevel: 4,
  result: "trivial",
  assessment: null,
  measures: [],
  planCoverage: "no_measure",
  epis: [],
} satisfies ConsolidatedRisk;

const extras: PgrDocxExtras = {
  company: { phone: null, logoPath: null },
  revisions: [],
  requiredTrainings: [],
  ges: {},
};

const withGes = (ges: ConsolidatedGes): PgrConsolidated => ({
  pgr: {
    id: "pgr",
    companyName: "Empresa fictícia",
    workUnitName: "Obra",
    responsible: "Profissional declarado",
    registrationType: "crea",
    registrationNumber: "123",
    issuedAt: "2026-01-01",
    validUntil: "2027-01-01",
    company: {
      razaoSocial: "Empresa fictícia",
      nomeFantasia: null,
      cnpj: "11222333000181",
      cnae: null,
      mainActivity: null,
      riskGrade: null,
      website: null,
      address,
    },
  },
  ges: [ges],
});

const NOT_IDENTIFIED_LINE =
  "Fatores psicossociais: não identificados — escuta: Campanha psicossocial (Clima 2026); confirmado por Pessoa Fictícia, técnica de segurança em 10/03/2026. Justificativa: Trabalhadores ouvidos em reunião, sem relato de fatores.";
const IDENTIFIED_LINE = "Fatores psicossociais: identificados no inventário";

const pdf = (ges: ConsolidatedGes) =>
  buildPgrHtml(withGes(ges), { generatedAt: "2026-03-10" });
const docx = (ges: ConsolidatedGes) =>
  buildPgrDocxContent(withGes(ges), extras, { emittedAt: "10/03/2026 09:00" }).ges[0]
    .psychosocial;

describe("PDF — fatores psicossociais por GES", () => {
  it("registro 'não identificado' mostra escuta, campanha, quem confirmou, data e justificativa", () => {
    const html = pdf({
      id: "g",
      name: "Ambiente",
      risks: [],
      psychosocialEvaluation: record,
    });
    expect(html).toContain(NOT_IDENTIFIED_LINE);
  });

  it("risco psicossocial no inventário mostra 'identificados no inventário'", () => {
    const html = pdf({ id: "g", name: "Ambiente", risks: [{ ...psychosocialRisk }] });
    expect(html).toContain(IDENTIFIED_LINE);
    expect(html).not.toContain("não identificados");
  });

  it("PGR assinado ou publicado não ganha a linha dos fatores psicossociais", () => {
    const html = buildPgrHtml(
      withGes({
        id: "g",
        name: "Ambiente",
        risks: [{ ...psychosocialRisk }],
        psychosocialEvaluation: record,
      }),
      { generatedAt: "2026-03-10", locked: true },
    );
    expect(html).not.toContain("Fatores psicossociais:");
  });

  it("GES sem avaliação não afirma nada sobre fatores psicossociais", () => {
    const html = pdf({ id: "g", name: "Ambiente", risks: [] });
    expect(html).not.toContain("Fatores psicossociais:");
  });

  it("escapa o texto livre da justificativa", () => {
    const html = pdf({
      id: "g",
      name: "Ambiente",
      risks: [],
      psychosocialEvaluation: {
        ...record,
        justification: "Sem relato <b>nenhum</b> de fatores",
      },
    });
    expect(html).toContain("&lt;b&gt;nenhum&lt;/b&gt;");
  });
});

describe("DOCX — fatores psicossociais por GES", () => {
  it("registro 'não identificado' com o mesmo texto do PDF", () => {
    expect(
      docx({ id: "g", name: "Ambiente", risks: [], psychosocialEvaluation: record }),
    ).toBe(NOT_IDENTIFIED_LINE);
  });

  it("risco psicossocial no inventário", () => {
    expect(docx({ id: "g", name: "Ambiente", risks: [{ ...psychosocialRisk }] })).toBe(
      IDENTIFIED_LINE,
    );
  });

  it("GES sem avaliação deixa a linha vazia (some do documento)", () => {
    expect(docx({ id: "g", name: "Ambiente", risks: [] })).toBe("");
  });

  it("forma 'outra' mostra a descrição", () => {
    expect(
      docx({
        id: "g",
        name: "Ambiente",
        risks: [],
        psychosocialEvaluation: {
          ...record,
          listeningMethod: "other",
          campaignId: null,
          campaignName: null,
          listeningDescription: "Roda de conversa",
        },
      }),
    ).toContain("escuta: Outra forma (Roda de conversa);");
  });
});

describe("DOCX gerado — GES sem avaliação", () => {
  const template = readFileSync(path.join(process.cwd(), PGR_DOCX_TEMPLATE_FILE));
  const sample = PGR_DOCX_SAMPLE_CASES[0].content;

  const paragraphs = (psychosocial: string) => {
    const content = { ...sample, ges: sample.ges.map((g) => ({ ...g, psychosocial })) };
    const { buffer } = renderDocxTemplate(template, buildPgrDocxData(content), {
      images: { [PGR_DOCX_LOGO_PLACEHOLDER]: null },
    });
    const xml = new PizZip(buffer).file("word/document.xml")?.asText() ?? "";
    return (xml.match(/<w:p[ >]/g) ?? []).length;
  };

  it("não deixa parágrafo em branco no lugar da linha dos fatores psicossociais", () => {
    expect(
      paragraphs("Fatores psicossociais: identificados no inventário") - paragraphs(""),
    ).toBe(sample.ges.length);
  });
});
