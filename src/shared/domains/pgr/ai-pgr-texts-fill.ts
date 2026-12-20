import { PGR_DOCX_EDITABLE_DEFAULTS } from "./pgr-docx/text-overrides";
import type { WorkUnitType } from "./work-units";

export const AI_PGR_TEXTS_FILL_KIND = "pgr_texts_fill";

export const MAX_PGR_TEXT_LENGTH = 3000;

export const PGR_TEXTS_FILL_FIELDS = ["introduction", "objective"] as const;
export type PgrTextsFillField = (typeof PGR_TEXTS_FILL_FIELDS)[number];
export type PgrTextsFillValues = Record<PgrTextsFillField, string>;

export type PgrTextsFillContext = {
  company: {
    mainActivity: string | null;
    cnae: string | null;
    riskGrade: number | null;
  };
  workUnit: { type: WorkUnitType | null; description: string } | null;
  ges: { name: string; processDescription: string | null }[];
  roles: string[];
};

export type FilledPgrTexts = {
  introduction: string | null;
  objectiveScope: string | null;
};

const LAST_NORMATIVE_LINE = "f) acompanhar o controle dos riscos ocupacionais.";

const standardObjectiveLines = PGR_DOCX_EDITABLE_DEFAULTS.texts.objective.split("\n");

export const OBJECTIVE_NORMATIVE_HEAD = standardObjectiveLines
  .slice(0, standardObjectiveLines.indexOf(LAST_NORMATIVE_LINE) + 1)
  .join("\n");

const normativeLines = new Set(
  OBJECTIVE_NORMATIVE_HEAD.split("\n").map((line) => line.trim()),
);

const EXTINCT_PROGRAM = /\b(PPRA|PCMAT)\b/i;

function withoutExtinctPrograms(line: string): string {
  return line
    .split(/(?<=[.;!?])\s+/)
    .filter((sentence) => !EXTINCT_PROGRAM.test(sentence))
    .join(" ")
    .trim();
}

export type ModelPgrTexts = { introduction?: string; objectiveScope?: string };

function textBlock(
  value: string | undefined,
  keep: (line: string) => boolean,
): string | null {
  const text = (value ?? "")
    .split("\n")
    .map((line) => withoutExtinctPrograms(line.trim()))
    .filter((line) => line !== "" && keep(line))
    .join("\n")
    .slice(0, MAX_PGR_TEXT_LENGTH);
  return text === "" ? null : text;
}

export function parseModelPgrTexts(raw: ModelPgrTexts): FilledPgrTexts | null {
  const introduction = textBlock(raw.introduction, () => true);
  const objectiveScope = textBlock(
    raw.objectiveScope,
    (line) => !normativeLines.has(line),
  );
  return introduction || objectiveScope ? { introduction, objectiveScope } : null;
}

export function composeObjective(scope: string): string {
  return `${OBJECTIVE_NORMATIVE_HEAD}\n${scope}`;
}

export function applyPgrTextsFill(
  current: PgrTextsFillValues,
  standard: PgrTextsFillValues,
  filled: FilledPgrTexts,
): { values: PgrTextsFillValues; filled: PgrTextsFillField[] } {
  const suggested: Partial<PgrTextsFillValues> = {
    ...(filled.introduction ? { introduction: filled.introduction } : {}),
    ...(filled.objectiveScope
      ? { objective: composeObjective(filled.objectiveScope) }
      : {}),
  };
  const fields = PGR_TEXTS_FILL_FIELDS.filter(
    (field) =>
      suggested[field] !== undefined && current[field].trim() === standard[field].trim(),
  );
  const values = { ...current };
  for (const field of fields) values[field] = suggested[field] ?? current[field];
  return { values, filled: fields };
}
