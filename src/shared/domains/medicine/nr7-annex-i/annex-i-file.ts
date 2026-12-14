import { z } from "zod";

/**
 * Anexo I da NR-7, Quadros 1 e 2 (NOB-110, F6c2, lacuna 7; desenho 08 §8.4). Formato do arquivo
 * `annex-i.json` gerado por `scripts/medicine/import-nr7-annex-i.ts` a partir do PDF oficial, e a
 * extração pura usada pelo importador e pelos testes. Nada é digitado à mão nem completado.
 *
 * Regras (D7.1 a D7.5, padrões conservadores):
 * - toda linha nasce `unverified` e só vira `verified` com conferência humana registrada no
 *   próprio arquivo (quem e quando). Linha `unverified` não é selecionável;
 * - valores de referência ficam só como TEXTO verbatim da norma, para exibição; nunca são
 *   comparados com resultado;
 * - nenhuma sugestão automática, nenhum mapeamento para as Tabelas 24/27 do eSocial e nenhuma
 *   tolerância de ±45 dias;
 * - extração ambígua não grava linha: o importador falha fechado (`status: "not_imported"`), com
 *   os problemas encontrados, em vez de gravar texto partido.
 */
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const ANNEX_I_QUADROS = [1, 2] as const;
export type AnnexIQuadro = (typeof ANNEX_I_QUADROS)[number];

export const annexIEntrySchema = z
  .object({
    id: z.string().regex(/^q[12]-\d{3}$/, "Id da linha: q1-001 ou q2-001."),
    quadro: z.union([z.literal(1), z.literal(2)]),
    agent: z.string().trim().min(1),
    cas: z.string().nullable(),
    indicator: z.string().trim().min(1),
    material: z.string().nullable(),
    collectionMoment: z.string().nullable(),
    /** Texto verbatim da norma, só para exibição (D7.3). */
    referenceValueText: z.string().trim().min(1),
    notes: z.string().nullable(),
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
  });
export type AnnexIEntry = z.infer<typeof annexIEntrySchema>;

export const annexIFileSchema = z
  .object({
    source: z.string().min(1),
    url: z.url(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, "SHA-256 do PDF oficial."),
    importedOn: z.string().regex(ISO),
    status: z.enum(["imported", "not_imported"]),
    note: z.string().min(1),
    problems: z.array(z.string()),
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
    if (file.status === "imported" && !file.entries.length)
      ctx.addIssue({
        code: "custom",
        path: ["entries"],
        message: "Importado sem linhas.",
      });
    const ids = new Set(file.entries.map((e) => e.id));
    if (ids.size !== file.entries.length)
      ctx.addIssue({ code: "custom", path: ["entries"], message: "Id repetido." });
  });
export type AnnexIFile = z.infer<typeof annexIFileSchema>;

/** Número CAS com o dígito verificador conferido (formato NNNNNNN-NN-N). */
export function isValidCas(cas: string): boolean {
  const match = /^(\d{2,7})-(\d{2})-(\d)$/.exec(cas);
  if (!match) return false;
  const digits = (match[1] + match[2]).split("").reverse();
  const sum = digits.reduce((acc, d, i) => acc + Number(d) * (i + 1), 0);
  return sum % 10 === Number(match[3]);
}

const CAS_SHAPE = /\b\d{2,7}-\d{2}-\d\b/g;
/** Número com um hífen só, que parece CAS partido pela extração (ex.: "1234-5"). */
const BROKEN_CAS = /(?<![\d-])\d{3,9}-\d(?![\d-])/g;

const SECTIONS: { quadro: AnnexIQuadro; start: RegExp; end: RegExp }[] = [
  {
    quadro: 1,
    start: /QUADRO 1 - Indicadores Biol[óo]gicos de Exposi[çc][ãa]o Excessiva/,
    end: /^\s*\*S[ãa]o indicadores de exposi[çc][ãa]o excessiva/,
  },
  {
    quadro: 2,
    start:
      /QUADRO 2 - Indicadores Biol[óo]gicos de Exposi[çc][ãa]o com Significado Cl[íi]nico/,
    end: /^\s*\(\*\) Indicadores biol[óo]gicos com significado cl[íi]nico/,
  },
];

/** Códigos da legenda "Abreviaturas" do próprio Anexo I (ex.: momentos da coleta). */
export function extractLegendCodes(lines: string[]): Set<string> {
  const start = lines.findIndex((l) => /^\s*Abreviaturas\s*$/.test(l));
  const codes = new Set<string>();
  if (start < 0) return codes;
  for (const line of lines.slice(start + 1)) {
    if (/ANEXO II/.test(line)) break;
    const match = /^\s*([A-Za-z0-9/-]+)\s+-\s+\S/.exec(line);
    if (match) codes.add(match[1]);
  }
  return codes;
}

type Column = "agent" | "cas" | "indicator" | "moment" | "value" | "notes";
const HEADER_WORDS: [Column, RegExp][] = [
  ["agent", /Subst[âa]ncia/],
  ["cas", /N[úu]mero/],
  ["indicator", /Indicador/],
  ["moment", /Momento|Coleta/],
  ["value", /Valor/],
  ["notes", /Observa[çc][õo]es/],
];

export type AnnexIExtraction = {
  entries: AnnexIEntry[];
  /** Problemas estruturais: com qualquer um, nada é gravado (falha fechada). */
  problems: string[];
};

const clean = (parts: string[]) => parts.join(" ").replace(/\s+/g, " ").trim();

/**
 * Extrai os Quadros 1 e 2 do texto do PDF (saída de `pdftotext -table`). Cada agente é ancorado
 * no número CAS da linha; o bloco de um agente vai do meio do caminho até o CAS anterior ao meio
 * do caminho até o próximo, e cada coluna é recortada pela posição do cabeçalho. Problemas
 * estruturais (quadro ou cabeçalho não localizado, CAS partido ou com dígito verificador errado,
 * quadro sem âncora) impedem a gravação. Toda linha sai `unverified`.
 */
export function extractAnnexI(text: string): AnnexIExtraction {
  const lines = text.replace(/\r/g, "").split("\n");
  const legend = extractLegendCodes(lines);
  const problems: string[] = [];
  const entries: AnnexIEntry[] = [];
  if (!legend.size) problems.push("Legenda de abreviaturas do Anexo I não localizada.");
  for (const section of SECTIONS) {
    const label = `Quadro ${section.quadro}`;
    const start = lines.findIndex((l) => section.start.test(l));
    if (start < 0) {
      problems.push(`${label} não localizado no texto.`);
      continue;
    }
    const endOffset = lines.slice(start + 1).findIndex((l) => section.end.test(l));
    const end = endOffset < 0 ? lines.length : start + 1 + endOffset;
    const headerOffset = lines
      .slice(start, end)
      .findIndex((l) => /Subst[âa]ncia/.test(l));
    if (headerOffset < 0) {
      problems.push(`${label}: cabeçalho não localizado.`);
      continue;
    }
    const header = lines[start + headerOffset];
    // O cabeçalho pode ocupar duas linhas ("Número" / "CAS", "Momento" / "da Coleta").
    const headerLines = [header, lines[start + headerOffset + 1] ?? ""];
    const positions = HEADER_WORDS.map(([column, word]) => {
      const at = headerLines.map((l) => l.search(word)).find((i) => i >= 0);
      return { column, at: at ?? -1 };
    });
    const missing = positions.filter((p) => p.at < 0).map((p) => p.column);
    if (missing.length) {
      problems.push(
        `${label}: colunas não localizadas no cabeçalho (${missing.join(", ")}).`,
      );
      continue;
    }
    const cols = positions.sort((a, b) => a.at - b.at);
    const body = lines.slice(start + headerOffset + 2, end);
    const bodyText = body.join("\n");
    for (const broken of bodyText.match(BROKEN_CAS) ?? [])
      problems.push(`${label}: número CAS partido na extração ("${broken}").`);
    const anchors: { line: number; cas: string[] }[] = [];
    body.forEach((line, i) => {
      const found = line.match(CAS_SHAPE);
      if (found) anchors.push({ line: i, cas: found });
    });
    for (const anchor of anchors)
      for (const cas of anchor.cas)
        if (!isValidCas(cas))
          problems.push(
            `${label}: número CAS com dígito verificador inválido ("${cas}").`,
          );
    if (!anchors.length) {
      problems.push(`${label}: nenhum agente com número CAS localizado.`);
      continue;
    }
    anchors.forEach((anchor, k) => {
      const from = k === 0 ? 0 : Math.ceil((anchors[k - 1].line + anchor.line) / 2);
      const to =
        k === anchors.length - 1
          ? body.length
          : Math.ceil((anchor.line + anchors[k + 1].line) / 2);
      const slice = (column: Column) => {
        const idx = cols.findIndex((c) => c.column === column);
        const a = cols[idx].at;
        const b = idx + 1 < cols.length ? cols[idx + 1].at : undefined;
        return clean(body.slice(from, to).map((l) => l.slice(a, b)));
      };
      const moment = slice("moment");
      const reasons = ["linha extraída automaticamente do PDF, sem conferência humana"];
      if (moment && !moment.split(/[\s,]+/).every((t) => legend.has(t)))
        reasons.push(`momento da coleta fora da legenda ("${moment}")`);
      if (/\bou\b/.test(slice("indicator")))
        reasons.push("mais de um indicador alternativo no mesmo agente");
      entries.push({
        id: `q${section.quadro}-${String(entries.filter((e) => e.quadro === section.quadro).length + 1).padStart(3, "0")}`,
        quadro: section.quadro,
        agent: slice("agent") || "(não extraído)",
        cas: anchor.cas.join(", "),
        indicator: slice("indicator") || "(não extraído)",
        material: null,
        collectionMoment: moment || null,
        referenceValueText: slice("value") || "(não extraído)",
        notes: slice("notes") || null,
        verification: "unverified",
        unverifiedReason: reasons.join("; "),
        verifiedBy: null,
        verifiedOn: null,
      });
    });
  }
  return { entries: problems.length ? [] : entries, problems };
}
