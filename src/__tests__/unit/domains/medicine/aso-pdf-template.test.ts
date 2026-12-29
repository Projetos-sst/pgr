/**
 * NOB-110: HTML do PDF da prévia do ASO (puro). Escapa o conteúdo, mostra a faixa "PRÉVIA", põe
 * coordenador + trabalhador à esquerda e examinador à direita (decisão editorial reversível),
 * agrupa psicossociais com ergonômicos, não traz dados clínicos e aceita prévias v3. Fictício.
 */
import { createHash } from "node:crypto";

import { composeAso, type AsoFacts } from "@/shared/domains/medicine/aso";
import {
  ASO_FOOTER_LAYOUT,
  ASO_PDF_PREVIEW_BANNER,
  ASO_PDF_SIGNING_NOTICE,
  buildAsoPdfHtml,
  formatDateBr,
  type ArchivedAsoContent,
} from "@/shared/domains/medicine/aso-pdf-template";

function facts(overrides: Partial<AsoFacts> = {}): AsoFacts {
  return {
    exam: {
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      companyId: "c1",
      clinicalExamModality: "in_person",
    },
    examinerConclusion: null,
    employee: {
      fullName: "Pessoa <b>Fictícia</b>",
      cpf: "00000000191",
      companyId: "c1",
      jobRole: "Soldador & Montador",
      gesId: "g1",
      gesName: "Produção",
    },
    company: { razaoSocial: 'Empresa "Fictícia" <script>', cnpj: "11222333000181" },
    examiner: {
      name: "Dr. Examinador Fictício",
      profession: "physician",
      registration: "CRM 60002/MA",
      registrationUf: "MA",
      rqe: "777",
    },
    coordinator: {
      name: "Dra. Coordenadora Fictícia",
      registration: "CRM 60001/MA",
      rqe: "961",
    },
    risks: {
      validated: [
        { description: "Postura inadequada", agentType: "ergonomic" },
        { description: "Pressão por metas", agentType: "psychosocial" },
        { description: "Ruído contínuo", agentType: "physical" },
      ],
      pending: 0,
      usableSources: 1,
    },
    procedures: [
      { procedureCode: "0281", otherDescription: null, performedAt: "2026-10-18" },
    ],
    plannedProcedures: [{ procedureCode: "0281", otherDescription: null }],
    riskAbsence: null,
    ...overrides,
  };
}

const opts = {
  version: 2,
  contentSha256: "f".repeat(64),
  generatedAt: "2026-10-21T15:00:00.000Z",
};
const html = (content: ArchivedAsoContent, extra: Partial<typeof opts> = {}) =>
  buildAsoPdfHtml(content, { ...opts, ...extra });

describe("buildAsoPdfHtml", () => {
  it("escapa texto do cadastro (sem HTML injetado)", () => {
    const out = html(composeAso(facts()));
    expect(out).not.toContain("<script>");
    expect(out).toContain("Empresa &quot;Fictícia&quot; &lt;script&gt;");
    expect(out).toContain("Pessoa &lt;b&gt;Fictícia&lt;/b&gt;");
    expect(out).toContain("Soldador &amp; Montador");
  });

  it("faixa e marca d'água de prévia; nunca imagem de assinatura", () => {
    const out = html(composeAso(facts()));
    expect(ASO_PDF_PREVIEW_BANNER).toBe("PRÉVIA — sem validade como ASO assinado");
    expect(out).toContain(
      `<div class="banner" role="note">${ASO_PDF_PREVIEW_BANNER}</div>`,
    );
    expect(out).toContain('class="watermark"');
    expect(out.match(/<img /g) ?? []).toHaveLength(0);
  });

  it("rodapé: coordenador + trabalhador à esquerda, examinador à direita", () => {
    expect(ASO_FOOTER_LAYOUT).toEqual({
      left: "coordinator_and_worker",
      right: "examiner",
    });
    const out = html(composeAso(facts()));
    const left = out.slice(
      out.indexOf('<div class="side left">'),
      out.indexOf('<div class="side right">'),
    );
    const right = out.slice(
      out.indexOf('<div class="side right">'),
      out.indexOf("</footer>"),
    );
    expect(left).toContain("Médico responsável pelo PCMSO");
    expect(left).toContain("Dra. Coordenadora Fictícia");
    expect(left).toContain("RQE 961");
    expect(left).toContain("Assinatura do trabalhador (recebi a 1ª via)");
    expect(left.indexOf("RQE 961")).toBeLessThan(
      left.indexOf("Assinatura do trabalhador"),
    );
    expect(right).toContain("Data do exame: <strong>20/10/2026</strong>");
    expect(right).toContain("Dr. Examinador Fictício");
    expect(right).toContain("CRM 60002/MA");
    expect(right).toContain("RQE 777");
    expect(right).toContain("Assinatura do médico examinador");
    expect(right).not.toContain("Assinatura do trabalhador");
  });

  it("seções a)–g), CNPJ/CPF formatados, psicossociais junto com ergonômicos", () => {
    const out = html(composeAso(facts()));
    for (const s of [
      "a) Empresa",
      "b) Trabalhador",
      "c) Riscos",
      "d) Exames realizados",
      "e) Conclusão",
      "f) Médico responsável pelo PCMSO",
      "g) Médico examinador",
    ])
      expect(out).toContain(s);
    expect(out).toContain("11.222.333/0001-81");
    expect(out).toContain("000.000.001-91");
    expect(out).toMatch(
      /<th scope="row">Ergonômicos e psicossociais<\/th><td>Postura inadequada; Pressão por metas<\/td>/,
    );
    expect(out).toContain("Exame clínico (Presencial)");
    expect(out).toContain("0281 Audiometria tonal ocupacional");
    expect(out).toContain("18/10/2026");
  });

  it("sem dados clínicos nem avisos da conferência", () => {
    const content = composeAso(facts());
    const out = html({
      ...content,
      // Campos estranhos ao contrato nunca são lidos pelo template.
      ...({ clinicalNotes: "Observação clínica sigilosa", cid: "J45" } as object),
    } as ArchivedAsoContent);
    expect(out).not.toContain("Observação clínica sigilosa");
    expect(out).not.toContain("J45");
    expect(out).not.toMatch(/CID|diagnóstico|resultado do exame/i);
    for (const w of content.warnings) expect(out).not.toContain(w.message);
  });

  it("logo só como data URI de imagem; outro valor é descartado", () => {
    const content = composeAso(facts());
    expect(html(content)).not.toContain("<img");
    const png = "data:image/png;base64,iVBORw0KGgo=";
    expect(buildAsoPdfHtml(content, { ...opts, logoDataUrl: png })).toContain(
      `<img src="${png}"`,
    );
    expect(
      buildAsoPdfHtml(content, {
        ...opts,
        logoDataUrl: 'javascript:alert(1)" onerror="x',
      }),
    ).not.toContain("<img");
  });

  it("prévia v3 arquivada (sem riskGroups, logo, RQE e modalidade) continua renderizando", () => {
    const v3: ArchivedAsoContent = {
      schemaVersion: 3,
      examType: { code: "periodic", label: "Periódico" },
      company: { razaoSocial: "A Ltda", cnpj: "11222333000181" },
      employee: { fullName: "Func A", cpf: "12345678901", jobRole: "Pedreiro" },
      risks: [
        { description: "Ruído contínuo", agentType: "physical" },
        { description: "Assédio", agentType: "psychosocial" },
      ],
      risksAbsence: null,
      procedures: {
        clinical: { performedAt: "2026-10-20" },
        complementary: [
          {
            procedureCode: "0281",
            description: "Audiometria",
            performedAt: "2026-10-18",
          },
        ],
      },
      conclusion: {
        result: "fit",
        label: "Apto para a função",
        source: "examiner_account",
        basis: "Confirmada.",
      },
      coordinator: { name: "Dra. Coord", registration: "CRM 1/MA", rqe: null },
      examiner: { name: "Dr. Exam", registration: "CRM 2/MA", examDate: "2026-10-20" },
    };
    const out = html(v3);
    expect(out).toContain("Ruído contínuo");
    expect(out).toContain("Ergonômicos e psicossociais");
    expect(out).toContain("Exame clínico</td>");
    expect(out).not.toContain("RQE");
    expect(out).toContain("Apto para a função");
  });

  it("declaração de inexistência de riscos", () => {
    const out = html({
      ...composeAso(facts({ risks: { validated: [], pending: 0, usableSources: 1 } })),
      risksAbsence: {
        statement: "Inexistência de riscos ocupacionais específicos.",
        source: { title: "PGR Fictício", version: "v1" },
        declaredBy: "Téc. Fictício",
        declaredAt: "2026-09-01T12:00:00.000Z",
      },
    });
    expect(out).toContain("Inexistência de riscos ocupacionais específicos.");
    expect(out).toContain("PGR Fictício");
  });

  it("formatDateBr: data simples e instante no fuso de São Paulo", () => {
    expect(formatDateBr("2026-01-05")).toBe("05/01/2026");
    expect(formatDateBr("2026-01-05T01:00:00.000Z")).toBe("04/01/2026");
    expect(formatDateBr(null)).toBe("—");
  });
});

describe("NOB-110 (P1-01): versão para assinatura do ASO", () => {
  const pinned = {
    version: 3,
    contentSha256: "a".repeat(64),
    generatedAt: "2026-10-21T15:00:00.000Z",
  };

  it("a prévia (padrão) continua byte a byte igual à de antes da variante", () => {
    // SHA-256 do HTML da prévia gerado pelo código ANTES da variante (base b6cf83ea).
    const sha = createHash("sha256")
      .update(buildAsoPdfHtml(composeAso(facts()), pinned))
      .digest("hex");
    expect(sha).toBe("fd389989d3746249f4ac63d417720bce582b3ef8790f46afa998d100556ef19d");
    expect(buildAsoPdfHtml(composeAso(facts()), { ...pinned, variant: "preview" })).toBe(
      buildAsoPdfHtml(composeAso(facts()), pinned),
    );
  });

  it("não se diz prévia nem sem validade, não se diz assinada e traz o aviso próprio", () => {
    const content = composeAso(facts());
    const out = buildAsoPdfHtml(content, { ...pinned, variant: "signing" });
    expect(out).not.toMatch(/PRÉVIA|prévia|sem validade/);
    expect(out).not.toContain('class="watermark"');
    expect(out).toContain(ASO_PDF_SIGNING_NOTICE);
    expect(out).toContain("versão para assinatura");
    expect(out).not.toMatch(/assinado digitalmente|documento assinado em/i);
    // Mesmo conteúdo arquivado (mesmo SHA-256 do conteúdo); só os bytes do PDF diferem.
    expect(out).toContain(pinned.contentSha256);
    expect(out).not.toBe(buildAsoPdfHtml(content, pinned));
    // Linha de assinatura em branco: o sistema não assina.
    expect(out).not.toMatch(/<img[^>]+assinatura/i);
  });
});
