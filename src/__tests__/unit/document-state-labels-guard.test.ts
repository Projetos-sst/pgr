/**
 * Teste-guarda dos rótulos de estado de documento (F8 · P6, §7.4). Os rótulos vivem só em
 * `src/shared/domains/documents/lifecycle.ts`; nenhuma tela escreve um rótulo de estado solto.
 *
 * Dois níveis:
 * - em todo `src/app/**`, os rótulos que só existem como estado de documento ("Aguardando
 *   assinatura", "Substituído", "Vigente"…) não aparecem fora do mapeamento — salvo a lista
 *   `PENDING_ADOPTION`, com o motivo de cada tela (Medicina = M3; as outras fora do escopo da P6);
 * - nas áreas já adotadas (PGR, OS, EPI, assinaturas, GED, controle de formulário, hub e `_ui`),
 *   nem os rótulos genéricos ("Rascunho", "Assinado", "Disponível", "Pendente", "Válido"…).
 *
 * Conta string literal (`"Vigente"`, `'Vigente'`, `` `Vigente · `` ) e texto JSX (`>Vigente<` ou a
 * linha só com o rótulo); comentários não contam. Uma entrada da lista que deixou de casar falha
 * o teste, para a lista só encolher.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = join(__dirname, "..", "..", "..");
const APP = join(ROOT, "src", "app");

/** Rótulos que só existem como estado de documento (§7.2 e os que o §7 aposentou). */
const DOCUMENT_ONLY_LABELS = [
  "Em conferência",
  "Aguardando aprovação",
  "Aguardando assinatura",
  "Substituído",
  "Substituída",
  "Vigente",
  "Controlado",
  "Assinado e Publicado",
] as const;

/** Rótulos genéricos: só proibidos nas áreas já adotadas, onde o estado vem do `lifecycle.ts`. */
const GENERIC_LABELS = [
  "Rascunho",
  "Prévia",
  "Assinado",
  "Assinada",
  "Disponível",
  "Entregue",
  "Histórico",
  "Válido",
  "A vencer",
  "Vencido",
  "Sem validade",
  "Pendente",
  "Publicado",
  "Publicada",
  "Arquivado",
  "Arquivada",
  "Cancelado",
  "Cancelada",
  "Expirado",
  "Expirada",
  "Enviada",
  "Em elaboração",
] as const;

/** Áreas adotadas na P6 (caminho relativo a `src/app`, com `/`). */
const ADOPTED = [
  "(protected)/_ui/",
  "(protected)/pgr/",
  "(protected)/service-orders/",
  "(protected)/employees/[id]/_components/delivery-signature.tsx",
  "(protected)/employees/[id]/_components/epi-record-table.tsx",
  "(protected)/signatures/",
  "(protected)/safety-inspections/_components/signature-panel.tsx",
  "(protected)/documents/",
  "(protected)/form-controls/",
  "(protected)/companies/[id]/(hub)/",
];

/** Telas ainda com rótulo de documento próprio, cada uma com o motivo. */
const PENDING_ADOPTION: Record<string, { labels: string[]; reason: string }> = {
  "(protected)/health-exams/[id]/aso/page.tsx": {
    labels: ["Vigente", "Substituído"],
    reason: "Medicina (ASO): M3, com validação dos textos clínicos (D-5).",
  },
  "(protected)/companies/[id]/pcmso/page.tsx": {
    labels: ["Vigente", "Substituído"],
    reason: "Medicina (PCMSO): M3.",
  },
  "(protected)/companies/[id]/exam-plan/page.tsx": {
    labels: ["Substituído"],
    reason: "Medicina (plano de exames): M3.",
  },
  "(protected)/risks/[id]/assessments/page.tsx": {
    labels: ["Vigente"],
    reason: "Avaliação de risco: fora das áreas da P6.",
  },
  "(protected)/risks/[id]/ergonomic-evaluations/page.tsx": {
    labels: ["Vigente"],
    reason: "Avaliação ergonômica: fora das áreas da P6.",
  },
  "(protected)/training-catalog/page.tsx": {
    labels: ["Vigente"],
    reason:
      "Catálogo de treinamentos: 'Vigente' = item ativo, não documento; fora da P6.",
  },
  "(protected)/training-catalog/_components/training-catalog-form.tsx": {
    labels: ["Vigente"],
    reason:
      "Catálogo de treinamentos: 'Vigente' = item ativo, não documento; fora da P6.",
  },
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__") walk(path, out);
    } else if (/\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Remove comentários de bloco, de JSX e de linha (sem tocar em `://` de URL). */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function usesLabel(source: string, label: string): boolean {
  const l = escape(label);
  return new RegExp(
    `(["'\`])${l}(\\1| ·)|>\\s*${l}\\s*(<|·)|^\\s*${l}\\s*(·.*)?$`,
    "m",
  ).test(source);
}

const files = walk(APP).map((path) => ({
  rel: relative(APP, path).split(sep).join("/"),
  source: stripComments(readFileSync(path, "utf8")),
}));

const adopted = (rel: string) => ADOPTED.some((prefix) => rel.startsWith(prefix));

describe("teste-guarda de rótulos de estado de documento", () => {
  it("varre as telas", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.rel === "(protected)/pgr/page.tsx")).toBe(true);
  });

  it("nenhuma tela usa rótulo de documento fora do mapeamento (salvo a lista com motivo)", () => {
    const loose = files.flatMap(({ rel, source }) =>
      DOCUMENT_ONLY_LABELS.filter(
        (label) =>
          usesLabel(source, label) && !PENDING_ADOPTION[rel]?.labels.includes(label),
      ).map((label) => `${rel}: "${label}"`),
    );
    expect(loose).toEqual([]);
  });

  it("as áreas adotadas não escrevem nenhum rótulo de estado à mão", () => {
    const adoptedFiles = files.filter(({ rel }) => adopted(rel));
    expect(adoptedFiles.length).toBeGreaterThan(30);
    const loose = adoptedFiles.flatMap(({ rel, source }) =>
      [...DOCUMENT_ONLY_LABELS, ...GENERIC_LABELS]
        .filter((label) => usesLabel(source, label))
        .map((label) => `${rel}: "${label}"`),
    );
    expect(loose).toEqual([]);
  });

  it("a lista de pendentes só encolhe: cada entrada ainda casa e não é área adotada", () => {
    for (const [rel, { labels }] of Object.entries(PENDING_ADOPTION)) {
      const file = files.find((f) => f.rel === rel);
      expect(file).toBeDefined();
      expect(adopted(rel)).toBe(false);
      for (const label of labels)
        expect([rel, label, usesLabel(file!.source, label)]).toEqual([rel, label, true]);
    }
  });

  it("o detector pega literal, texto JSX e prefixo com ator; ignora comentário", () => {
    expect(usesLabel('const a = "Vigente";', "Vigente")).toBe(true);
    expect(usesLabel("<span>Vigente</span>", "Vigente")).toBe(true);
    expect(usesLabel("  Aguardando assinatura\n", "Aguardando assinatura")).toBe(true);
    expect(usesLabel("`Assinado · ${nome}`", "Assinado")).toBe(true);
    expect(usesLabel('"Assinado e Publicado"', "Assinado")).toBe(false);
    expect(usesLabel(stripComments('// "Vigente"\n/* "Vigente" */'), "Vigente")).toBe(
      false,
    );
    expect(usesLabel(stripComments('{/* "Vigente" */}'), "Vigente")).toBe(false);
  });
});
