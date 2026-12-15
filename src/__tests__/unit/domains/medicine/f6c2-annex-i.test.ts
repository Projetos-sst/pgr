/**
 * NOB-110 (F6c2, lacuna 7): catálogo dos Quadros 1 e 2 do Anexo I da NR-7, só estrutura (a 0123
 * depende da curadoria D7.1). Arquivo com fonte e SHA-256; nenhuma linha conferida sem
 * conferência registrada; linha não conferida não é selecionável; extração ambígua falha fechada;
 * nenhum código compara o valor de referência com resultado. Textos de extração fictícios.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import annexIJson from "@/shared/domains/medicine/nr7-annex-i/annex-i.json";
import {
  annexIEntrySchema,
  annexIFileSchema,
  extractAnnexI,
  isValidCas,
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
  indicator: "Indicador fictício na urina",
  material: null,
  collectionMoment: "FJ",
  referenceValueText: "10 unidades fictícias",
  notes: null,
  verification: "unverified",
  unverifiedReason: "linha extraída automaticamente",
  verifiedBy: null,
  verifiedOn: null,
};

const legend = [
  "Abreviaturas",
  "FJ - Final de jornada fictícia",
  "NE - Não específico",
  "ANEXO II",
];
const quadro1 = (rows: string[]) => [
  "  QUADRO 1 - Indicadores Biológicos de Exposição Excessiva (IBE/EE)*",
  "Substância      Número CAS    Indicador(es)        Momento    Valor do     Observações",
  "                                                   da Coleta  IBE/EE",
  ...rows,
  "*São indicadores de exposição excessiva (EE) aqueles que não têm caráter diagnóstico",
];
const quadro2 = [
  "  QUADRO 2 - Indicadores Biológicos de Exposição com Significado Clínico (IBE/SC)*",
  "Substância      Número CAS    Indicador            Momento    Valor do     Observações",
  "                                                   Coleta     IBE/SC",
  "Fictícia C      64-17-5       Fictício no sangue   FJ         5 u/L        NE",
  "(*) Indicadores biológicos com significado clínico (SC) evidenciam disfunções",
];

describe("F6c2 · Anexo I da NR-7 (lacuna 7)", () => {
  it("arquivo commitado: fonte, URL, SHA-256 e contagem; sem importação confiável, vazio com nota", () => {
    const file = annexIFileSchema.parse(annexIJson);
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(file.url).toMatch(/^https:\/\/www\.gov\.br\//);
    expect(file.count).toBe(file.entries.length);
    if (file.status === "not_imported") {
      expect(file.entries).toEqual([]);
      expect(file.problems.length).toBeGreaterThan(0);
      expect(file.note).toMatch(/não importado/i);
    }
    // Nenhuma linha conferida sem conferência registrada (quem e quando).
    for (const e of file.entries)
      if (e.verification === "verified") {
        expect(e.verifiedBy).toBeTruthy();
        expect(e.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    expect(ANNEX_I_SOURCE).toMatchObject({ sha256: file.sha256, count: file.count });
  });

  it("schema: conferida exige quem e quando; não conferida diz o motivo", () => {
    expect(annexIEntrySchema.safeParse(entry).success).toBe(true);
    expect(
      annexIEntrySchema.safeParse({
        ...entry,
        verification: "verified",
        unverifiedReason: null,
      }).success,
    ).toBe(false);
    expect(
      annexIEntrySchema.safeParse({
        ...entry,
        verification: "verified",
        verifiedBy: "Conferente Fictício",
        verifiedOn: "2026-12-14",
      }).success,
    ).toBe(true);
    expect(
      annexIEntrySchema.safeParse({ ...entry, unverifiedReason: null }).success,
    ).toBe(false);
    expect(annexIEntrySchema.safeParse({ ...entry, id: "q2-001" }).success).toBe(false);
    // Arquivo não importado não pode ter linhas.
    expect(
      annexIFileSchema.safeParse({
        source: "x",
        url: "https://www.gov.br/x.pdf",
        sha256: "a".repeat(64),
        importedOn: "2026-12-14",
        status: "not_imported",
        note: "x",
        problems: ["x"],
        count: 1,
        entries: [entry],
      }).success,
    ).toBe(false);
  });

  it("linha não conferida não é selecionável", () => {
    expect(isSelectableAnnexIEntry({ verification: "unverified" })).toBe(false);
    expect(isSelectableAnnexIEntry({ verification: "verified" })).toBe(true);
  });

  it("CAS: formato e dígito verificador", () => {
    expect(isValidCas("7732-18-5")).toBe(true);
    expect(isValidCas("64-17-5")).toBe(true);
    expect(isValidCas("64-17-6")).toBe(false);
    expect(isValidCas("6417-5")).toBe(false);
  });

  it("extração limpa: uma linha por CAS, todas não conferidas, valor como texto", () => {
    const text = [
      ...quadro1([
        "Fictícia A      7732-18-5     Fictício na urina    FJ         10 u/L       NE",
        "",
        "Fictícia B      64-17-5       Outro fictício ou    FJ         20 u/L       -",
      ]),
      ...quadro2,
      ...legend,
    ].join("\n");
    const { entries, problems } = extractAnnexI(text);
    expect(problems).toEqual([]);
    expect(entries.map((e) => [e.id, e.cas, e.collectionMoment])).toEqual([
      ["q1-001", "7732-18-5", "FJ"],
      ["q1-002", "64-17-5", "FJ"],
      ["q2-001", "64-17-5", "FJ"],
    ]);
    expect(entries.every((e) => e.verification === "unverified")).toBe(true);
    expect(entries[0].referenceValueText).toBe("10 u/L");
    expect(entries[1].unverifiedReason).toMatch(/mais de um indicador/);
  });

  it("extração ambígua falha fechada: CAS partido, dígito errado ou quadro ausente", () => {
    const broken = extractAnnexI(
      [
        ...quadro1([
          "Fictícia A      7732-18-5     Fictício na urina    FJ         10 u/L       NE",
          "Fictícia D      58484-9       Partido na urina     FJ         5 u/L        NE",
          "Fictícia E      64-17-6       Errado na urina      FJ         5 u/L        NE",
        ]),
        ...quadro2,
        ...legend,
      ].join("\n"),
    );
    expect(broken.entries).toEqual([]);
    expect(broken.problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/CAS partido.*58484-9/),
        expect.stringMatching(/dígito verificador.*64-17-6/),
      ]),
    );
    const missing = extractAnnexI([...quadro2, ...legend].join("\n"));
    expect(missing.entries).toEqual([]);
    expect(missing.problems).toContain("Quadro 1 não localizado no texto.");
  });

  it("busca e detalhe só leem o arquivo; quadro inválido é recusado", () => {
    expect(annexISearchSchema.safeParse({ quadro: "3" }).success).toBe(false);
    expect(annexISearchSchema.parse({ quadro: "2" })).toMatchObject({ quadro: 2 });
    const all = searchAnnexI({});
    expect(all.total).toBe(ANNEX_I_SOURCE.count);
    expect(all.rows.every((r) => r.selectable === (r.verification === "verified"))).toBe(
      true,
    );
    expect(getAnnexIEntry("q9-999")).toBeNull();
  });

  it("guarda estática: nenhum código compara o valor de referência com resultado", () => {
    const root = join(process.cwd(), "src");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== "__tests__") walk(path);
          continue;
        }
        if (!/\.(ts|tsx)$/.test(name)) continue;
        readFileSync(path, "utf8")
          .split("\n")
          .forEach((line, i) => {
            if (!line.includes("referenceValueText")) return;
            if (
              /\s[<>]=?\s|parseFloat|parseInt|Number\(|localeCompare|===|!==|\.match\(/.test(
                line,
              )
            )
              offenders.push(`${path}:${i + 1}`);
          });
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
