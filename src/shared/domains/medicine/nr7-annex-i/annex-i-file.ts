import { z } from "zod";

/**
 * Anexo I da NR-7, Quadros 1 e 2 (NOB-110, F6c2, lacuna 7; desenho 08 §8.4; curadoria no doc 11
 * da execução 2026-12-12). Formato do arquivo `annex-i.json` gerado por
 * `scripts/medicine/import-nr7-annex-i.ts` a partir das células que
 * `scripts/medicine/nr7-annex-i-extract.py` lê do PDF oficial por dois métodos independentes, e a
 * montagem pura (`buildAnnexIFile`) usada pelo importador e pelos testes.
 *
 * Quatro camadas, separadas no próprio registro:
 * 1. transcrição: texto como impresso no PDF (`transcription` diz se houve decisão controlada,
 *    explicada em `transcriptionNotes`); nada é completado, corrigido ou aproximado;
 * 2. validação estrutural: `structuralIssues` (CAS fora do formato ou com dígito verificador errado,
 *    código fora da legenda do Anexo, célula ausente). Vazio = aprovada;
 * 3. validação clínica: `verification` (`verified` só com quem e quando, conferência do médico
 *    responsável registrada no arquivo por revisão de código). Toda linha nasce `unverified`;
 * 4. disponibilidade: derivada, nunca gravada. Só linha validada clinicamente E sem problema
 *    estrutural é selecionável (`isSelectableAnnexIEntry`).
 *
 * Regras (D7.1 a D7.5): valores de referência só como TEXTO, nunca comparados com resultado;
 * nenhuma sugestão automática, nenhum mapeamento para as Tabelas 24/27 do eSocial, nenhuma
 * tolerância de ±45 dias. Problema de arquivo (SHA-256 diferente do oficial, quadro não localizado,
 * divergência não resolvida entre os dois métodos) não grava linha nenhuma: `not_imported`.
 */
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** SHA-256 do PDF oficial da NR-7 (gov.br/MTE, `nr-07-atualizada-2022-1.pdf`). */
export const ANNEX_I_OFFICIAL_SHA256 =
  "f27b63bbe7cc1532810911d9fa5a56409ec955ab41e0d8eb66cd7869be938b63";

export const ANNEX_I_QUADROS = [1, 2] as const;
export type AnnexIQuadro = (typeof ANNEX_I_QUADROS)[number];

/** Número CAS com o dígito verificador conferido (formato NNNNNNN-NN-N). */
export function isValidCas(cas: string): boolean {
  const match = /^(\d{2,7})-(\d{2})-(\d)$/.exec(cas);
  if (!match) return false;
  const digits = (match[1] + match[2]).split("").reverse();
  const sum = digits.reduce((acc, d, i) => acc + Number(d) * (i + 1), 0);
  return sum % 10 === Number(match[3]);
}

const casTokens = (text: string | null) =>
  (text ?? "")
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);

export const annexIEntrySchema = z
  .object({
    id: z.string().regex(/^q[12]-\d{3}$/, "Id da linha: q1-001 ou q2-001."),
    quadro: z.union([z.literal(1), z.literal(2)]),
    agent: z.string().trim().min(1),
    /** Só números CAS impressos na fonte e com dígito verificador válido, separados por vírgula. */
    cas: z.string().nullable(),
    /** Texto da coluna "Número CAS" como impresso (inclusive o que não é CAS válido). */
    casAsPrinted: z.string().nullable(),
    indicator: z.string().trim().min(1),
    material: z.string().nullable(),
    collectionMoment: z.string().nullable(),
    /** Texto verbatim da norma, só para exibição (D7.3). */
    referenceValueText: z.string().trim().min(1),
    notes: z.string().nullable(),
    /** Páginas do PDF oficial em que a linha está (mais de uma quando atravessa a quebra). */
    sourcePages: z.array(z.number().int().positive()).min(1),
    /** `controlled`: houve decisão além da leitura automática das células (ver notas). */
    transcription: z.enum(["automatic", "controlled"]),
    transcriptionNotes: z.array(z.string().min(1)),
    /** Validação estrutural: vazio = aprovada. Com problema, a linha nunca fica disponível. */
    structuralIssues: z.array(z.string().min(1)),
    /** Validação clínica (médico responsável), registrada no arquivo. */
    verification: z.enum(["verified", "unverified"]),
    /** Por que a linha não foi conferida (ou o que falta conferir). */
    unverifiedReason: z.string().nullable(),
    verifiedBy: z.string().nullable(),
    verifiedOn: z.string().regex(ISO).nullable(),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.id[1] !== String(entry.quadro))
      ctx.addIssue({ code: "custom", path: ["id"], message: "Id de outro quadro." });
    if (entry.verification === "verified" && (!entry.verifiedBy || !entry.verifiedOn))
      ctx.addIssue({
        code: "custom",
        path: ["verification"],
        message: "Linha conferida exige quem conferiu e quando (conferência registrada).",
      });
    if (entry.verification === "verified" && entry.structuralIssues.length)
      ctx.addIssue({
        code: "custom",
        path: ["verification"],
        message: "Linha com problema estrutural não pode ser validada clinicamente.",
      });
    if (entry.verification === "unverified" && (entry.verifiedBy || entry.verifiedOn))
      ctx.addIssue({
        code: "custom",
        path: ["verification"],
        message: "Linha não conferida não tem conferência registrada.",
      });
    if (entry.verification === "unverified" && !entry.unverifiedReason)
      ctx.addIssue({
        code: "custom",
        path: ["unverifiedReason"],
        message: "Linha não conferida diz o motivo.",
      });
    if (entry.transcription === "controlled" && !entry.transcriptionNotes.length)
      ctx.addIssue({
        code: "custom",
        path: ["transcriptionNotes"],
        message: "Transcrição controlada diz o que foi decidido.",
      });
    // CAS: nunca inventado nem aproximado. Cada número gravado é válido e foi impresso na fonte;
    // o que foi impresso e não é CAS válido obriga um problema estrutural.
    const printed = casTokens(entry.casAsPrinted);
    const kept = casTokens(entry.cas);
    for (const cas of kept) {
      if (!isValidCas(cas))
        ctx.addIssue({
          code: "custom",
          path: ["cas"],
          message: `CAS com dígito verificador inválido ("${cas}").`,
        });
      if (!printed.includes(cas))
        ctx.addIssue({
          code: "custom",
          path: ["cas"],
          message: `CAS que não está impresso na fonte ("${cas}").`,
        });
    }
    if (printed.some((t) => !kept.includes(t)) && !entry.structuralIssues.length)
      ctx.addIssue({
        code: "custom",
        path: ["structuralIssues"],
        message: "Texto da coluna CAS não gravado exige problema estrutural.",
      });
  });
export type AnnexIEntry = z.infer<typeof annexIEntrySchema>;

const divergenceSchema = z
  .object({
    quadro: z.union([z.literal(1), z.literal(2)]),
    page: z.number().int().positive().nullable(),
    field: z.string().min(1),
    a: z.string(),
    b: z.string(),
    resolution: z.string().min(1),
  })
  .strict();
export type AnnexIDivergence = z.infer<typeof divergenceSchema>;

export const annexIFileSchema = z
  .object({
    source: z.string().min(1),
    url: z.url(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, "SHA-256 do PDF oficial."),
    importedOn: z.string().regex(ISO),
    status: z.enum(["imported", "not_imported"]),
    note: z.string().min(1),
    problems: z.array(z.string()),
    /** Como as linhas saíram do PDF e o que a conferência dupla encontrou. */
    extraction: z
      .object({
        tool: z.string().min(1),
        methods: z.array(z.string().min(1)).min(2),
        legend: z.array(z.string().min(1)),
        divergences: z.array(divergenceSchema),
      })
      .strict(),
    count: z.number().int().min(0),
    entries: z.array(annexIEntrySchema),
  })
  .strict()
  .superRefine((file, ctx) => {
    if (file.count !== file.entries.length)
      ctx.addIssue({ code: "custom", path: ["count"], message: "Contagem divergente." });
    if (file.status === "not_imported" && file.entries.length)
      ctx.addIssue({
        code: "custom",
        path: ["entries"],
        message: "Catálogo não importado não tem linhas.",
      });
    if (file.status === "not_imported" && !file.problems.length)
      ctx.addIssue({
        code: "custom",
        path: ["problems"],
        message: "Catálogo não importado diz por quê.",
      });
    if (file.status === "imported" && (!file.entries.length || file.problems.length))
      ctx.addIssue({
        code: "custom",
        path: ["status"],
        message: "Importado exige linhas e nenhum problema de arquivo.",
      });
    if (file.status === "imported" && file.sha256 !== ANNEX_I_OFFICIAL_SHA256)
      ctx.addIssue({
        code: "custom",
        path: ["sha256"],
        message: "Importado só a partir do PDF oficial (SHA-256 conferido).",
      });
    const ids = new Set(file.entries.map((e) => e.id));
    if (ids.size !== file.entries.length)
      ctx.addIssue({ code: "custom", path: ["entries"], message: "Id repetido." });
  });
export type AnnexIFile = z.infer<typeof annexIFileSchema>;

/* ------------------------------------------------------------------ montagem */

const COLUMNS = ["agent", "cas", "indicator", "moment", "value", "notes"] as const;

const extractedRowSchema = z.object({
  pages: z.array(z.number().int().positive()).min(1),
  y: z.number(),
  flags: z.array(
    z.enum([
      "continuation_across_page",
      "indicator_split_in_grid",
      "agent_cell_continues_from_previous_page",
    ]),
  ),
  agent: z.string(),
  cas: z.string(),
  indicator: z.string(),
  moment: z.string(),
  value: z.string(),
  notes: z.string(),
});
const extractedDivergenceSchema = z.object({
  row: z.number().int().nullable(),
  page: z.number().int().positive().optional(),
  field: z.string(),
  a: z.union([z.string(), z.number()]),
  b: z.union([z.string(), z.number()]),
});
/** Saída de `nr7-annex-i-extract.py` (dado derivado de PDF: validado antes de usar). */
export const annexIExtractionSchema = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  pymupdf: z.string(),
  legend: z.array(z.string()),
  problems: z.array(z.string()),
  quadros: z.object({
    "1": z.object({
      rows: z.array(extractedRowSchema),
      divergences: z.array(extractedDivergenceSchema),
    }),
    "2": z.object({
      rows: z.array(extractedRowSchema),
      divergences: z.array(extractedDivergenceSchema),
    }),
  }),
});
export type AnnexIExtraction = z.infer<typeof annexIExtractionSchema>;

/**
 * Divergência entre os métodos A e B que não é só de espaços, já examinada na imagem da página.
 * Sem uma entrada aqui, a divergência impede a importação (falha fechada).
 */
export type AnnexIDivergenceResolution = {
  quadro: AnnexIQuadro;
  page: number;
  field: string;
  a: string;
  b: string;
  resolution: string;
};

/** Observação sobre o texto impresso (palavra partida, grafia), mantido como está. */
export type AnnexITextRemark = { text: string; remark: string };

const sameIgnoringSpaces = (a: string, b: string) =>
  a.replace(/\s+/g, "") === b.replace(/\s+/g, "");

function casIssue(token: string): string {
  const broken = /^(\d{3,9})-(\d)$/.exec(token);
  if (broken) {
    const body = broken[1];
    const canonical = `${body.slice(0, -2)}-${body.slice(-2)}-${broken[2]}`;
    const hint = isValidCas(canonical)
      ? ` Os mesmos dígitos no formato canônico ("${canonical}") têm dígito verificador válido; não foi normalizado (decisão do curador).`
      : "";
    return `CAS impresso "${token}" fora do formato (falta um hífen); não gravado.${hint}`;
  }
  if (/^\d{2,7}-\d{2}-\d$/.test(token))
    return `CAS impresso "${token}" com dígito verificador inválido; não gravado nem corrigido.`;
  return `Texto "${token}" na coluna "Número CAS" não é número CAS; não gravado.`;
}

/**
 * Monta o arquivo a partir da extração. Falha fechada (`not_imported`, sem linhas) com SHA-256
 * diferente do oficial, problema da extração, quadro vazio ou divergência entre os métodos que
 * não seja só de espaços e não esteja em `resolutions`. Toda linha sai `unverified`.
 */
export function buildAnnexIFile(input: {
  extraction: AnnexIExtraction;
  source: string;
  url: string;
  importedOn: string;
  resolutions: AnnexIDivergenceResolution[];
  remarks: AnnexITextRemark[];
}): AnnexIFile {
  const { extraction, resolutions, remarks } = input;
  const problems: string[] = [...extraction.problems];
  if (extraction.sha256 !== ANNEX_I_OFFICIAL_SHA256)
    problems.push(
      `SHA-256 do PDF (${extraction.sha256}) diferente do oficial registrado (${ANNEX_I_OFFICIAL_SHA256}).`,
    );
  const legend = new Set(extraction.legend);
  if (!legend.size) problems.push("Legenda de abreviaturas do Anexo I não localizada.");
  const divergences: AnnexIDivergence[] = [];
  const entries: AnnexIEntry[] = [];

  for (const quadro of ANNEX_I_QUADROS) {
    const { rows, divergences: found } = extraction.quadros[String(quadro) as "1" | "2"];
    if (!rows.length) problems.push(`Quadro ${quadro}: nenhuma linha extraída.`);
    const resolvedRows = new Map<number, string[]>();
    for (const d of found) {
      const a = String(d.a);
      const b = String(d.b);
      const page = d.page ?? null;
      if (
        d.row !== null &&
        COLUMNS.includes(d.field as never) &&
        sameIgnoringSpaces(a, b)
      ) {
        divergences.push({
          quadro,
          page,
          field: d.field,
          a,
          b,
          resolution:
            "Só espaços: mantido o texto do método A (sequência de palavras do PDF, com a quebra da justificação).",
        });
        continue;
      }
      const match = resolutions.find(
        (r) =>
          r.quadro === quadro &&
          r.page === page &&
          r.field === d.field &&
          r.a === a &&
          r.b === b,
      );
      if (!match || d.row === null) {
        problems.push(
          `Quadro ${quadro}, página ${page ?? "?"}: métodos divergem em "${d.field}" (A: "${a}"; B: "${b}") sem resolução registrada.`,
        );
        continue;
      }
      divergences.push({
        quadro,
        page,
        field: d.field,
        a,
        b,
        resolution: match.resolution,
      });
      resolvedRows.set(d.row, [
        ...(resolvedRows.get(d.row) ?? []),
        `Divergência resolvida (${d.field}): ${match.resolution}`,
      ]);
    }

    let previous: AnnexIEntry | null = null;
    rows.forEach((row, index) => {
      const notes: string[] = [...(resolvedRows.get(index) ?? [])];
      const issues: string[] = [];
      let controlled = resolvedRows.has(index);
      let agent = row.agent;
      let casAsPrinted = row.cas || null;
      if (row.flags.includes("agent_cell_continues_from_previous_page") && !agent) {
        if (previous) {
          agent = previous.agent;
          casAsPrinted = previous.casAsPrinted;
          controlled = true;
          notes.push(
            `Substância e CAS herdados da linha anterior: a célula da substância é mesclada e atravessa a quebra da página ${row.pages[0] - 1} para a ${row.pages[0]}, que não repete o texto.`,
          );
        }
      }
      if (row.flags.includes("continuation_across_page"))
        notes.push(
          `Linha continua na página ${row.pages.slice(1).join(", ")}; o texto das duas páginas foi unido.`,
        );
      if (row.flags.includes("indicator_split_in_grid")) {
        controlled = true;
        notes.push(
          "Indicador impresso em duas células da grade, com momento, valor e observação comuns: unido num só indicador.",
        );
      }
      if (!agent) issues.push("Substância não extraída.");
      for (const [field, text] of [
        ["indicador", row.indicator],
        ["momento da coleta", row.moment],
        ["valor", row.value],
      ] as const)
        if (!text) issues.push(`Célula "${field}" vazia na extração.`);

      const printed = casTokens(casAsPrinted);
      const kept = printed.filter(isValidCas);
      for (const token of printed) if (!isValidCas(token)) issues.push(casIssue(token));
      if (!printed.length) notes.push("Sem número CAS na fonte.");

      if (row.moment) {
        const code = row.moment.split(/\s+/)[0];
        if (!legend.has(code))
          issues.push(`Momento da coleta "${row.moment}" fora da legenda do Anexo I.`);
        else if (code !== row.moment)
          notes.push(
            `Momento da coleta com texto além do código da legenda ("${row.moment}").`,
          );
      }
      for (const code of row.notes.split(/\s*,\s*/).filter((c) => c && c !== "-"))
        if (!legend.has(code))
          issues.push(
            `Código "${code}" da coluna "Observações" fora da legenda do Anexo I.`,
          );

      const text = [agent, row.indicator, row.value].join(" | ");
      for (const r of remarks) if (text.includes(r.text)) notes.push(r.remark);

      const entry: AnnexIEntry = {
        id: `q${quadro}-${String(index + 1).padStart(3, "0")}`,
        quadro,
        agent: agent || "(não extraído)",
        cas: kept.length ? kept.join(", ") : null,
        casAsPrinted,
        indicator: row.indicator || "(não extraído)",
        material: null,
        collectionMoment: row.moment || null,
        referenceValueText: row.value || "(não extraído)",
        notes: row.notes || null,
        sourcePages: row.pages,
        transcription: controlled ? "controlled" : "automatic",
        transcriptionNotes: notes,
        structuralIssues: issues,
        verification: "unverified",
        unverifiedReason: issues.length
          ? `Validação clínica pendente (médico responsável). Validação estrutural reprovada: ${issues.join(" ")}`
          : "Validação clínica pendente (médico responsável).",
        verifiedBy: null,
        verifiedOn: null,
      };
      entries.push(entry);
      previous = entry;
    });
  }

  const imported = !problems.length;
  return annexIFileSchema.parse({
    source: input.source,
    url: input.url,
    sha256: extraction.sha256,
    importedOn: input.importedOn,
    status: imported ? "imported" : "not_imported",
    note: imported
      ? "Linhas transcritas do PDF oficial (SHA-256 conferido) por extração posicional e conferidas por um segundo método. Nenhuma validada clinicamente: todas indisponíveis até a conferência registrada do médico responsável. Linha com problema estrutural fica indisponível mesmo depois dela. Valores só como texto."
      : "Catálogo não importado: a extração do PDF oficial não foi confiável (ver problemas). Nenhuma linha foi gravada nem digitada à mão; o importador falha fechado.",
    problems,
    extraction: {
      tool: `PyMuPDF ${extraction.pymupdf}`,
      methods: [
        "A: grade das bordas desenhadas no PDF + palavras posicionais (coordenadas), uma linha por célula da coluna Indicador",
        "B: detecção de tabela do PyMuPDF (find_tables) + texto por caixa (get_textbox)",
      ],
      legend: extraction.legend,
      divergences,
    },
    count: imported ? entries.length : 0,
    entries: imported ? entries : [],
  });
}
