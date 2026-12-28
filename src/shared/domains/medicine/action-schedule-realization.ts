import type { ExamType } from "../pgr/health-exams";
import type { OnDemandPending, ScheduleFacts, TargetInput } from "./action-schedule";
import {
  assessAbsence,
  assessReturnExamLink,
  chainContiguousAbsences,
  nextAbsenceStarts,
  PENDING_RETURN_EXAM_STATUSES,
  type AbsenceCause,
  type ReturnExamRef,
  type WorkRelation,
} from "./absences";
import { isClinicalExamProcedure } from "./exam-rules";
import type {
  NominalSchedule,
  NominalScheduleEmployee,
  NominalScheduleExam,
  NominalSchedulePlanItem,
  NominalScheduleProcedure,
} from "./nominal-schedule";
import { addDays, suggestDismissalExam, type RiskGrade } from "./nr7-schedule-rules";
import { normalizeForSearch, OTHER_PROCEDURE_CODE } from "./procedure-catalog";
import { PENDING_RISK_CHANGE_STATUSES, type RiskChangeView } from "./risk-change";

/**
 * Realizado das metas de exame e linha de base "na abertura do ciclo" (NOB-110, F5a; §4.3 a §4.5
 * do desenho). Puro: só datas, tipos e códigos. O aproveitamento de complementar
 * (`aso_procedure_reuses`) não é fato novo: os fatos vêm só de exames e procedimentos realizados.
 */

const month = (iso: string) => iso.slice(0, 7);
const norm = (v: string | null | undefined) => normalizeForSearch(v ?? "");

export type TargetMatch = {
  targetId: string;
  realizedOn: string;
  month: string;
  timing: "on_time" | "early" | "late";
};

type Fact = { key: string; employeeId: string; on: string };

/**
 * Casa metas × fatos (§4.4): clínico periódico só por exame `periodic`; clínico admissional por
 * exame `admissional` (no dia da base ou depois); complementar pelo mesmo código (no 9999, a mesma
 * descrição normalizada), de exame não anulado ou avulso não anulado, de qualquer tipo de exame.
 * O fato tem de ser posterior à data-base da meta. Recorrências: a k-ésima meta do trabalhador
 * recebe o k-ésimo fato. Cada fato realiza uma meta só. Fatos sem meta = "realizados não
 * programados" (nunca entram no numerador).
 */
export function matchExamTargets(
  targets: readonly TargetInput[],
  facts: Pick<ScheduleFacts, "exams" | "procedures">,
  asOf: string,
) {
  const exams = facts.exams
    .map((e, i) => ({ ...e, key: `e${i}`, on: e.performedAt }))
    .filter((e) => e.on <= asOf)
    .sort((a, b) => a.on.localeCompare(b.on) || a.key.localeCompare(b.key));
  const procedures = facts.procedures
    .map((p, i) => ({ ...p, key: `p${i}`, on: p.performedAt }))
    .filter((p) => p.on <= asOf)
    .sort((a, b) => a.on.localeCompare(b.on) || a.key.localeCompare(b.key));
  const used = new Set<string>();
  const byTarget = new Map<string, TargetMatch>();
  const ordered = [...targets].sort(
    (a, b) =>
      a.employeeId.localeCompare(b.employeeId) ||
      a.dueMonth.localeCompare(b.dueMonth) ||
      a.occurrence - b.occurrence ||
      a.id.localeCompare(b.id),
  );
  for (const t of ordered) {
    const after = (f: Fact) =>
      t.examType === "admissional" ? f.on >= t.basisDate : f.on > t.basisDate;
    let found: Fact | undefined;
    if (isClinicalExamProcedure(t.procedureCode))
      found = exams.find(
        (e) =>
          !used.has(e.key) &&
          e.employeeId === t.employeeId &&
          e.examType === t.examType &&
          after(e),
      );
    else {
      const other = norm(t.otherDescription);
      found = procedures.find(
        (p) =>
          !used.has(p.key) &&
          p.employeeId === t.employeeId &&
          p.procedureCode === t.procedureCode &&
          (t.procedureCode !== OTHER_PROCEDURE_CODE ||
            norm(p.otherDescription) === other) &&
          after(p),
      );
    }
    if (!found) continue;
    used.add(found.key);
    const m = month(found.on);
    const due = month(t.dueMonth);
    byTarget.set(t.id, {
      targetId: t.id,
      realizedOn: found.on,
      month: m,
      timing: m === due ? "on_time" : m < due ? "early" : "late",
    });
  }
  return {
    byTarget,
    /** Fatos do ciclo (até a referência) que não realizaram nenhuma meta. */
    unplanned(cycle: { startMonth: string }, refDate: string) {
      const start = `${month(cycle.startMonth)}-01`;
      const [y, m] = month(cycle.startMonth).split("-").map(Number);
      const endDate = new Date(Date.UTC(y, m - 1 + 12, 0)).toISOString().slice(0, 10);
      const limit = refDate < endDate ? refDate : endDate;
      const inCycle = (f: Fact) => f.on >= start && f.on <= limit && !used.has(f.key);
      return {
        clinical: exams.filter(
          (e) =>
            (e.examType === "periodic" || e.examType === "admissional") && inCycle(e),
        ).length,
        complementary: procedures.filter(inCycle).length,
      };
    },
  };
}

/** Data-limite dos fatos da linha de base (§4.3): min(dia seguinte à aprovação, início do ciclo). */
export function baselineFactsBefore(baselinedOn: string, startMonth: string): string {
  const next = addDays(baselinedOn, 1);
  const start = `${month(startMonth)}-01`;
  return next < start ? next : start;
}

export type NewExamTarget = Omit<TargetInput, "id" | "carriedOver"> & {
  carriedOver: boolean;
};

export type BaselineExamSummary = {
  targets: number;
  carriedOver: number;
  byAction: Record<string, number>;
  withoutAction: number;
  toDefine: number;
  onDemand: number;
  warnings: number;
  outOfCycle: number;
  /**
   * Linhas do nominal com a mesma chave de meta (trabalhador, tipo, procedimento, descrição,
   * ocorrência), por exemplo item do GES sem função e item com a função para o mesmo procedimento:
   * vira uma meta só (a de mês mais cedo) e a sobra é contada aqui.
   */
  duplicates: number;
};

function lastExam(
  exams: readonly NominalScheduleExam[] | undefined,
  companyId: string,
): string | null {
  return (
    (exams ?? [])
      .filter((e) => e.companyId === companyId)
      .map((e) => e.performedAt)
      .sort()
      .at(-1) ?? null
  );
}

function lastProcedure(
  list: readonly NominalScheduleProcedure[] | undefined,
  companyId: string,
  item: { procedureCode: string; otherDescription: string | null },
): string | null {
  const other = norm(item.otherDescription);
  return (
    (list ?? [])
      .filter(
        (p) =>
          p.companyId === companyId &&
          p.procedureCode === item.procedureCode &&
          (item.procedureCode !== OTHER_PROCEDURE_CODE ||
            norm(p.otherDescription) === other),
      )
      .map((p) => p.performedAt)
      .sort()
      .at(-1) ?? null
  );
}

/**
 * Metas da linha de base a partir do cronograma nominal calculado na abertura do ciclo (§4.3):
 * linhas `planned` de admissional e periódico com mês previsto até o fim do ciclo viram metas
 * (vencidas antes do início = "atrasados herdados"); `to_define`, `on_demand` e `warning` entram
 * só no resumo. A data-base da meta é a do próprio cálculo do nominal (último exame na empresa,
 * último do mesmo procedimento ou admissão). Sem ação de metas nominais do mesmo tipo e escopo, a
 * linha é contada em `withoutAction` (nunca inventa ação).
 */
export function examTargetsFromNominal(input: {
  schedule: NominalSchedule;
  planItems: readonly NominalSchedulePlanItem[];
  employees: readonly NominalScheduleEmployee[];
  examsByEmployee: Readonly<Record<string, readonly NominalScheduleExam[]>>;
  proceduresByEmployee: Readonly<Record<string, readonly NominalScheduleProcedure[]>>;
  companyId: string;
  startMonth: string;
  actions: readonly {
    id: string;
    examType: ExamType | null;
    examScope: "clinical" | "complementary" | null;
  }[];
}): { targets: NewExamTarget[]; summary: BaselineExamSummary } {
  const kept = input.planItems.filter((i) => i.decision === "kept");
  const employees = new Map(input.employees.map((e) => [e.id, e]));
  const start = month(input.startMonth);
  const [sy, sm] = start.split("-").map(Number);
  const endTotal = sy * 12 + (sm - 1) + 11;
  const end = `${Math.floor(endTotal / 12)}-${String((endTotal % 12) + 1).padStart(2, "0")}`;
  const summary: BaselineExamSummary = {
    targets: 0,
    carriedOver: 0,
    byAction: {},
    withoutAction: 0,
    toDefine: 0,
    onDemand: 0,
    warnings: 0,
    outOfCycle: 0,
    duplicates: 0,
  };
  const byKey = new Map<string, NewExamTarget>();
  for (const row of input.schedule.rows) {
    if (row.kind === "to_define") summary.toDefine += 1;
    if (row.kind === "on_demand") summary.onDemand += 1;
    if (row.kind === "warning") summary.warnings += 1;
    if (row.kind !== "planned" || !row.dueOn || !row.employeeId) continue;
    const examType = row.examTypes[0];
    if (examType !== "admissional" && examType !== "periodic") continue;
    if (month(row.dueOn) > end) {
      summary.outOfCycle += 1;
      continue;
    }
    const [, indexText, , occurrenceText] = row.key.split(":");
    const item = kept[Number(indexText)];
    const employee = employees.get(row.employeeId);
    if (!item || !employee) continue;
    const scope = isClinicalExamProcedure(item.procedureCode)
      ? "clinical"
      : "complementary";
    const action = input.actions.find(
      (a) => a.examType === examType && a.examScope === scope,
    );
    if (!action) {
      summary.withoutAction += 1;
      continue;
    }
    let basisDate: string | null = employee.admissionDate;
    if (examType === "periodic" && row.basis === "last_exam")
      basisDate =
        scope === "clinical"
          ? lastExam(input.examsByEmployee[employee.id], input.companyId)
          : lastProcedure(input.proceduresByEmployee[employee.id], input.companyId, item);
    if (!basisDate || !row.basis) continue;
    const dueMonth = `${month(row.dueOn)}-01`;
    const target: NewExamTarget = {
      actionId: action.id,
      employeeId: employee.id,
      examType,
      procedureCode: item.procedureCode,
      otherDescription:
        item.procedureCode === OTHER_PROCEDURE_CODE ? item.otherDescription : null,
      occurrence: Number(occurrenceText ?? 0),
      dueMonth,
      basis: row.basis,
      basisDate,
      carriedOver: month(row.dueOn) < start,
    };
    // Mesma chave da unicidade no banco (uq_pcmso_schedule_exam_targets).
    const key = [
      target.employeeId,
      target.examType,
      target.procedureCode,
      target.otherDescription ?? "",
      target.occurrence,
    ].join("\u0000");
    const previous = byKey.get(key);
    if (previous) {
      summary.duplicates += 1;
      if (target.dueMonth < previous.dueMonth) byKey.set(key, target);
      continue;
    }
    byKey.set(key, target);
  }
  const targets = [...byKey.values()];
  for (const t of targets) {
    summary.targets += 1;
    if (t.carriedOver) summary.carriedOver += 1;
    summary.byAction[t.actionId] = (summary.byAction[t.actionId] ?? 0) + 1;
  }
  return { targets, summary };
}

/**
 * Pendências sob demanda com prazo de fato (§4.5), só leitura: retorno com exame pendente (prazo =
 * data do retorno; afastamento em curso sem data prevista fica sem data) e demissional sem exame
 * (prazo = término + 10 dias, com a sugestão de dispensa de 135/90 dias da NR-7 7.5.11). Mudança de
 * riscos não tem pendência automática (sem fonte).
 */
export function onDemandPendings(input: {
  period: { start: string; end: string };
  today: string;
  absences: readonly {
    id: string;
    employeeId: string;
    cause: AbsenceCause;
    workRelation: WorkRelation;
    startsOn: string;
    endsOn: string | null;
    returnedOn: string | null;
    cancelledAt: string | Date | null;
    returnExamId: string | null;
    /** NOB-110 (F6a): base do vínculo (`late` = cumprido com atraso). */
    returnExamLinkBasis?: "window" | "late" | null;
  }[];
  returnExams: Readonly<Record<string, readonly ReturnExamRef[]>>;
  dismissals: readonly {
    employeeId: string;
    dismissalDate: string;
    lastClinicalExamOn: string | null;
    hasDismissalExam: boolean;
  }[];
  riskGrade: RiskGrade | null;
  /**
   * NOB-110 (F6a, lacuna 5): situação derivada das mudanças de lotação da empresa. Só as pendentes
   * (`to_assess`, `required`, `overdue`) com prazo no período entram. Ausente = nenhuma.
   */
  riskChanges?: readonly RiskChangeView[];
}): OnDemandPending[] {
  const out: OnDemandPending[] = [];
  // F6a (D6.2): afastamentos contíguos da mesma causa somam; a pendência fica no último.
  const chains = chainContiguousAbsences(input.absences);
  const nextStarts = nextAbsenceStarts(input.absences);
  for (const a of input.absences) {
    if (a.cancelledAt) continue;
    const last = a.returnedOn ?? a.endsOn;
    if (a.startsOn > input.period.end || (last && last < input.period.start)) continue;
    const exams = input.returnExams[a.employeeId] ?? [];
    const chain = chains.get(a.id) ?? null;
    const assessment = assessAbsence(
      a,
      exams.map((e) => e.performedAt),
      input.today,
      chain,
    );
    const link = assessReturnExamLink(
      a,
      assessment,
      exams,
      chain?.continuesIn ?? null,
      nextStarts.get(a.id) ?? null,
    );
    if (!PENDING_RETURN_EXAM_STATUSES.includes(link.status)) continue;
    out.push({
      kind: "return_to_work",
      employeeId: a.employeeId,
      // F6a (D6.6): prazo = dia seguinte ao último dia de ausência; sem fim, sem data.
      deadline: link.dueOn,
      detail: link.reason,
    });
  }
  for (const c of input.riskChanges ?? []) {
    if (!PENDING_RISK_CHANGE_STATUSES.includes(c.status)) continue;
    // Mudança posterior à data de referência (ou ao período) fica fora da visão.
    if (c.effectiveOn > input.period.end || c.effectiveOn > input.today) continue;
    out.push({
      kind: "change_of_function",
      employeeId: c.employeeId,
      deadline: c.deadline,
      detail: `${c.statusLabel}. ${c.reason}`,
    });
  }
  for (const d of input.dismissals) {
    if (d.hasDismissalExam) continue;
    if (d.dismissalDate < input.period.start || d.dismissalDate > input.period.end)
      continue;
    const s = suggestDismissalExam({
      contractEndOn: d.dismissalDate,
      lastClinicalExamOn: d.lastClinicalExamOn,
      riskGrade: input.riskGrade,
    });
    out.push({
      kind: "dismissal",
      employeeId: d.employeeId,
      deadline: s.deadline,
      detail: `${s.reason} Sugestão automática; a decisão é do médico (${s.reference}).`,
    });
  }
  return out;
}
