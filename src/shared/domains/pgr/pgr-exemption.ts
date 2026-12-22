import { z } from "zod";

import {
  brDate,
  exemptionDigitalCondition,
  exemptionDigitalDeclarationFields,
  exemptionRiskGradeCondition,
  exemptionSizeCondition,
  exemptionText,
  sortExemptionEvents,
  type CompanySize,
  type ExemptionCondition,
  type ExemptionEventKind,
} from "@/shared/domains/exemption/exemption-common";

export const PGR_EXEMPTION_REFERENCE = "NR-01 1.8.4";
export const PGR_EXEMPTION_OTHER_NORMS_NOTE =
  "A dispensa do PGR não afasta o cumprimento das demais normas regulamentadoras (NR-01 1.8.5).";
export const PGR_EXEMPTION_READINESS_MESSAGE =
  "A empresa declarou dispensa do PGR (NR-01 1.8.4). O PGR pode ser mantido e a avaliação psicossocial de cada GES continua obrigatória.";

export const PGR_EXEMPTION_SIZES = ["me", "epp"] as const;
export type PgrExemptionSize = (typeof PGR_EXEMPTION_SIZES)[number];

export const PGR_EXEMPTION_BLOCKING_AGENTS = [
  "physical",
  "chemical",
  "biological",
] as const;

const BLOCKING_AGENTS: ReadonlySet<string> = new Set(PGR_EXEMPTION_BLOCKING_AGENTS);

const AGENT_LABELS: Record<string, string> = {
  physical: "físico",
  chemical: "químico",
  biological: "biológico",
};

export type PgrExemptionGesExposure = {
  ges: string;
  agentTypes: readonly string[];
};

export const pgrExemptionDeclareSchema = z
  .object({
    companySize: z.enum(PGR_EXEMPTION_SIZES, {
      error: "Porte inválido (ME ou EPP). O MEI tem regra própria, fora deste registro.",
    }),
    sizeEvidence: exemptionText(3, 500, "Evidência do porte"),
    ...exemptionDigitalDeclarationFields,
  })
  .strict();
export type PgrExemptionDeclareValues = z.infer<typeof pgrExemptionDeclareSchema>;

export const pgrExemptionRevokeSchema = z
  .object({ reason: exemptionText(10, 2000, "Motivo da revogação") })
  .strict();
export type PgrExemptionRevokeValues = z.infer<typeof pgrExemptionRevokeSchema>;

export type PgrExemptionEvent = {
  id: string;
  kind: ExemptionEventKind;
  companySize: CompanySize | null;
  sizeEvidence: string | null;
  digitalDeclarationOn: string | null;
  digitalDeclarationReference: string | null;
  riskGradeSnapshot: number | null;
  reason: string | null;
  declaredBy: string;
  declaredAt: string;
};

export const PGR_EXEMPTION_STATUSES = [
  "none",
  "in_force",
  "conditions_changed",
  "revoked",
] as const;
export type PgrExemptionStatus = (typeof PGR_EXEMPTION_STATUSES)[number];
export const PGR_EXEMPTION_STATUS_LABELS: Record<PgrExemptionStatus, string> = {
  none: "Sem declaração de dispensa do PGR",
  in_force: "Dispensa do PGR declarada (NR-01 1.8.4)",
  conditions_changed: "A declaração deixou de valer: uma condição mudou",
  revoked: "Declaração de dispensa revogada",
};

export function pgrExemptionExposureCondition(
  exposures: readonly PgrExemptionGesExposure[] | null,
): ExemptionCondition {
  const label = "Nenhuma exposição a agentes físicos, químicos e biológicos";
  if (exposures === null)
    return {
      key: "exposures",
      label,
      state: "inventário de riscos não apurado",
      met: false,
    };
  if (exposures.length === 0)
    return {
      key: "exposures",
      label,
      state: "nenhum GES cadastrado na empresa (não confirmada)",
      met: false,
    };
  for (const g of exposures) {
    const blocking = g.agentTypes.find((a) => BLOCKING_AGENTS.has(a));
    if (blocking)
      return {
        key: "exposures",
        label,
        state: `há risco ${AGENT_LABELS[blocking]} no GES ${g.ges}`,
        met: false,
      };
  }
  return {
    key: "exposures",
    label,
    state: `nenhuma exposição a esses agentes nos ${exposures.length} GES`,
    met: true,
  };
}

export function pgrExemptionConditions(input: {
  riskGrade: number | null;
  declaration: PgrExemptionEvent | null;
  exposures: readonly PgrExemptionGesExposure[] | null;
}): ExemptionCondition[] {
  const d = input.declaration;
  return [
    exemptionSizeCondition("Porte ME ou EPP", d),
    exemptionRiskGradeCondition(input.riskGrade),
    exemptionDigitalCondition(d),
    pgrExemptionExposureCondition(input.exposures),
  ];
}

export type PgrExemptionState = {
  status: PgrExemptionStatus;
  label: string;
  current: PgrExemptionEvent | null;
  conditions: ExemptionCondition[];
  declared: boolean;
  reference: string;
  otherNormsNote: string;
};

export function pgrExemptionState(input: {
  events: readonly PgrExemptionEvent[];
  riskGrade: number | null;
  exposures: readonly PgrExemptionGesExposure[] | null;
}): PgrExemptionState {
  const sorted = sortExemptionEvents(input.events);
  const last = sorted.at(-1) ?? null;
  const lastDeclared = [...sorted].reverse().find((e) => e.kind === "declared") ?? null;
  const conditions = pgrExemptionConditions({
    riskGrade: input.riskGrade,
    declaration: last?.kind === "declared" ? last : null,
    exposures: input.exposures,
  });
  const make = (status: PgrExemptionStatus, current: PgrExemptionEvent | null) => ({
    status,
    label: PGR_EXEMPTION_STATUS_LABELS[status],
    current,
    conditions,
    declared: status === "in_force",
    reference: PGR_EXEMPTION_REFERENCE,
    otherNormsNote: PGR_EXEMPTION_OTHER_NORMS_NOTE,
  });
  if (!last) return make("none", null);
  if (last.kind === "revoked") return make("revoked", lastDeclared);
  if (!conditions.every((c) => c.met)) return make("conditions_changed", last);
  return make("in_force", last);
}

export function pgrExemptionDeclarationProblems(input: {
  values: PgrExemptionDeclareValues;
  riskGrade: number | null;
  exposures: readonly PgrExemptionGesExposure[] | null;
  today: string;
}): string[] {
  const problems: string[] = [];
  if (input.values.digitalDeclarationOn > input.today)
    problems.push("A data da declaração digital não pode ser futura.");
  for (const c of pgrExemptionConditions({
    riskGrade: input.riskGrade,
    declaration: {
      id: "",
      kind: "declared",
      companySize: input.values.companySize,
      sizeEvidence: input.values.sizeEvidence,
      digitalDeclarationOn: input.values.digitalDeclarationOn,
      digitalDeclarationReference: input.values.digitalDeclarationReference ?? null,
      riskGradeSnapshot: input.riskGrade,
      reason: null,
      declaredBy: "",
      declaredAt: "",
    },
    exposures: input.exposures,
  }))
    if (!c.met) problems.push(`${c.label}: ${c.state}.`);
  return problems;
}

export function pgrExemptionDeclaredOn(state: PgrExemptionState): string | null {
  return state.current ? brDate(state.current.declaredAt.slice(0, 10)) : null;
}
