/**
 * NOB-110 (F6c1, R5): o ASO passa a v6 (CNPJ ou CAEPF da organização, NR-7 7.5.19.1 a). As prévias
 * v1–v5 ARQUIVADAS continuam com o MESMO hash de conteúdo e a MESMA renderização do PDF: os valores
 * abaixo foram medidos no código anterior à v6 (topo da F6b, 7b99d956) e não podem mudar. Fictício.
 */
import { createHash } from "node:crypto";

import { asoContentHash, type AsoContent } from "@/shared/domains/medicine/aso";
import {
  buildAsoPdfHtml,
  type ArchivedAsoContent,
} from "@/shared/domains/medicine/aso-pdf-template";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const opts = {
  version: 3,
  contentSha256: "e".repeat(64),
  generatedAt: "2026-10-21T15:00:00.000Z",
};

const base = {
  status: "preview",
  notice:
    "PRÉVIA — sem assinatura do médico examinador; não é ASO emitido e não tem validade legal (MED-12).",
  reference: "NR-7 7.5.19.1",
  examType: { code: "periodic", label: "Periódico" },
  employee: { fullName: "Pessoa Fictícia", cpf: "00000000191", jobRole: "Soldador" },
  risks: [
    { description: "Ruído contínuo", agentType: "physical" },
    { description: "Postura inadequada", agentType: "ergonomic" },
  ],
  conclusion: {
    result: "fit",
    label: "Apto para a função",
    source: "examiner_account",
    basis: "Conclusão registrada pelo médico examinador.",
  },
  coordinator: { name: "Dra. Coordenadora Fictícia", registration: "CRM 60001/MA" },
  warnings: [
    {
      code: "signature_unavailable",
      message:
        "Não há assinatura verificável do médico examinador no sistema: o documento sai como prévia.",
      reference: "MED-12",
    },
  ],
};

const v1 = {
  ...base,
  schemaVersion: 1,
  company: { razaoSocial: "Empresa Fictícia Ltda", cnpj: "11222333000181" },
  procedures: {
    clinical: { performedAt: "2026-10-20" },
    complementary: [
      {
        procedureCode: "0281",
        description: "Audiometria tonal ocupacional",
        performedAt: "2026-10-18",
      },
    ],
  },
  coordinator: { ...base.coordinator, rqe: null },
  examiner: {
    name: "Dr. Examinador Fictício",
    registration: "CRM 60002/MA",
    examDate: "2026-10-20",
    signature: { status: "pending", note: "Assinatura pendente (MED-12)." },
  },
};

const v2 = {
  ...v1,
  schemaVersion: 2,
  risks: [],
  risksAbsence: {
    statement: "Inexistência de riscos ocupacionais específicos (declaração formal).",
    source: { title: "PGR fictício", version: "Revisão 2" },
    exposureGroup: "Administrativo",
    jobRole: "Auxiliar administrativo",
    declaredBy: "Profissional Fictício",
    declaredAt: "2026-09-01T12:00:00.000Z",
  },
};

const v3 = { ...v1, schemaVersion: 3, risksAbsence: null };

const v4 = {
  ...v3,
  schemaVersion: 4,
  company: {
    razaoSocial: "Empresa Fictícia Ltda",
    cnpj: "11222333000181",
    logo: { path: "org_a/companies/logo.png" },
  },
  riskGroups: [
    {
      key: "physical",
      label: "Físicos",
      risks: [{ description: "Ruído contínuo", agentType: "physical" }],
    },
    {
      key: "ergonomic_psychosocial",
      label: "Ergonômicos e psicossociais",
      risks: [{ description: "Postura inadequada", agentType: "ergonomic" }],
    },
  ],
  procedures: {
    clinical: {
      performedAt: "2026-10-20",
      modality: "in_person",
      modalityLabel: "Presencial",
    },
    complementary: [
      {
        procedureCode: "0281",
        description: "Audiometria tonal ocupacional",
        performedAt: "2026-10-18",
        origin: "this_exam",
      },
      {
        procedureCode: "0693",
        description: "Hemograma completo",
        performedAt: "2026-04-02",
        origin: "previous_exam",
      },
    ],
  },
  coordinator: { ...base.coordinator, rqe: "961" },
  examiner: { ...v1.examiner, rqe: "777" },
};

const v5 = {
  ...v4,
  schemaVersion: 5,
  specificAptitudes: [
    {
      activityCode: "height_work",
      label: "Trabalho em altura",
      result: "fit",
      resultLabel: "apto",
      reference: "NR-35 35.4.4.1",
    },
  ],
};

const ARCHIVED = { v1, v2, v3, v4, v5 } as const;

/** Medidos antes da v6 (7b99d956). */
const EXPECTED: Record<keyof typeof ARCHIVED, { content: string; html: string }> = {
  v1: {
    content: "172eadfae164e7dcf4bfaf22dab905262f7a78ade39992aa93bb91fe1a414c6c",
    html: "fc2561ffe81442c22ff9664a3c034598ad710d594ba9aa08ff1c886f33501820",
  },
  v2: {
    content: "e6ab65b9d0ae2031d4354396b1367660c784f4507c244dd6c674638b55b75b72",
    html: "4f6b23a323f887e020f1c8374f5f6c771d5711dc4a9f680604df9b690e5b88cd",
  },
  v3: {
    content: "30026a19c07c0364e55d447ccd526c240f400d202711078d74664cd704e6145a",
    html: "fc2561ffe81442c22ff9664a3c034598ad710d594ba9aa08ff1c886f33501820",
  },
  v4: {
    content: "a74bbafbcb793fa6e3bf74b7ee50430acfaa6a27d33b976c352a7c839d442b09",
    html: "37a7fe88fd30e5cb820ac1e4708a6212f392f9b4e5f6fde17d63772bd44287ee",
  },
  v5: {
    content: "3b8c514b165756a8ab82c66119b405f8334c1d3e8bdc98870680471a24a3ceea",
    html: "d76edf047f7b0e6162d5483334cbba6014fdb2a8e9b0678e11877e7a8fa48af4",
  },
};

describe("ASO v1–v5 arquivados (F6c1, R5)", () => {
  it.each(Object.keys(ARCHIVED) as (keyof typeof ARCHIVED)[])(
    "%s: mesmo hash de conteúdo e mesma renderização",
    (key) => {
      const content = ARCHIVED[key];
      const logoDataUrl = key === "v4" || key === "v5" ? PNG : null;
      const measured = {
        content: asoContentHash(content as unknown as AsoContent),
        html: sha256(
          buildAsoPdfHtml(content as unknown as ArchivedAsoContent, {
            ...opts,
            logoDataUrl,
          }),
        ),
      };
      // eslint-disable-next-line no-console
      if (process.env.ASO_HASH_DUMP) console.log(key, JSON.stringify(measured));
      expect(measured).toEqual(EXPECTED[key]);
    },
  );
});
