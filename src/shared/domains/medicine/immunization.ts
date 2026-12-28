/**
 * Imunização ocupacional (NOB-110, F6c2, lacuna 8; NR-7 7.3.2 l). Regras puras.
 *
 * NR-7 7.3.2 l: o PCMSO controla a imunização ativa ligada a riscos ocupacionais SEMPRE QUE O
 * MINISTÉRIO DA SAÚDE RECOMENDAR. A NR-32 fica "a conferir" (fora da matriz 04): nenhum item nem
 * lista de vacinas é citado.
 *
 * Padrões conservadores do desenho 08 §9 (decisões pendentes D8.x):
 * - D8.1: o sistema NÃO tem lista vacina × risco. O coordenador do PCMSO em vigor define os
 *   requisitos por GES, com a referência normativa em texto obrigatório;
 * - D8.4: o esquema (doses e reforço em meses) é digitado pelo coordenador; o sistema não sugere;
 * - D8.2: os registros de dose ficam com a equipe do módulo de Medicina e com os clínicos; o
 *   cliente nunca acessa; sem campo clínico;
 * - D8.3: recusa e contraindicação guardam só a categoria (`declined`, `medical_reason`);
 * - D8.5: nada entra no PCMSO (sem versão nova de PCMSO nem de relatório).
 *
 * A situação é DERIVADA na leitura e nunca gravada. Falta de dado nunca vira "em dia".
 */
import { z } from "zod";

import { requiredUuid } from "@/shared/domains/pgr/form-fields";

import { containsCid } from "./cat-notice";
import { addMonths } from "./nr7-schedule-rules";
import { containsCpf } from "./pgr-communication";

export const VACCINE_NAME_MIN = 2;
export const VACCINE_NAME_MAX = 200;
export const REQUIRED_DOSES_MAX = 10;
export const BOOSTER_MONTHS_MAX = 240;
export const BASIS_REFERENCE_MIN = 10;
export const BASIS_REFERENCE_MAX = 1000;
export const LINKED_RISK_MAX = 500;
export const VOID_REASON_MIN = 10;
export const VOID_REASON_MAX = 500;

export const REQUIREMENT_STATUSES = ["active", "retired"] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];
export const REQUIREMENT_STATUS_LABELS: Record<RequirementStatus, string> = {
  active: "Ativo",
  retired: "Retirado",
};

export const IMMUNIZATION_RECORD_KINDS = ["dose", "not_administered", "voided"] as const;
export type ImmunizationRecordKind = (typeof IMMUNIZATION_RECORD_KINDS)[number];

/** Rótulo da dose. `single` = dose única; `booster` = reforço. Números até o máximo de doses. */
export const DOSE_LABELS = [
  ...Array.from({ length: REQUIRED_DOSES_MAX }, (_, i) => String(i + 1)),
  "single",
  "booster",
] as const;
export type DoseLabel = (typeof DOSE_LABELS)[number];
export function doseLabelText(label: string): string {
  if (label === "single") return "Dose única";
  if (label === "booster") return "Reforço";
  return `${label}ª dose`;
}

export const EVIDENCE_TYPES = [
  "card_presented",
  "applied_by_company",
  "declared",
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];
export const EVIDENCE_TYPE_LABELS: Record<EvidenceType, string> = {
  card_presented: "Cartão de vacinação apresentado",
  applied_by_company: "Aplicada pela empresa",
  declared: "Declarada pelo trabalhador",
};

/** D8.3: só a categoria. Nenhum detalhe clínico da recusa ou da contraindicação. */
export const NOT_ADMINISTERED_REASONS = ["declined", "medical_reason"] as const;
export type NotAdministeredReason = (typeof NOT_ADMINISTERED_REASONS)[number];
export const NOT_ADMINISTERED_REASON_LABELS: Record<NotAdministeredReason, string> = {
  declined: "Recusa do trabalhador",
  medical_reason: "Motivo médico",
};

export const IMMUNIZATION_STATUSES = [
  "up_to_date",
  "incomplete",
  "no_record",
  "booster_due",
  "not_administered",
  "to_review",
] as const;
export type ImmunizationStatus = (typeof IMMUNIZATION_STATUSES)[number];

/** Agrupamento da situação: em dia, pendente, atrasada e não aplicada (categoria registrada). */
export const IMMUNIZATION_BUCKETS = [
  "up_to_date",
  "pending",
  "overdue",
  "not_administered",
] as const;
export type ImmunizationBucket = (typeof IMMUNIZATION_BUCKETS)[number];
export const IMMUNIZATION_BUCKET_LABELS: Record<ImmunizationBucket, string> = {
  up_to_date: "Em dia",
  pending: "Pendente",
  overdue: "Atrasada",
  not_administered: "Não aplicada",
};
const BUCKET_OF: Record<ImmunizationStatus, ImmunizationBucket> = {
  up_to_date: "up_to_date",
  incomplete: "pending",
  no_record: "pending",
  booster_due: "overdue",
  not_administered: "not_administered",
  // Rótulos incoerentes com o esquema: pendente "a conferir", nunca "em dia".
  to_review: "pending",
};

/** Avisos fixos das telas e do REST (sem interpretação clínica). */
export const IMMUNIZATION_GUIDANCE =
  "NR-7 7.3.2 l: o PCMSO controla a imunização ativa ligada a riscos ocupacionais sempre que o Ministério da Saúde recomendar. O sistema não tem lista de vacinas por risco: o médico coordenador do PCMSO define cada requisito por GES, com a referência (recomendação do Ministério da Saúde ou norma) e o esquema de doses. Nada é sugerido.";
export const IMMUNIZATION_PRIVACY_NOTICE =
  "Situação vacinal é dado de saúde (LGPD art. 11). Recusa e contraindicação guardam só a categoria, sem detalhe clínico. Correção por anulação: nenhum registro é alterado nem apagado.";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isoDate = (message: string) =>
  z
    .string({ error: message })
    .regex(ISO, message)
    .refine(
      (v) =>
        !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
        new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v,
      message,
    );
const emptyToUndefined = (v: unknown) =>
  v === "" || v === null || (typeof v === "string" && v.trim() === "") ? undefined : v;
const toInteger = (v: unknown) =>
  typeof v === "string" && /^\s*\d+\s*$/.test(v) ? Number(v) : v;

const boundedText = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label}: informe o texto.` })
    .trim()
    .min(min, `${label}: mínimo de ${min} caracteres.`)
    .max(max, `${label}: máximo de ${max} caracteres.`)
    .refine((v) => !containsCpf(v), `${label}: não informe CPF.`);

export const vaccineNameSchema = boundedText(
  "Vacina",
  VACCINE_NAME_MIN,
  VACCINE_NAME_MAX,
);

const requiredDosesSchema = z.preprocess(
  toInteger,
  z
    .number({ error: "Informe o número de doses do esquema." })
    .int("Número de doses inteiro.")
    .min(1, "Mínimo de 1 dose.")
    .max(REQUIRED_DOSES_MAX, `Máximo de ${REQUIRED_DOSES_MAX} doses.`),
);
const boosterMonthsSchema = z.preprocess(
  (v) => toInteger(emptyToUndefined(v)),
  z
    .number({ error: "Reforço em meses inválido." })
    .int("Reforço em meses inteiro.")
    .min(1, "Reforço: mínimo de 1 mês.")
    .max(BOOSTER_MONTHS_MAX, `Reforço: máximo de ${BOOSTER_MONTHS_MAX} meses.`)
    .optional(),
);
const basisReferenceSchema = boundedText(
  "Referência",
  BASIS_REFERENCE_MIN,
  BASIS_REFERENCE_MAX,
);
const linkedRiskSchema = z.preprocess(
  emptyToUndefined,
  boundedText("Risco ligado", 1, LINKED_RISK_MAX).optional(),
);

/**
 * Requisito por GES (D8.1, D8.4). O esquema é digitado pelo coordenador. `requiredDoses` é
 * obrigatório: sem esquema não há como dizer que alguém está em dia (falta de dado nunca vira
 * "em dia").
 */
export const immunizationRequirementInputSchema = z
  .object({
    gesId: requiredUuid("GES inválido."),
    vaccineName: vaccineNameSchema,
    requiredDoses: requiredDosesSchema,
    boosterMonths: boosterMonthsSchema,
    basisReference: basisReferenceSchema,
    linkedRiskDescription: linkedRiskSchema,
  })
  .strict();
export type ImmunizationRequirementValues = z.output<
  typeof immunizationRequirementInputSchema
>;

/**
 * Alteração do requisito pelo coordenador em vigor. GES e vacina não mudam (os registros dos
 * trabalhadores são ligados pelo nome da vacina): para trocar, retire e crie outro. Retirar é
 * `status: "retired"` (sem DELETE) e é definitivo.
 */
export const immunizationRequirementUpdateSchema = z
  .object({
    requiredDoses: requiredDosesSchema,
    boosterMonths: boosterMonthsSchema,
    basisReference: basisReferenceSchema,
    linkedRiskDescription: linkedRiskSchema,
    status: z.enum(REQUIREMENT_STATUSES, { error: "Situação inválida." }),
  })
  .strict();
export type ImmunizationRequirementUpdateValues = z.output<
  typeof immunizationRequirementUpdateSchema
>;

const doseRecordSchema = z
  .object({
    kind: z.literal("dose"),
    vaccineName: vaccineNameSchema,
    doseLabel: z.enum(DOSE_LABELS, { error: "Dose inválida." }),
    administeredOn: isoDate("Data da aplicação inválida."),
    evidenceType: z.enum(EVIDENCE_TYPES, { error: "Informe a comprovação." }),
  })
  .strict();
const notAdministeredRecordSchema = z
  .object({
    kind: z.literal("not_administered"),
    vaccineName: vaccineNameSchema,
    reason: z.enum(NOT_ADMINISTERED_REASONS, {
      error: "Informe a categoria (recusa ou motivo médico).",
    }),
  })
  .strict();

/** Registro por trabalhador (só inclusão). A anulação tem schema próprio. */
export const immunizationRecordInputSchema = z.discriminatedUnion(
  "kind",
  [doseRecordSchema, notAdministeredRecordSchema],
  { error: "Tipo de registro inválido (dose ou não aplicada)." },
);
export type ImmunizationRecordValues = z.output<typeof immunizationRecordInputSchema>;

export const immunizationVoidSchema = z
  .object({
    reason: z
      .string({ error: "Informe o motivo da anulação." })
      .trim()
      .min(VOID_REASON_MIN, `Motivo: mínimo de ${VOID_REASON_MIN} caracteres.`)
      .max(VOID_REASON_MAX, `Motivo: máximo de ${VOID_REASON_MAX} caracteres.`)
      .refine(
        (v) => !containsCid(v),
        "Não informe CID nem diagnóstico: diga só por que o registro está errado.",
      )
      .refine((v) => !containsCpf(v), "Não informe CPF no motivo."),
  })
  .strict();
export type ImmunizationVoidValues = z.output<typeof immunizationVoidSchema>;

/** Nome comparável da vacina: sem acento, sem caixa, espaços simples. */
export function normalizeVaccineName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export type ImmunizationRecordFact = {
  id: string;
  kind: ImmunizationRecordKind;
  vaccineName: string;
  doseLabel: string | null;
  administeredOn: string | null;
  notAdministeredReason: NotAdministeredReason | null;
  voidsId: string | null;
  /** Instante da gravação (ISO). Ordena os eventos. */
  recordedAt: string;
};

/** Registros que valem: sem as anulações e sem os registros anulados. */
export function effectiveRecords<T extends ImmunizationRecordFact>(records: T[]): T[] {
  const voided = new Set(
    records.flatMap((r) => (r.kind === "voided" && r.voidsId ? [r.voidsId] : [])),
  );
  return records.filter((r) => r.kind !== "voided" && !voided.has(r.id));
}

export type RequirementScheme = {
  vaccineName: string;
  requiredDoses: number;
  boosterMonths: number | null;
};

export type ImmunizationSituation = {
  status: ImmunizationStatus;
  bucket: ImmunizationBucket;
  label: string;
  /** Doses do esquema primário que contam: rótulos distintos de 1 a N (ou a dose única). */
  primaryDoses: number;
  requiredDoses: number;
  lastDoseOn: string | null;
  /** Data do próximo reforço (só com esquema completo e reforço definido). */
  nextDueOn: string | null;
  notAdministeredReason: NotAdministeredReason | null;
};

const br = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Situação de UM requisito para UM trabalhador, derivada dos registros (todos os do trabalhador;
 * a função filtra a vacina e as anulações). Regras:
 * 1. o evento mais recente que vale é "não aplicada" → `not_administered` (só a categoria);
 * 2. nenhuma dose → `no_record` (pendente: falta de dado nunca vira "em dia");
 * 3. rótulos incoerentes com o esquema — dose única junto com doses numeradas, ou dose única num
 *    esquema de mais de uma dose → `to_review` (pendente "a conferir"; na dúvida, nunca em dia);
 * 4. esquema primário: contam só os rótulos distintos de 1 até `requiredDoses` (os rótulos não se
 *    somam: "4" num esquema de 3 não conta); a dose única só fecha o esquema de dose única.
 *    Abaixo do exigido → `incomplete`;
 * 5. com reforço definido, o reforço vence na última dose + N meses; vencido ANTES de hoje →
 *    `booster_due` (atrasada; no dia do vencimento ainda vale, convenção do projeto);
 * 6. senão, `up_to_date`.
 * Sem intervalo entre doses no esquema (D8.4), o esquema incompleto é "pendente", nunca "atrasado".
 */
export function deriveImmunizationSituation(
  requirement: RequirementScheme,
  records: ImmunizationRecordFact[],
  today: string,
): ImmunizationSituation {
  const key = normalizeVaccineName(requirement.vaccineName);
  const own = effectiveRecords(records)
    .filter((r) => normalizeVaccineName(r.vaccineName) === key)
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const doses = own.filter((r) => r.kind === "dose" && r.administeredOn);
  const hasSingle = doses.some((r) => r.doseLabel === "single");
  const numbered = doses.flatMap((r) =>
    r.doseLabel && /^\d+$/.test(r.doseLabel) ? [Number(r.doseLabel)] : [],
  );
  const incoherent =
    hasSingle && (numbered.length > 0 || requirement.requiredDoses !== 1);
  const primaryDoses = hasSingle
    ? incoherent
      ? 0
      : 1
    : new Set(numbered.filter((n) => n >= 1 && n <= requirement.requiredDoses)).size;
  const lastDoseOn = doses.reduce<string | null>(
    (acc, r) => (acc === null || r.administeredOn! > acc ? r.administeredOn! : acc),
    null,
  );
  const base = {
    primaryDoses,
    requiredDoses: requirement.requiredDoses,
    lastDoseOn,
    nextDueOn: null as string | null,
    notAdministeredReason: null as NotAdministeredReason | null,
  };
  const situation = (
    status: ImmunizationStatus,
    label: string,
    extra: Partial<typeof base> = {},
  ): ImmunizationSituation => ({
    ...base,
    ...extra,
    status,
    bucket: BUCKET_OF[status],
    label,
  });

  const last = own.at(-1);
  if (last?.kind === "not_administered" && last.notAdministeredReason)
    return situation(
      "not_administered",
      `Não aplicada: ${NOT_ADMINISTERED_REASON_LABELS[last.notAdministeredReason].toLowerCase()} registrado(a)`,
      { notAdministeredReason: last.notAdministeredReason },
    );
  if (!doses.length) return situation("no_record", "Pendente: sem registro de dose");
  if (incoherent)
    return situation(
      "to_review",
      requirement.requiredDoses === 1 || numbered.length > 0
        ? "A conferir: dose única registrada junto com doses numeradas"
        : `A conferir: dose única registrada num esquema de ${requirement.requiredDoses} doses`,
    );
  if (primaryDoses < requirement.requiredDoses)
    return situation(
      "incomplete",
      `Pendente: esquema incompleto (${primaryDoses} de ${requirement.requiredDoses} dose(s))`,
    );
  if (requirement.boosterMonths && lastDoseOn) {
    const nextDueOn = addMonths(lastDoseOn, requirement.boosterMonths);
    if (nextDueOn < today)
      return situation("booster_due", `Atrasada: reforço vencido em ${br(nextDueOn)}`, {
        nextDueOn,
      });
    return situation("up_to_date", `Em dia (próximo reforço em ${br(nextDueOn)})`, {
      nextDueOn,
    });
  }
  return situation("up_to_date", "Em dia");
}

export type GesPendencyCount = {
  gesId: string;
  /** Trabalhadores ativos do GES (não desligados). */
  workers: number;
  requirements: number;
  upToDate: number;
  pending: number;
  overdue: number;
  notAdministered: number;
  /** Trabalhadores com ao menos uma situação pendente ou atrasada. */
  workersWithPendency: number;
};

/**
 * Contagem por GES, sem nome (painel e `/pending-items`): cada par trabalhador × requisito ativo
 * conta uma vez no seu grupo. GES sem requisito ativo não aparece.
 */
export function countPendenciesByGes(
  workers: { id: string; gesId: string | null }[],
  requirements: (RequirementScheme & { gesId: string })[],
  recordsByEmployee: Map<string, ImmunizationRecordFact[]>,
  today: string,
): GesPendencyCount[] {
  const byGes = new Map<string, (RequirementScheme & { gesId: string })[]>();
  for (const r of requirements) byGes.set(r.gesId, [...(byGes.get(r.gesId) ?? []), r]);
  const out: GesPendencyCount[] = [];
  for (const [gesId, reqs] of byGes) {
    const members = workers.filter((w) => w.gesId === gesId);
    const count: GesPendencyCount = {
      gesId,
      workers: members.length,
      requirements: reqs.length,
      upToDate: 0,
      pending: 0,
      overdue: 0,
      notAdministered: 0,
      workersWithPendency: 0,
    };
    for (const worker of members) {
      let open = false;
      for (const req of reqs) {
        const { bucket } = deriveImmunizationSituation(
          req,
          recordsByEmployee.get(worker.id) ?? [],
          today,
        );
        if (bucket === "up_to_date") count.upToDate += 1;
        else if (bucket === "pending") count.pending += 1;
        else if (bucket === "overdue") count.overdue += 1;
        else count.notAdministered += 1;
        if (bucket === "pending" || bucket === "overdue") open = true;
      }
      if (open) count.workersWithPendency += 1;
    }
    out.push(count);
  }
  return out;
}

export type ImmunizationRequirementView = {
  id: string;
  companyId: string;
  gesId: string;
  gesName: string | null;
  vaccineName: string;
  requiredDoses: number;
  boosterMonths: number | null;
  basisReference: string;
  linkedRiskDescription: string | null;
  status: RequirementStatus;
  statusLabel: string;
  authorName: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ImmunizationRecordView = {
  id: string;
  kind: ImmunizationRecordKind;
  vaccineName: string;
  doseLabel: string | null;
  doseLabelText: string | null;
  administeredOn: string | null;
  evidenceType: EvidenceType | null;
  evidenceLabel: string | null;
  notAdministeredReason: NotAdministeredReason | null;
  notAdministeredLabel: string | null;
  voidsId: string | null;
  voidReason: string | null;
  /** Este registro foi anulado por outro. */
  voided: boolean;
  recordedAt: string;
  canVoid: boolean;
};

export type EmployeeImmunizationView = {
  employeeId: string;
  companyId: string;
  gesId: string | null;
  gesName: string | null;
  situations: (ImmunizationSituation & {
    requirementId: string;
    vaccineName: string;
    basisReference: string;
    boosterMonths: number | null;
  })[];
  records: ImmunizationRecordView[];
  /** Vacinas que podem receber registro: requisitos ativos do GES atual. */
  vaccineOptions: string[];
  canRecord: boolean;
};
