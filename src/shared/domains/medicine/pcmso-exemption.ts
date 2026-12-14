import { z } from "zod";

import { addDays, addMonths } from "./nr7-schedule-rules";

/**
 * Dispensa do PCMSO (NOB-110, F6c1, lacuna 1; NR-01 1.8.6). MEI, ME e EPP de grau de risco 1 ou 2
 * que declararem as informações digitais (NR-01 1.6.1) e não identificarem exposições a agentes
 * físicos, químicos, biológicos e riscos ergonômicos ficam dispensadas de elaborar o PCMSO. A
 * dispensa NÃO dispensa os exames nem o ASO (NR-01 1.8.7.1).
 *
 * Padrões conservadores (desenho F6 §2.3; decisões do Carlos e do Dr. Alcides pendentes):
 * - na dúvida, a empresa continua obrigada: condição desconhecida = não atendida;
 * - a declaração é do owner (ato do empregador, D1.2), com autor, data e base normativa;
 * - vigência de 12 meses a partir da declaração (D1.1), e perde efeito antes se qualquer condição
 *   viva falhar (`conditions_changed`);
 * - exposição (D1.3): só vale com TODO GES com (a) riscos validados de fonte conferível sem agente
 *   físico, químico, biológico ou ergonômico, ou (b) declaração formal de inexistência vigente.
 *   Risco pendente, fonte ausente/desatualizada ou GES sem inventário → não confirmada. Psicossocial
 *   e acidente não impedem; tipo de agente desconhecido não confirma;
 * - GR: `companies.risk_grade` como está (D1.4);
 * - efeito só para frente: a dispensa nunca apaga exame, ASO, pendência ou PCMSO já existente;
 *   nada é bloqueado nem escondido, e o PCMSO pode ser mantido voluntariamente (D1.5).
 * Histórico só de inclusão (declarado/revogado); a situação é derivada na leitura.
 */

export const PCMSO_EXEMPTION_REFERENCE = "NR-01 1.8.6";
export const PCMSO_EXEMPTION_EXAMS_NOTE =
  "A dispensa do PCMSO não dispensa os exames ocupacionais nem o ASO (NR-01 1.8.7.1).";
/** Vigência padrão da declaração (D1.1, a confirmar pelo Carlos). */
export const PCMSO_EXEMPTION_VALIDITY_MONTHS = 12;

export const COMPANY_SIZES = ["mei", "me", "epp"] as const;
export type CompanySize = (typeof COMPANY_SIZES)[number];
export const COMPANY_SIZE_LABELS: Record<CompanySize, string> = {
  mei: "MEI",
  me: "ME",
  epp: "EPP",
};

export const PCMSO_EXEMPTION_EVENT_KINDS = ["declared", "revoked"] as const;
export type PcmsoExemptionEventKind = (typeof PCMSO_EXEMPTION_EVENT_KINDS)[number];

/** Agentes cuja exposição impede a dispensa (NR-01 1.8.6). */
export const EXEMPTION_BLOCKING_AGENTS = [
  "physical",
  "chemical",
  "biological",
  "ergonomic",
] as const;
/** Agentes que não impedem (o 1.8.6 não os cita). */
export const EXEMPTION_NEUTRAL_AGENTS = ["psychosocial", "accident"] as const;

const AGENT_LABELS: Record<string, string> = {
  physical: "físico",
  chemical: "químico",
  biological: "biológico",
  ergonomic: "ergonômico",
};

const text = (min: number, max: number, label: string) =>
  z
    .string({ error: `${label}: informe o texto.` })
    .trim()
    .min(min, `${label}: mínimo de ${min} caracteres.`)
    .max(max, `${label}: máximo de ${max} caracteres.`);

export const pcmsoExemptionDeclareSchema = z
  .object({
    companySize: z.enum(COMPANY_SIZES, { error: "Porte inválido (MEI, ME ou EPP)." }),
    sizeEvidence: text(3, 500, "Evidência do porte"),
    digitalDeclarationOn: z.iso.date("Data da declaração digital inválida (AAAA-MM-DD)."),
    digitalDeclarationReference: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      text(3, 500, "Referência da declaração digital").optional(),
    ),
  })
  .strict();
export type PcmsoExemptionDeclareValues = z.infer<typeof pcmsoExemptionDeclareSchema>;

export const pcmsoExemptionRevokeSchema = z
  .object({ reason: text(10, 2000, "Motivo da revogação") })
  .strict();
export type PcmsoExemptionRevokeValues = z.infer<typeof pcmsoExemptionRevokeSchema>;

/**
 * Último dia de vigência: 12 meses contados do dia da declaração, inclusive (declarada em
 * 01/01/2026 → vale até 31/12/2026; no dia seguinte, vencida). O banco confere a mesma conta.
 */
export function exemptionValidUntil(validFrom: string): string {
  return addDays(addMonths(validFrom, PCMSO_EXEMPTION_VALIDITY_MONTHS), -1);
}

/** Situação do inventário de um GES para a condição de exposição (do anexo do PCMSO). */
export type ExemptionGesExposure = {
  ges: string;
  /** `GesRiskStatus` do PCMSO: só `validated` e `absence_declared` podem confirmar. */
  riskStatus: string;
  /** Tipos de agente dos riscos validados utilizáveis do GES. */
  agentTypes: readonly string[];
};

export type ExemptionConditionKey =
  | "size"
  | "risk_grade"
  | "digital_declaration"
  | "exposures";
export type ExemptionCondition = {
  key: ExemptionConditionKey;
  label: string;
  /** Estado legível ("GR 3", "há risco químico validado no GES X", "não declarado"). */
  state: string;
  /** `true` só quando confirmada; desconhecida = `false` (na dúvida, a empresa é obrigada). */
  met: boolean;
};

export type ExemptionDeclarationFacts = {
  companySize: CompanySize | null;
  sizeEvidence: string | null;
  digitalDeclarationOn: string | null;
  digitalDeclarationReference: string | null;
};

const brDate = (iso: string) =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * As 4 condições do NR-01 1.8.6 com os dados vivos (GR e inventário) e os declarados (porte e
 * declaração digital). `declaration` nulo = nada declarado (porte e declaração não atendidos).
 */
export function exemptionConditions(input: {
  riskGrade: number | null;
  declaration: ExemptionDeclarationFacts | null;
  /** `null` = inventário não apurado (não confirma). */
  exposures: readonly ExemptionGesExposure[] | null;
}): ExemptionCondition[] {
  const d = input.declaration;
  const size: ExemptionCondition = d?.companySize
    ? {
        key: "size",
        label: "Porte MEI, ME ou EPP",
        state: `${COMPANY_SIZE_LABELS[d.companySize]} declarado (${d.sizeEvidence ?? "sem evidência"})`,
        met: true,
      }
    : { key: "size", label: "Porte MEI, ME ou EPP", state: "não declarado", met: false };
  const grade = input.riskGrade;
  const riskGrade: ExemptionCondition = {
    key: "risk_grade",
    label: "Grau de risco 1 ou 2 (NR-04)",
    state: grade == null ? "grau de risco não cadastrado" : `grau de risco ${grade}`,
    met: grade != null && grade >= 1 && grade <= 2,
  };
  const digital: ExemptionCondition = d?.digitalDeclarationOn
    ? {
        key: "digital_declaration",
        label: "Declaração das informações digitais (NR-01 1.6.1)",
        state: `declarada em ${brDate(d.digitalDeclarationOn)}${
          d.digitalDeclarationReference ? ` (${d.digitalDeclarationReference})` : ""
        }`,
        met: true,
      }
    : {
        key: "digital_declaration",
        label: "Declaração das informações digitais (NR-01 1.6.1)",
        state: "não declarada",
        met: false,
      };
  return [size, riskGrade, digital, exposureCondition(input.exposures)];
}

function exposureCondition(
  exposures: readonly ExemptionGesExposure[] | null,
): ExemptionCondition {
  const label =
    "Nenhuma exposição a agentes físicos, químicos, biológicos e riscos ergonômicos";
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
      state: "nenhum GES com inventário de riscos (não confirmada)",
      met: false,
    };
  const known = new Set<string>([
    ...EXEMPTION_BLOCKING_AGENTS,
    ...EXEMPTION_NEUTRAL_AGENTS,
  ]);
  for (const g of exposures) {
    if (g.riskStatus === "absence_declared") continue;
    if (g.riskStatus !== "validated")
      return {
        key: "exposures",
        label,
        state: `GES ${g.ges}: inventário com pendência (risco pendente, fonte ausente ou desatualizada)`,
        met: false,
      };
    const blocking = g.agentTypes.find((a) =>
      (EXEMPTION_BLOCKING_AGENTS as readonly string[]).includes(a),
    );
    if (blocking)
      return {
        key: "exposures",
        label,
        state: `há risco ${AGENT_LABELS[blocking]} validado no GES ${g.ges}`,
        met: false,
      };
    const unknown = g.agentTypes.find((a) => !known.has(a));
    if (unknown)
      return {
        key: "exposures",
        label,
        // Mecânico não é citado no 1.8.6 nem na regra do desenho: na dúvida, não confirma (D1.3).
        state:
          unknown === "mechanical"
            ? `GES ${g.ges}: risco mecânico validado, sem regra conferida para a dispensa (não confirmada)`
            : `GES ${g.ges}: risco de tipo não classificado (não confirmada)`,
        met: false,
      };
  }
  return {
    key: "exposures",
    label,
    state: `nenhuma exposição desses agentes nos ${exposures.length} GES (riscos validados ou inexistência declarada)`,
    met: true,
  };
}

export type PcmsoExemptionEvent = {
  id: string;
  kind: PcmsoExemptionEventKind;
  companySize: CompanySize | null;
  sizeEvidence: string | null;
  digitalDeclarationOn: string | null;
  digitalDeclarationReference: string | null;
  riskGradeSnapshot: number | null;
  validFrom: string;
  validUntil: string | null;
  reason: string | null;
  declaredBy: string;
  declaredAt: string;
};

export const PCMSO_EXEMPTION_STATUSES = [
  "none",
  "in_force",
  "conditions_changed",
  "expired",
  "revoked",
] as const;
export type PcmsoExemptionStatus = (typeof PCMSO_EXEMPTION_STATUSES)[number];
export const PCMSO_EXEMPTION_STATUS_LABELS: Record<PcmsoExemptionStatus, string> = {
  none: "Sem declaração de dispensa: a empresa é obrigada ao PCMSO",
  in_force: "Dispensada do PCMSO (NR-01 1.8.6)",
  conditions_changed:
    "A declaração deixou de valer: uma condição mudou e a empresa volta a ser obrigada",
  expired: "Declaração vencida: a empresa volta a ser obrigada",
  revoked: "Declaração revogada: a empresa é obrigada ao PCMSO",
};

export type PcmsoExemptionState = {
  status: PcmsoExemptionStatus;
  label: string;
  /** A declaração em vigor ou a última (`null` sem histórico). */
  current: PcmsoExemptionEvent | null;
  conditions: ExemptionCondition[];
  /** Só `in_force` dispensa. */
  exempt: boolean;
  reference: string;
  examsNote: string;
};

/**
 * Situação derivada na leitura: o último evento manda (revogação encerra; nova declaração reabre).
 * `in_force` só com a declaração no prazo E as 4 condições atendidas hoje.
 */
export function pcmsoExemptionState(input: {
  events: readonly PcmsoExemptionEvent[];
  riskGrade: number | null;
  exposures: readonly ExemptionGesExposure[] | null;
  today: string;
}): PcmsoExemptionState {
  const sorted = [...input.events].sort(
    (a, b) => a.declaredAt.localeCompare(b.declaredAt) || a.id.localeCompare(b.id),
  );
  const last = sorted.at(-1) ?? null;
  const lastDeclared = [...sorted].reverse().find((e) => e.kind === "declared") ?? null;
  const declaration = last?.kind === "declared" ? last : null;
  const conditions = exemptionConditions({
    riskGrade: input.riskGrade,
    declaration,
    exposures: input.exposures,
  });
  const base = {
    conditions,
    reference: PCMSO_EXEMPTION_REFERENCE,
    examsNote: PCMSO_EXEMPTION_EXAMS_NOTE,
  };
  const make = (status: PcmsoExemptionStatus, current: PcmsoExemptionEvent | null) => ({
    ...base,
    status,
    label: PCMSO_EXEMPTION_STATUS_LABELS[status],
    current,
    exempt: status === "in_force",
  });
  if (!last) return make("none", null);
  if (last.kind === "revoked") return make("revoked", lastDeclared);
  if (
    input.today < last.validFrom ||
    (last.validUntil !== null && input.today > last.validUntil)
  )
    return make("expired", last);
  if (!conditions.every((c) => c.met)) return make("conditions_changed", last);
  return make("in_force", last);
}

/** Problemas que impedem a declaração (422): condições vivas não atendidas, data futura. */
export function exemptionDeclarationProblems(input: {
  values: PcmsoExemptionDeclareValues;
  riskGrade: number | null;
  exposures: readonly ExemptionGesExposure[] | null;
  today: string;
}): string[] {
  const problems: string[] = [];
  if (input.values.digitalDeclarationOn > input.today)
    problems.push("A data da declaração digital não pode ser futura.");
  for (const c of exemptionConditions({
    riskGrade: input.riskGrade,
    declaration: {
      companySize: input.values.companySize,
      sizeEvidence: input.values.sizeEvidence,
      digitalDeclarationOn: input.values.digitalDeclarationOn,
      digitalDeclarationReference: input.values.digitalDeclarationReference ?? null,
    },
    exposures: input.exposures,
  }))
    if (!c.met) problems.push(`${c.label}: ${c.state}.`);
  return problems;
}

/** Item da conferência do PCMSO (NOB-110 F6c1): informativo ou aviso alto, nunca bloqueio novo. */
export function pcmsoExemptionReadinessMessage(
  state: PcmsoExemptionState,
): string | null {
  if (state.status === "in_force" && state.current)
    return `Empresa declarada dispensada do PCMSO (NR-01 1.8.6) em ${brDate(
      state.current.declaredAt.slice(0, 10),
    )}, válida até ${state.current.validUntil ? brDate(state.current.validUntil) : "—"}: o PCMSO é voluntário. ${PCMSO_EXEMPTION_EXAMS_NOTE}`;
  if (state.status === "conditions_changed")
    return `A declaração de dispensa do PCMSO deixou de valer: ${
      state.conditions
        .filter((c) => !c.met)
        .map((c) => `${c.label.toLowerCase()} (${c.state})`)
        .join("; ") || "condição não confirmada"
    }. A empresa volta a ser obrigada ao PCMSO.`;
  if (state.status === "expired")
    return "A declaração de dispensa do PCMSO venceu: a empresa volta a ser obrigada ao PCMSO até nova declaração.";
  return null;
}

/** Aviso da conferência do ASO para empresa dispensada (NR-7 7.7.3); fora do conteúdo do ASO. */
export const PCMSO_EXEMPT_ASO_NOTE =
  "Empresa dispensada do PCMSO (NR-01 1.8.6): o ASO é emitido pelo médico examinador (NR-7 7.7.3), sem médico responsável pelo PCMSO. Exames, ASO e prontuário seguem iguais (NR-01 1.8.7.1).";
