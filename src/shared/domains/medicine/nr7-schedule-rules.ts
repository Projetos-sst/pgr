/**
 * Sugestões de prazo dos exames ocupacionais conforme a NR-7 (texto oficial
 * "NR-07 atualizada 2022", última alteração pela Portaria MTP n.º 567/2022,
 * consultado em 2026-11-01). MED-19: o sistema SUGERE e o médico confirma ou
 * altera; nada aqui é conclusão médica nem dispensa a avaliação do médico.
 *
 * Regras aprovadas no Word (MED-20) e conferidas na norma:
 * - Regra 2 → NR-7 7.5.11: demissional em até 10 dias do término do contrato;
 *   dispensável se o exame clínico mais recente foi há MENOS de 135 dias (graus
 *   de risco 1 e 2) ou de 90 dias (graus 3 e 4). A observação da MED-19 cita
 *   120 dias para graus 1 e 2; prevalece o texto da norma (MED-EXE-07).
 * - Regra 3 → NR-7 7.5.9: retorno ao trabalho antes de reassumir, quando a
 *   ausência por doença ou acidente for igual ou superior a 30 dias.
 * - NR-7 7.5.8 II: periódico a cada ano (ou menos, a critério do médico) para
 *   expostos a riscos do PGR e portadores de doença crônica que aumente a
 *   susceptibilidade; a cada dois anos para os demais. Exposição hiperbárica
 *   (Anexo IV) fica fora desta função.
 *
 * Datas são strings ISO (AAAA-MM-DD) calculadas em UTC, sem depender do fuso.
 */

export type RiskGrade = 1 | 2 | 3 | 4;

type Suggestion<T> = T & {
  /** Sempre true: a sugestão precisa ser confirmada ou alterada pelo médico. */
  requiresMedicalConfirmation: true;
  reference: string;
};

const DAY_MS = 86_400_000;

function toUtc(iso: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new RangeError(`Data inválida: ${iso}`);
  const time = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== iso)
    throw new RangeError(`Data inválida: ${iso}`);
  return time;
}

const fromUtc = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Dias corridos de `from` até `to` (to − from). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

export function addDays(iso: string, days: number): string {
  return fromUtc(toUtc(iso) + days * DAY_MS);
}

/** Soma meses de calendário; dia inexistente cai no último dia do mês (31/01 + 1 mês → 28/02). */
export function addMonths(iso: string, months: number): string {
  const d = new Date(toUtc(iso));
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
  ).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return fromUtc(d.getTime());
}

export const DISMISSAL_WAIVER_LIMIT_DAYS: Record<RiskGrade, number> = {
  1: 135,
  2: 135,
  3: 90,
  4: 90,
};
export const DISMISSAL_EXAM_DEADLINE_DAYS = 10;
export const RETURN_TO_WORK_MIN_ABSENCE_DAYS = 30;

/**
 * Regra 2 (NR-7 7.5.11). A contagem usa o término do contrato como data de
 * referência (o item fala em exame "realizado há menos de N dias" no contexto
 * do demissional); a interpretação fica registrada e o médico confirma.
 */
export function suggestDismissalExam(input: {
  contractEndOn: string;
  lastClinicalExamOn: string | null;
  riskGrade: RiskGrade | null;
}): Suggestion<{
  deadline: string;
  waivable: boolean | null;
  daysSinceLastClinicalExam: number | null;
  limitDays: number | null;
  reason: string;
}> {
  const deadline = addDays(input.contractEndOn, DISMISSAL_EXAM_DEADLINE_DAYS);
  const base = {
    deadline,
    requiresMedicalConfirmation: true as const,
    reference: "NR-7 7.5.11",
  };
  if (input.riskGrade === null)
    return {
      ...base,
      waivable: null,
      daysSinceLastClinicalExam: null,
      limitDays: null,
      reason:
        "Grau de risco da empresa não informado: não é possível sugerir a dispensa.",
    };
  const limitDays = DISMISSAL_WAIVER_LIMIT_DAYS[input.riskGrade];
  if (input.lastClinicalExamOn === null)
    return {
      ...base,
      waivable: false,
      daysSinceLastClinicalExam: null,
      limitDays,
      reason: "Não há exame clínico ocupacional anterior registrado.",
    };
  const days = daysBetween(input.lastClinicalExamOn, input.contractEndOn);
  if (days < 0)
    return {
      ...base,
      waivable: null,
      daysSinceLastClinicalExam: days,
      limitDays,
      reason: "O último exame é posterior ao término do contrato: confira as datas.",
    };
  const waivable = days < limitDays;
  return {
    ...base,
    waivable,
    daysSinceLastClinicalExam: days,
    limitDays,
    reason: waivable
      ? `Último exame clínico há ${days} dias, menos que ${limitDays} (grau de risco ${input.riskGrade}): o demissional pode ser dispensado, a critério do médico.`
      : `Último exame clínico há ${days} dias, igual ou acima de ${limitDays} (grau de risco ${input.riskGrade}): o demissional é necessário.`,
  };
}

/**
 * Regra 3 (NR-7 7.5.9). `absenceStartOn` e `lastAbsenceDayOn` são o primeiro e
 * o último dia de ausência, inclusive (30 dias = do dia 1 ao dia 30).
 */
export function suggestReturnToWorkExam(input: {
  absenceStartOn: string;
  lastAbsenceDayOn: string;
}): Suggestion<{
  required: boolean;
  absenceDays: number;
  mustBeDoneBefore: string;
  reason: string;
}> {
  const absenceDays = daysBetween(input.absenceStartOn, input.lastAbsenceDayOn) + 1;
  if (absenceDays < 1) throw new RangeError("O fim da ausência é anterior ao início.");
  const required = absenceDays >= RETURN_TO_WORK_MIN_ABSENCE_DAYS;
  return {
    required,
    absenceDays,
    mustBeDoneBefore: addDays(input.lastAbsenceDayOn, 1),
    requiresMedicalConfirmation: true,
    reference: "NR-7 7.5.9",
    reason: required
      ? `Ausência de ${absenceDays} dias (≥ 30): exame de retorno antes de reassumir as funções.`
      : `Ausência de ${absenceDays} dias (< 30): o exame de retorno não é obrigatório pela NR-7 7.5.9.`,
  };
}

/** Estado do levantamento de riscos: "desconhecido" nunca vira "sem riscos" (MED-09). */
export type RiskExposure = "exposed" | "not_exposed" | "unknown";

/**
 * NR-7 7.5.8 II, sem data: intervalo máximo sugerido do periódico em meses (12 exposto; 24 sem
 * exposição; `null` levantamento não concluído). Mesma regra de `suggestPeriodicInterval`, sem
 * data; padrão do plano de exames.
 *
 * Condição crônica NÃO entra aqui (NOB-110 F2c, D4.4): não há periodicidade automática por
 * doença crônica. O intervalo do portador de doença crônica é "a critério do médico responsável"
 * (7.5.8 II a 1) e fica só na periodicidade confirmada por médico no prontuário. O antigo
 * parâmetro `chronicDiseaseIncreasingSusceptibility` (sem chamador) foi retirado.
 */
export function suggestedPeriodicMonths(input: {
  exposure: RiskExposure;
}): 12 | 24 | null {
  if (input.exposure === "exposed") return 12;
  if (input.exposure === "not_exposed") return 24;
  return null;
}

/** NR-7 7.5.8 II: intervalo máximo sugerido do periódico, em meses (sem regra por doença crônica, D4.4). */
export function suggestPeriodicInterval(input: {
  exposure: RiskExposure;
  lastClinicalExamOn: string;
}): Suggestion<{
  maxIntervalMonths: 12 | 24 | null;
  nextDueOn: string | null;
  reason: string;
}> {
  const base = {
    requiresMedicalConfirmation: true as const,
    reference: "NR-7 7.5.8, II",
  };
  if (input.exposure === "exposed")
    return {
      ...base,
      maxIntervalMonths: 12,
      nextDueOn: addMonths(input.lastClinicalExamOn, 12),
      reason:
        "Exposto a riscos do PGR: a cada ano ou em intervalo menor, a critério do médico responsável.",
    };
  if (input.exposure === "not_exposed")
    return {
      ...base,
      maxIntervalMonths: 24,
      nextDueOn: addMonths(input.lastClinicalExamOn, 24),
      reason: "Sem exposição a riscos do PGR declarada: a cada dois anos.",
    };
  return {
    ...base,
    maxIntervalMonths: null,
    nextDueOn: null,
    reason:
      "Levantamento de riscos não concluído: não é possível sugerir a periodicidade nem presumir ausência de riscos.",
  };
}

// ── Admissional antes do início das atividades (NR-7 7.5.8 I; NOB-110, F6a) ─────────────────

/**
 * Momento do exame admissional em relação à admissão. A NR-7 7.5.8 I pede o exame "antes que o
 * empregado assuma suas atividades"; o cadastro só tem a data de admissão, que é tomada como o
 * início das atividades (D4.3). Mesmo dia é aceito (D4.2): o sistema não sabe a hora. Sempre
 * aviso, nunca bloqueio (D4.1).
 */
export type AdmissionalTiming =
  | { status: "before"; days: number }
  | { status: "same_day"; days: 0 }
  | { status: "after"; days: number }
  | { status: "admission_unknown"; days: null };

export function admissionalTiming(input: {
  admissionDate: string | null | undefined;
  performedAt: string;
}): AdmissionalTiming {
  if (!input.admissionDate) return { status: "admission_unknown", days: null };
  const days = daysBetween(input.admissionDate, input.performedAt);
  if (days === 0) return { status: "same_day", days: 0 };
  return days < 0 ? { status: "before", days: -days } : { status: "after", days };
}

/** Texto do aviso (ASO, exame e ficha), ou `null` quando não há o que avisar. */
export function admissionalTimingMessage(timing: AdmissionalTiming): string | null {
  if (timing.status === "after")
    return `Exame admissional feito ${timing.days} dia(s) após a admissão. A NR-7 7.5.8 I pede o exame antes de o empregado assumir as atividades (a data de admissão é tomada como o início das atividades). O registro não é bloqueado.`;
  if (timing.status === "same_day")
    return "Exame admissional no mesmo dia da admissão: aceito, mas o sistema não sabe a hora. A NR-7 7.5.8 I pede o exame antes de o empregado assumir as atividades.";
  if (timing.status === "admission_unknown")
    return "Data de admissão não cadastrada: não há como conferir se o admissional foi feito antes do início das atividades (NR-7 7.5.8 I).";
  return null;
}
