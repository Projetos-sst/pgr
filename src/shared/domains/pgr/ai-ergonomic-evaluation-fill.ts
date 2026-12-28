import { z } from "zod";

import { aliasPreprocessor, normalizeAliasKey } from "./enum-aliases";
import {
  ERGONOMIC_DIMENSIONS,
  ergonomicDimensionLabel,
  ergonomicDimensionNotesKey,
  type ErgonomicDimension,
} from "./ergonomics";
import type { ExposureTime, RiskAgentType } from "./risks";

export const AI_ERGONOMIC_EVALUATION_FILL_KIND = "ergonomic_evaluation_fill";

export const MAX_ERGONOMIC_NOTE_LENGTH = 600;

export type ErgonomicEvaluationFillContext = {
  risk: {
    agentType: RiskAgentType;
    hazard: string | null;
    description: string;
    sources: string | null;
    exposureTime: ExposureTime | null;
    possibleInjuries: string | null;
  };
  ges: {
    name: string;
    processDescription: string | null;
    lighting: string | null;
    ventilation: string | null;
    otherCharacteristics: string | null;
  };
  roles: {
    title: string;
    sector: string | null;
    workSchedule: string | null;
    description: string | null;
  }[];
};

export type FilledErgonomicDimension = {
  dimension: ErgonomicDimension;
  adequacy: "inadequate" | null;
  evidence: string | null;
  note: string | null;
};

export type FilledErgonomicEvaluation = {
  method: string | null;
  notes: string | null;
  dimensions: FilledErgonomicDimension[];
};

export type ErgonomicFillField =
  | "method"
  | "notes"
  | ErgonomicDimension
  | `${ErgonomicDimension}Notes`;

export type ErgonomicDraft = Partial<Record<ErgonomicFillField, string>>;

const NOISE = /^dimensao\s*:?\s*/;

const DIMENSION_ALIASES: Record<string, ErgonomicDimension> = Object.fromEntries(
  ERGONOMIC_DIMENSIONS.flatMap((dimension) => [
    [dimension.toLowerCase(), dimension],
    [normalizeAliasKey(ergonomicDimensionLabel(dimension), NOISE), dimension],
  ]),
);

const INADEQUATE_KEYS = new Set(["inadequate", "inadequado", "inadequada"]);

const INTERNAL_FIELD =
  /\b(adequacy|evidence|dimension|not_applicable|inadequate|adequate)\b/i;

const DIMENSION_KEY = new RegExp(`\\b(${ERGONOMIC_DIMENSIONS.join("|")})\\b`, "g");

function humanize(text: string): string {
  return text
    .split(/(?<=[.;!?])\s+/)
    .filter((sentence) => !INTERNAL_FIELD.test(sentence))
    .join(" ")
    .replace(DIMENSION_KEY, (key) =>
      ergonomicDimensionLabel(DIMENSION_ALIASES[key.toLowerCase()]).toLowerCase(),
    )
    .trim();
}

function textField(transform: (text: string) => string) {
  return z.preprocess((value) => {
    if (typeof value !== "string") return null;
    const text = transform(value.trim()).slice(0, MAX_ERGONOMIC_NOTE_LENGTH);
    return text === "" ? null : text;
  }, z.string().nullable());
}

const cappedText = textField(humanize);

const rawText = textField((text) => text);

const modelDimensionSchema = z.object({
  dimension: z.preprocess(
    aliasPreprocessor(DIMENSION_ALIASES, NOISE),
    z.enum(ERGONOMIC_DIMENSIONS),
  ),
  adequacy: z
    .unknown()
    .transform((value) =>
      typeof value === "string" && INADEQUATE_KEYS.has(normalizeAliasKey(value, NOISE))
        ? ("inadequate" as const)
        : null,
    ),
  evidence: rawText.catch(null),
  note: cappedText.catch(null),
});

const modelEvaluationSchema = z.object({
  method: cappedText.catch(null),
  notes: cappedText.catch(null),
  dimensions: z.array(z.unknown()).catch([]),
});

export function parseModelErgonomicEvaluation(
  raw: unknown,
): FilledErgonomicEvaluation | null {
  const parsed = modelEvaluationSchema.safeParse(raw);
  if (!parsed.success) return null;
  const seen = new Set<ErgonomicDimension>();
  const dimensions: FilledErgonomicDimension[] = [];
  for (const item of parsed.data.dimensions) {
    const dimension = modelDimensionSchema.safeParse(item);
    if (!dimension.success || seen.has(dimension.data.dimension)) continue;
    if (!dimension.data.adequacy && !dimension.data.note) continue;
    seen.add(dimension.data.dimension);
    dimensions.push(dimension.data);
  }
  const { method, notes } = parsed.data;
  if (!method && !notes && dimensions.length === 0) return null;
  return { method, notes, dimensions };
}

function comparable(text: string): string {
  return normalizeAliasKey(text, /^$/)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function fitErgonomicToRisk(
  filled: FilledErgonomicEvaluation,
  risk: Pick<
    ErgonomicEvaluationFillContext["risk"],
    "hazard" | "description" | "sources"
  >,
): FilledErgonomicEvaluation {
  const riskText = comparable(
    [risk.hazard, risk.description, risk.sources].filter(Boolean).join(" "),
  );
  return {
    ...filled,
    dimensions: filled.dimensions.map((item) => {
      const parts = (item.evidence ?? "")
        .split(/[;\n]/)
        .map(comparable)
        .filter((part) => part !== "");
      const stated =
        parts.length > 0 &&
        parts.every(
          (part) => part.split(" ").length >= 2 && ` ${riskText} `.includes(` ${part} `),
        );
      return stated ? item : { ...item, adequacy: null };
    }),
  };
}

export const ERGONOMIC_FILL_FIELDS: ErgonomicFillField[] = [
  "method",
  "notes",
  ...ERGONOMIC_DIMENSIONS.flatMap((dimension) => [
    dimension,
    ergonomicDimensionNotesKey(dimension),
  ]),
];

export function emptyErgonomicDraft(
  values: Partial<Record<ErgonomicFillField, string | null>>,
): ErgonomicDraft {
  const draft: ErgonomicDraft = {};
  for (const field of ERGONOMIC_FILL_FIELDS) draft[field] = values[field] ?? "";
  return draft;
}

export type ErgonomicFillResult = {
  draft: ErgonomicDraft;
  filled: ErgonomicFillField[];
  hints: Partial<Record<ErgonomicDimension, string>>;
  evidence: Partial<Record<ErgonomicDimension, string>>;
};

export function applyErgonomicFill(
  current: ErgonomicDraft,
  filled: FilledErgonomicEvaluation,
): ErgonomicFillResult {
  const draft = { ...current };
  const fields: ErgonomicFillField[] = [];
  const hints: ErgonomicFillResult["hints"] = {};
  const evidence: ErgonomicFillResult["evidence"] = {};
  const isEmpty = (field: ErgonomicFillField) => (draft[field] ?? "").trim() === "";
  const put = (field: ErgonomicFillField, value: string) => {
    draft[field] = value;
    fields.push(field);
  };

  if (filled.method && isEmpty("method")) put("method", filled.method);
  if (filled.notes && isEmpty("notes")) put("notes", filled.notes);
  for (const item of filled.dimensions) {
    const notesKey = ergonomicDimensionNotesKey(item.dimension);
    const applies = Boolean(item.adequacy) && isEmpty(item.dimension);
    if (applies && item.adequacy) put(item.dimension, item.adequacy);
    if (applies && item.evidence) evidence[item.dimension] = item.evidence;
    if (!item.note || !isEmpty(notesKey)) continue;
    if (item.adequacy && draft[item.dimension] === "inadequate") put(notesKey, item.note);
    else hints[item.dimension] = item.note;
  }
  return {
    draft,
    filled: ERGONOMIC_FILL_FIELDS.filter((f) => fields.includes(f)),
    hints,
    evidence,
  };
}

export function hasEmptyErgonomicField(draft: ErgonomicDraft): boolean {
  return ERGONOMIC_FILL_FIELDS.some((field) => (draft[field] ?? "").trim() === "");
}
