/**
 * NOB-110 (F6c2, lacuna 7; curadoria no doc 11): catálogo dos Quadros 1 e 2 do Anexo I da NR-7.
 * Arquivo com fonte e SHA-256 oficial; transcrição, validação estrutural, validação clínica e
 * disponibilidade separadas; nenhuma linha validada sem conferência registrada; linha não validada
 * ou com problema estrutural nunca é selecionável; montagem falha fechada; nenhum código compara
 * o valor de referência com resultado; nenhuma automação clínica lê o catálogo. Textos das
 * extrações de teste são fictícios.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import annexIJson from "@/shared/domains/medicine/nr7-annex-i/annex-i.json";
import {
  ANNEX_I_OFFICIAL_SHA256,
  annexIEntrySchema,
  annexIFileSchema,
  buildAnnexIFile,
  isValidCas,
  type AnnexIExtraction,
} from "@/shared/domains/medicine/nr7-annex-i/annex-i-file";
import {
  ANNEX_I_SOURCE,
  annexISearchSchema,
  getAnnexIEntry,
  isSelectableAnnexIEntry,
  searchAnnexI,
} from "@/shared/domains/medicine/nr7-annex-i";

const entry = {
  id: "q1-001",
  quadro: 1,
  agent: "Substância Fictícia A",
  cas: "7732-18-5",
  casAsPrinted: "7732-18-5",
  indicator: "Indicador fictício na urina",
  material: null,
  collectionMoment: "FJ",
  referenceValueText: "10 unidades fictícias",
  notes: null,
  sourcePages: [8],
  transcription: "automatic",
  transcriptionNotes: [],
  structuralIssues: [],
  verification: "unverified",
  unverifiedReason: "Validação clínica pendente.",
  verifiedBy: null,
  verifiedOn: null,
};

type Row = AnnexIExtraction["quadros"]["1"]["rows"][number];
const row = (over: Partial<Row>): Row => ({
  pages: [8],
  y: 100,
  flags: [],
  agent: "Fictícia A",
  cas: "7732-18-5",
  indicator: "Fictício na urina",
  moment: "FJ",
  value: "10 u/L",
  notes: "NE",
  ...over,
});
const extraction = (over: Partial<AnnexIExtraction> = {}): AnnexIExtraction => ({
  sha256: ANNEX_I_OFFICIAL_SHA256,
  pymupdf: "0.0",
  legend: ["AJ", "FJ", "NE", "EPNE"],
  problems: [],
  quadros: {
    "1": {
      rows: [row({}), row({ agent: "Fictícia B", cas: "64-17-5" })],
      divergences: [],
    },
    "2": { rows: [row({ agent: "Fictícia C", cas: "", notes: "-" })], divergences: [] },
  },
  ...over,
});
const build = (ext: AnnexIExtraction, resolutions = []) =>
  buildAnnexIFile({
    extraction: ext,
    source: "fonte fictícia",
    url: "https://www.gov.br/exemplo.pdf",
    importedOn: "2026-12-17",
    resolutions,
    remarks: [],
  });

describe("F6c2 · Anexo I da NR-7 (lacuna 7)", () => {
  it("arquivo commitado: PDF oficial, 56 + 6 linhas, nenhuma validada nem selecionável", () => {
    const file = annexIFileSchema.parse(annexIJson);
    expect(file.sha256).toBe(ANNEX_I_OFFICIAL_SHA256);
    expect(file.url).toMatch(/^https:\/\/www\.gov\.br\//);
    expect(file.status).toBe("imported");
    expect(file.problems).toEqual([]);
    expect(file.entries.filter((e) => e.quadro === 1)).toHaveLength(56);
    expect(file.entries.filter((e) => e.quadro === 2)).toHaveLength(6);
    expect(file.count).toBe(62);
    expect(file.entries.every((e) => e.verification === "unverified")).toBe(true);
    expect(file.entries.some((e) => isSelectableAnnexIEntry(e))).toBe(false);
    // Nenhum valor clínico normalizado: material não existe como coluna na norma.
    expect(file.entries.every((e) => e.material === null)).toBe(true);
    // CAS: só os impressos e válidos; o resto barra a linha na validação estrutural.
    for (const e of file.entries)
      for (const cas of (e.cas ?? "").split(", ").filter(Boolean)) {
        expect(isValidCas(cas)).toBe(true);
        expect(e.casAsPrinted).toContain(cas);
      }
    expect(
      file.entries.filter((e) => e.structuralIssues.length).map((e) => e.id),
    ).toEqual(["q1-008", "q1-010", "q1-029", "q1-056", "q2-003"]);
    expect(file.extraction.divergences).toHaveLength(3);
    expect(ANNEX_I_SOURCE).toMatchObject({ sha256: file.sha256, count: file.count });
  });

  it("schema: validação clínica exige quem e quando e nunca vale com problema estrutural", () => {
    expect(annexIEntrySchema.safeParse(entry).success).toBe(true);
    const verified = {
      ...entry,
      verification: "verified",
      verifiedBy: "Conferente Fictício",
      verifiedOn: "2026-12-17",
    };
    expect(annexIEntrySchema.safeParse(verified).success).toBe(true);
    expect(annexIEntrySchema.safeParse({ ...verified, verifiedBy: null }).success).toBe(
      false,
    );
    expect(
      annexIEntrySchema.safeParse({ ...verified, structuralIssues: ["CAS inválido"] })
        .success,
    ).toBe(false);
    expect(
      annexIEntrySchema.safeParse({ ...entry, unverifiedReason: null }).success,
    ).toBe(false);
    expect(annexIEntrySchema.safeParse({ ...entry, id: "q2-001" }).success).toBe(false);
    expect(
      annexIEntrySchema.safeParse({ ...entry, transcription: "controlled" }).success,
    ).toBe(false);
  });

  it("schema: CAS nunca inventado, aproximado ou com dígito errado", () => {
    // Gravado sem estar impresso.
    expect(
      annexIEntrySchema.safeParse({ ...entry, casAsPrinted: "64-17-5", cas: "7732-18-5" })
        .success,
    ).toBe(false);
    // Dígito verificador errado.
    expect(
      annexIEntrySchema.safeParse({ ...entry, cas: "64-17-6", casAsPrinted: "64-17-6" })
        .success,
    ).toBe(false);
    // Impresso e não gravado exige problema estrutural.
    expect(
      annexIEntrySchema.safeParse({ ...entry, cas: null, casAsPrinted: "77321-5" })
        .success,
    ).toBe(false);
    expect(
      annexIEntrySchema.safeParse({
        ...entry,
        cas: null,
        casAsPrinted: "77321-5",
        structuralIssues: ['CAS impresso "77321-5" fora do formato'],
      }).success,
    ).toBe(true);
  });

  it("disponibilidade: só validada clinicamente e sem problema estrutural", () => {
    expect(
      isSelectableAnnexIEntry({ verification: "unverified", structuralIssues: [] }),
    ).toBe(false);
    expect(
      isSelectableAnnexIEntry({ verification: "verified", structuralIssues: ["x"] }),
    ).toBe(false);
    expect(
      isSelectableAnnexIEntry({ verification: "verified", structuralIssues: [] }),
    ).toBe(true);
  });

  it("CAS: formato e dígito verificador", () => {
    expect(isValidCas("7732-18-5")).toBe(true);
    expect(isValidCas("64-17-5")).toBe(true);
    expect(isValidCas("64-17-6")).toBe(false);
    expect(isValidCas("6417-5")).toBe(false);
  });

  it("montagem limpa: uma linha por indicador, todas não validadas, valor como texto", () => {
    const file = build(extraction());
    expect(file.status).toBe("imported");
    expect(file.entries.map((e) => [e.id, e.cas, e.collectionMoment])).toEqual([
      ["q1-001", "7732-18-5", "FJ"],
      ["q1-002", "64-17-5", "FJ"],
      ["q2-001", null, "FJ"],
    ]);
    expect(file.entries.every((e) => e.verification === "unverified")).toBe(true);
    expect(file.entries.every((e) => e.structuralIssues.length === 0)).toBe(true);
    expect(file.entries[0].referenceValueText).toBe("10 u/L");
    expect(file.entries[2].transcriptionNotes).toContain("Sem número CAS na fonte.");
  });

  it("montagem: CAS partido, dígito errado e código fora da legenda barram só a linha", () => {
    const file = build(
      extraction({
        quadros: {
          "1": {
            rows: [
              row({ cas: "77321-5 64-17-5" }),
              row({ agent: "Fictícia E", cas: "64-17-6" }),
              row({ agent: "Fictícia F", notes: "EPNE, XNE" }),
              row({ agent: "Fictícia G", moment: "ZZ" }),
            ],
            divergences: [],
          },
          "2": { rows: [row({})], divergences: [] },
        },
      }),
    );
    expect(file.status).toBe("imported");
    const [broken, wrongDigit, legend, moment] = file.entries;
    expect(broken.cas).toBe("64-17-5");
    expect(broken.structuralIssues.join(" ")).toMatch(/"77321-5" fora do formato/);
    expect(wrongDigit.cas).toBeNull();
    expect(wrongDigit.structuralIssues.join(" ")).toMatch(/dígito verificador inválido/);
    expect(legend.structuralIssues.join(" ")).toMatch(/"XNE".*fora da legenda/);
    expect(moment.structuralIssues.join(" ")).toMatch(/"ZZ" fora da legenda/);
    expect(file.entries.slice(0, 4).every((e) => !isSelectableAnnexIEntry(e))).toBe(true);
  });

  it("montagem: célula da substância que atravessa a página é herdada e marcada", () => {
    const file = build(
      extraction({
        quadros: {
          "1": { rows: [row({})], divergences: [] },
          "2": {
            rows: [
              row({ agent: "Fictícia C", cas: "", pages: [12, 13] }),
              row({
                agent: "",
                cas: "",
                pages: [13],
                flags: ["agent_cell_continues_from_previous_page"],
              }),
            ],
            divergences: [],
          },
        },
      }),
    );
    const inherited = file.entries.find((e) => e.id === "q2-002")!;
    expect(inherited.agent).toBe("Fictícia C");
    expect(inherited.transcription).toBe("controlled");
    expect(inherited.transcriptionNotes.join(" ")).toMatch(/página 12 para a 13/);
  });

  it("falha fechada: SHA-256 diferente, problema de extração ou divergência sem resolução", () => {
    const wrongPdf = build(extraction({ sha256: "b".repeat(64) }));
    expect(wrongPdf.status).toBe("not_imported");
    expect(wrongPdf.entries).toEqual([]);
    expect(wrongPdf.problems.join(" ")).toMatch(/SHA-256 do PDF/);

    const lostWords = build(
      extraction({ problems: ["A: página 8: 2 palavra(s) fora."] }),
    );
    expect(lostWords.status).toBe("not_imported");
    expect(lostWords.entries).toEqual([]);

    const divergent = extraction();
    divergent.quadros["1"].divergences = [
      { row: 0, page: 8, field: "value", a: "10 u/L", b: "16 u/L" },
    ];
    const unresolved = build(divergent);
    expect(unresolved.status).toBe("not_imported");
    expect(unresolved.problems.join(" ")).toMatch(/divergem em "value"/);

    // Divergência só de espaços é registrada e não impede a importação.
    const spaces = extraction();
    spaces.quadros["1"].divergences = [
      {
        row: 0,
        page: 8,
        field: "indicator",
        a: "Fictício na urina",
        b: "Fictícionaurina",
      },
    ];
    const ok = build(spaces);
    expect(ok.status).toBe("imported");
    expect(ok.extraction.divergences).toHaveLength(1);
  });

  it("busca e detalhe só leem o arquivo; quadro inválido é recusado", () => {
    expect(annexISearchSchema.safeParse({ quadro: "3" }).success).toBe(false);
    expect(annexISearchSchema.parse({ quadro: "2" })).toMatchObject({ quadro: 2 });
    const all = searchAnnexI({}, { pageSize: 100 });
    expect(all.total).toBe(ANNEX_I_SOURCE.count);
    expect(all.rows.every((r) => r.selectable === false)).toBe(true);
    expect(searchAnnexI({ q: "71-43-2" }).rows.map((r) => r.agent)).toEqual([
      "Benzeno",
      "Benzeno",
    ]);
    expect(getAnnexIEntry("q2-001")?.selectable).toBe(false);
    expect(getAnnexIEntry("q9-999")).toBeNull();
  });

  const sourceFiles = () => {
    const root = join(process.cwd(), "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== "__tests__") walk(path);
        } else if (/\.(ts|tsx)$/.test(name)) files.push(path);
      }
    };
    walk(root);
    return files.map((path) => ({
      path: relative(process.cwd(), path).split(sep).join("/"),
      lines: readFileSync(path, "utf8").split("\n"),
    }));
  };

  it("guarda estática: nenhum código compara o valor de referência com resultado", () => {
    const offenders: string[] = [];
    for (const { path, lines } of sourceFiles())
      lines.forEach((line, i) => {
        if (!line.includes("referenceValueText")) return;
        if (
          /\s[<>]=?\s|parseFloat|parseInt|Number\(|localeCompare|===|!==|\.match\(/.test(
            line,
          )
        )
          offenders.push(`${path}:${i + 1}`);
      });
    expect(offenders).toEqual([]);
  });

  it("guarda estática: nenhuma automação clínica lê o catálogo (só a consulta)", () => {
    // Só o núcleo de consulta importa o domínio; só a action e a REST de consulta importam o núcleo.
    const importers = (pattern: RegExp) =>
      sourceFiles()
        .filter(({ lines }) =>
          lines.some((l) => /\bfrom\s+["']/.test(l) && pattern.test(l)),
        )
        .map(({ path }) => path)
        .sort();
    expect(
      importers(/medicine\/nr7-annex-i(\/|["'])/).filter(
        (p) => !p.startsWith("src/shared/domains/medicine/nr7-annex-i"),
      ),
    ).toEqual(["src/shared/server/medicine/annex-i-core.ts"]);
    expect(importers(/medicine\/annex-i-core["']/)).toEqual([
      "src/app/api/v1/medicine/annex-i/[id]/route.ts",
      "src/app/api/v1/medicine/annex-i/route.ts",
      "src/shared/server/actions/medicine/annex-i.ts",
    ]);
  });
});
