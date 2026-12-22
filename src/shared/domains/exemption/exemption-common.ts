import { z } from "zod";

export const COMPANY_SIZES = ["mei", "me", "epp"] as const;
export type CompanySize = (typeof COMPANY_SIZES)[number];
export const COMPANY_SIZE_LABELS: Record<CompanySize, string> = {
  mei: "MEI",
  me: "ME",
  epp: "EPP",
};

export const EXEMPTION_EVENT_KINDS = ["declared", "revoked"] as const;
export type ExemptionEventKind = (typeof EXEMPTION_EVENT_KINDS)[number];

export type ExemptionConditionKey =
  | "size"
  | "risk_grade"
  | "digital_declaration"
  | "exposures";
export type ExemptionCondition = {
  key: ExemptionConditionKey;
  label: string;
  state: string;
  met: boolean;
};

export type ExemptionDeclarationFacts = {
  companySize: CompanySize | null;
  sizeEvidence: string | null;
  digitalDeclarationOn: string | null;
  digitalDeclarationReference: string | null;
};

export const brDate = (iso: string) =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export const exemptionText = (min: number, max: number, label: string) =>
  z
    .string({ error: `${label}: informe o texto.` })
    .trim()
    .min(min, `${label}: mínimo de ${min} caracteres.`)
    .max(max, `${label}: máximo de ${max} caracteres.`);

export const exemptionDigitalDeclarationFields = {
  digitalDeclarationOn: z.iso.date("Data da declaração digital inválida (AAAA-MM-DD)."),
  digitalDeclarationReference: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    exemptionText(3, 500, "Referência da declaração digital").optional(),
  ),
};

export function exemptionSizeCondition(
  label: string,
  d: ExemptionDeclarationFacts | null,
): ExemptionCondition {
  return d?.companySize
    ? {
        key: "size",
        label,
        state: `${COMPANY_SIZE_LABELS[d.companySize]} declarado (${d.sizeEvidence ?? "sem evidência"})`,
        met: true,
      }
    : { key: "size", label, state: "não declarado", met: false };
}

export function exemptionRiskGradeCondition(grade: number | null): ExemptionCondition {
  return {
    key: "risk_grade",
    label: "Grau de risco 1 ou 2 (NR-04)",
    state: grade == null ? "grau de risco não cadastrado" : `grau de risco ${grade}`,
    met: grade != null && grade >= 1 && grade <= 2,
  };
}

export function exemptionDigitalCondition(
  d: ExemptionDeclarationFacts | null,
): ExemptionCondition {
  const label = "Declaração das informações digitais (NR-01 1.6.1)";
  return d?.digitalDeclarationOn
    ? {
        key: "digital_declaration",
        label,
        state: `declarada em ${brDate(d.digitalDeclarationOn)}${
          d.digitalDeclarationReference ? ` (${d.digitalDeclarationReference})` : ""
        }`,
        met: true,
      }
    : { key: "digital_declaration", label, state: "não declarada", met: false };
}

export function sortExemptionEvents<T extends { id: string; declaredAt: string }>(
  events: readonly T[],
): T[] {
  return [...events].sort(
    (a, b) => a.declaredAt.localeCompare(b.declaredAt) || a.id.localeCompare(b.id),
  );
}
