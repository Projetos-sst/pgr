import { z } from "zod";

import type {
  ErgonomicEvaluation,
  NewErgonomicEvaluation,
} from "@/shared/db/schema/ergonomics";
import type {
  ControlMeasure,
  NewControlMeasure,
  NewRisk,
  Risk,
} from "@/shared/db/schema/risks";

import { optionalUuidWith, requiredString, requiredUuid } from "./form-fields";

const workerCountSchema = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))
      ? Number(value)
      : value,
  z
    .number({ error: "Informe a quantidade de trabalhadores" })
    .int("A quantidade de trabalhadores deve ser um número inteiro")
    .min(0, "A quantidade de trabalhadores não pode ser negativa"),
);

export const gesCopyInputSchema = z.object({
  companyId: requiredUuid("Empresa de destino é obrigatória"),
  workUnitId: requiredUuid("Unidade de destino é obrigatória"),
  name: requiredString("Nome do GES é obrigatório").max(
    200,
    "Nome do GES deve ter no máximo 200 caracteres",
  ),
  jobRoles: z
    .array(
      z.object({
        jobRoleId: requiredUuid("Função é obrigatória"),
        workerCount: workerCountSchema,
      }),
      { error: "Informe as funções do GES" },
    )
    .refine(
      (items) => new Set(items.map((item) => item.jobRoleId)).size === items.length,
      "Função repetida na cópia",
    ),
  pgrId: optionalUuidWith("PGR inválido"),
});

export type GesCopyInput = z.input<typeof gesCopyInputSchema>;
export type GesCopyValues = z.output<typeof gesCopyInputSchema>;

export const gesCopyPreviewQuerySchema = z.object({
  companyId: optionalUuidWith("Empresa de destino inválida"),
});

export function normalizeJobRoleTitle(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export type GesCopyPreviewJobRole = {
  jobRoleId: string;
  title: string;
  sourceWorkerCount: number;
  existsAtDestination: boolean;
};

export type GesCopyPreview = {
  name: string;
  companyId: string;
  companyName: string;
  workUnitId: string;
  workUnitName: string;
  jobRoles: GesCopyPreviewJobRole[];
  riskCount: number;
  measureCount: number;
  epiCount: number;
  skippedEpiCount: number;
  nr17Count: number;
  pendingAssessmentCount: number;
};

export type GesCopyResult = { id: string; skippedEpis: number };

export function buildCopiedRisk(
  source: Risk,
  target: { orgId: string; gesId: string },
): NewRisk {
  return {
    orgId: target.orgId,
    gesId: target.gesId,
    agentType: source.agentType,
    hazard: source.hazard,
    description: source.description,
    sources: source.sources,
    propagation: source.propagation,
    exposureTime: source.exposureTime,
    possibleInjuries: source.possibleInjuries,
    noxiousAgentCode: source.noxiousAgentCode,
  };
}

export function buildCopiedMeasure(
  source: ControlMeasure,
  target: { orgId: string; riskId: string },
): NewControlMeasure {
  return {
    orgId: target.orgId,
    riskId: target.riskId,
    controlLevel: source.controlLevel,
    applicable: source.applicable,
    justification: source.justification,
    monitoring: source.monitoring,
    actionWhat: source.actionWhat,
    actionHow: source.actionHow,
    actionWhy: source.actionWhy,
    actionTracking: source.actionTracking,
    actionMeasurement: source.actionMeasurement,
  };
}

export function buildCopiedNr17(
  source: ErgonomicEvaluation,
  target: { orgId: string; riskId: string },
): NewErgonomicEvaluation {
  return {
    orgId: target.orgId,
    riskId: target.riskId,
    posture: source.posture,
    postureNotes: source.postureNotes,
    movements: source.movements,
    movementsNotes: source.movementsNotes,
    physicalLoad: source.physicalLoad,
    physicalLoadNotes: source.physicalLoadNotes,
    mentalLoad: source.mentalLoad,
    mentalLoadNotes: source.mentalLoadNotes,
    workOrganization: source.workOrganization,
    workOrganizationNotes: source.workOrganizationNotes,
    physicalEnvironment: source.physicalEnvironment,
    physicalEnvironmentNotes: source.physicalEnvironmentNotes,
    method: source.method,
    notes: source.notes,
    pendingValidation: true,
  };
}
