/**
 * Teste-guarda dos rótulos de estado de documento (F8 · P6, §7.4). Os rótulos vivem só em
 * `src/shared/domains/documents/lifecycle.ts`; nenhuma tela escreve um rótulo de estado solto.
 *
 * Dois níveis:
 * - em todo `src/app/**`, os rótulos que só existem como estado de documento ("Aguardando
 *   assinatura", "Substituído", "Vigente"…) não aparecem fora do mapeamento — salvo a lista
 *   `PENDING_ADOPTION`, com o motivo de cada tela (as da Medicina adotadas na M3 saíram da lista);
 * - nas áreas já adotadas (PGR, OS, EPI, assinaturas, GED, controle de formulário, hub e `_ui`),
 *   nem os rótulos genéricos ("Rascunho", "Assinado", "Disponível", "Pendente", "Válido"…).
 *
 * Conta string literal (`"Vigente"`, `'Vigente'`, `` `Vigente · `` ) e texto JSX (`>Vigente<` ou a
 * linha só com o rótulo); comentários não contam. Uma entrada da lista que deixou de casar falha
 * o teste, para a lista só encolher.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { PENDING_VALIDATION_LABEL } from "@/shared/domains/pgr/assessment-validation";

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
  // Rótulos que a P6 removeu das telas (revisão P2-5): voltam só pelo `lifecycle.ts`.
  "Assinado e Publicado",
  "Assinado (Aguardando publicação)",
  "Substituída por emissão posterior",
  "Documento assinado",
  "Solicitação expirada",
  "Solicitação cancelada",
  "Sem solicitação",
  "Pendente de assinatura",
  "Em elaboração",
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
  "Somente leitura",
] as const;

/**
 * Títulos de seção que começam por um rótulo mas não são estado (ex.: "Histórico de versões").
 * Saem da fonte antes da varredura; uma entrada que não aparece mais em lugar nenhum falha.
 */
const SECTION_TITLES = [
  "Histórico de versões",
  "Histórico e Registro de Revisões",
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
  "(protected)/health-exams/[id]/clinical-record/page.tsx": {
    labels: ["Vigente"],
    reason:
      "Medicina (prontuário, F8 · M3): 'Vigente:' é a restrição ao trabalho comunicada ao RH, não estado de documento; texto clínico mantido até a decisão do Dr. Alcides (D-5).",
  },
  "(protected)/custody-transfers/[id]/page.tsx": {
    labels: ["Substituído"],
    reason:
      "Custódia de prontuários (F6b): 'Substituído o médico…' é frase da descrição (NR-7 7.6.1.2), não rótulo de estado.",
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

/**
 * P2-H (auditoria final, 29/12): rótulos que começam por um rótulo genérico mas NÃO são estado de
 * documento e chegam às áreas adotadas por uma constante do domínio (o detector só lê literais
 * nas telas, então a constante passaria calada). A exceção fica registrada aqui, com o motivo e
 * os únicos arquivos adotados que podem usá-la: um uso novo falha até ser registrado.
 */
const NON_DOCUMENT_LABEL_CONSTANTS: Record<
  string,
  { value: string; reason: string; adoptedUsers: string[] }
> = {
  PENDING_VALIDATION_LABEL: {
    value: PENDING_VALIDATION_LABEL,
    reason:
      "Avaliação de risco copiada aguardando a confirmação do profissional (pending_validation, #259): estado da avaliação, não do documento.",
    adoptedUsers: [
      "(protected)/_ui/pending-validation-control.tsx",
      "(protected)/pgr/[id]/_components/plan-coverage-badge.tsx",
    ],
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

/**
 * O rótulo no INÍCIO de um literal (`"Vigente"`, `"Vigente · x"`, `` `Assinado (…)` ``) ou de um
 * texto JSX (`>Vigente…` ou a linha que começa por ele) — não só o literal inteiro (revisão
 * P2-5). Só não conta quando o rótulo continua numa letra ("Vigentes", "Arquivados").
 */
function usesLabel(source: string, label: string): boolean {
  const l = escape(label);
  return new RegExp(`(?:["'\`]|>[ \t]*|^[ \t]*)${l}(?![\\p{L}\\p{N}])`, "mu").test(
    source,
  );
}

const withoutTitles = (source: string) =>
  SECTION_TITLES.reduce((text, title) => text.split(title).join(" "), source);

const files = walk(APP).map((path) => {
  const raw = stripComments(readFileSync(path, "utf8"));
  return {
    rel: relative(APP, path).split(sep).join("/"),
    raw,
    source: withoutTitles(raw),
  };
});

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

  it("cada título de seção liberado ainda existe em alguma tela", () => {
    for (const title of SECTION_TITLES)
      expect([title, files.some((f) => f.raw.includes(title))]).toEqual([title, true]);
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

  it("o detector pega o rótulo no início de literal ou texto JSX; ignora comentário", () => {
    expect(usesLabel('const a = "Vigente";', "Vigente")).toBe(true);
    expect(usesLabel("<span>Vigente</span>", "Vigente")).toBe(true);
    expect(usesLabel("  Aguardando assinatura\n", "Aguardando assinatura")).toBe(true);
    expect(usesLabel("`Assinado · ${nome}`", "Assinado")).toBe(true);
    expect(usesLabel('"Assinado e Publicado"', "Assinado")).toBe(true);
    expect(usesLabel("`Assinado (Aguardando publicação) · ${n}`", "Assinado")).toBe(true);
    expect(usesLabel('label: "Substituída por emissão posterior",', "Substituída")).toBe(
      true,
    );
    expect(usesLabel("<p>\n  Pendente de assinatura\n</p>", "Pendente")).toBe(true);
    expect(usesLabel('"Vigentes"', "Vigente")).toBe(false);
    expect(usesLabel('"Não Assinado"', "Assinado")).toBe(false);
    expect(usesLabel(stripComments('// "Vigente"\n/* "Vigente" */'), "Vigente")).toBe(
      false,
    );
    expect(usesLabel(stripComments('{/* "Vigente" */}'), "Vigente")).toBe(false);
  });

  it("P2-H: rótulo genérico vindo de constante do domínio só com exceção registrada", () => {
    expect(PENDING_VALIDATION_LABEL).toBe("Pendente de validação");
    for (const [name, { value, adoptedUsers }] of Object.entries(
      NON_DOCUMENT_LABEL_CONSTANTS,
    )) {
      // A exceção só existe porque o valor começa por um rótulo genérico.
      expect([name, GENERIC_LABELS.some((l) => usesLabel(`"${value}"`, l))]).toEqual([
        name,
        true,
      ]);
      const uses = new RegExp(`\\b${name}\\b`);
      const users = files
        .filter(({ rel, raw }) => adopted(rel) && uses.test(raw))
        .map(({ rel }) => rel)
        .sort();
      expect([name, users]).toEqual([name, [...adoptedUsers].sort()]);
    }
  });
});
