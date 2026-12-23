import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/employee-absences";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  absenceCancelSchema,
  absenceClinicalNoteSchema,
  absenceEndSchema,
  absenceInputSchema,
  absenceListFilterSchema,
  absenceReturnCorrectionSchema,
  absenceReturnExamSchema,
  absenceReturnSchema,
  assessAbsence,
  assessReturnExamLink,
  chainContiguousAbsences,
  matchesReturnExamFilter,
  nextAbsenceStarts,
  type AbsenceChainLink,
  type ReturnExamRef,
} from "@/shared/domains/medicine/absences";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

const employeeUuid = (id: string) => requiredUuid("Funcionário inválido.").parse(id);
const absenceUuid = (id: string) => requiredUuid("Afastamento inválido.").parse(id);

/**
 * Afastamento administrativo com a avaliação derivada (retorno NR-7 7.5.9, sinalização
 * 7.5.19.5 c) e a situação do vínculo do exame de retorno (só id e data do exame).
 */
function withAssessment(
  row: repo.AbsenceRow,
  returnExams: ReturnExamRef[],
  today: string,
  /** NOB-110 (F6a, D6.2): posição na cadeia de afastamentos contíguos. */
  chain: AbsenceChainLink | null = null,
  /** Início do afastamento seguinte (limite do vínculo com atraso; revisão F6a). */
  nextStartsOn: string | null = null,
) {
  const assessment = assessAbsence(
    row,
    returnExams.map((e) => e.performedAt),
    today,
    chain,
  );
  return {
    ...row,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    assessment,
    /** Afastamento seguinte da cadeia (a pendência fica no último); `null` = último ou sozinho. */
    chainContinuesIn: chain?.continuesIn ?? null,
    returnExamLink: assessReturnExamLink(
      row,
      assessment,
      returnExams,
      chain?.continuesIn ?? null,
      nextStartsOn,
    ),
  };
}

export type AbsenceView = ReturnType<typeof withAssessment>;

/** Afastamentos do funcionário; `returnExam` filtra pela situação do exame de retorno. */
export async function listAbsences(
  ctx: TenantContext,
  employeeId: string,
  filter: unknown = {},
) {
  const employee = employeeUuid(employeeId);
  const { returnExam } = absenceListFilterSchema.parse(filter ?? {});
  const { rows, returnExams } = await repo.listEmployeeAbsences(ctx, employee);
  const today = todayInSaoPaulo();
  const chains = chainContiguousAbsences(rows);
  const next = nextAbsenceStarts(rows);
  return rows
    .map((row) =>
      withAssessment(
        row,
        returnExams,
        today,
        chains.get(row.id) ?? null,
        next.get(row.id) ?? null,
      ),
    )
    .filter((item) => matchesReturnExamFilter(item.returnExamLink.status, returnExam));
}

export async function getAbsence(ctx: TenantContext, id: string) {
  const data = await repo.getEmployeeAbsence(ctx, absenceUuid(id));
  // A cadeia contígua (F6a, D6.2) depende dos outros afastamentos do funcionário.
  const { rows } = await repo.listEmployeeAbsences(ctx, data.absence.employeeId);
  const chain = chainContiguousAbsences(rows).get(data.absence.id) ?? null;
  const next = nextAbsenceStarts(rows).get(data.absence.id) ?? null;
  return {
    ...withAssessment(data.absence, data.returnExams, todayInSaoPaulo(), chain, next),
    events: data.events,
  };
}

export async function createAbsence(
  ctx: TenantContext,
  employeeId: string,
  input: unknown,
) {
  const employee = employeeUuid(employeeId);
  const body = input && typeof input === "object" ? input : {};
  const values = absenceInputSchema.parse({ ...body, employeeId: employee });
  const row = await repo.createEmployeeAbsence(ctx, values);
  return withAssessment(row, [], todayInSaoPaulo());
}

export async function updateAbsenceEnd(ctx: TenantContext, id: string, input: unknown) {
  const absence = absenceUuid(id);
  const { endsOn } = absenceEndSchema.parse(input);
  await repo.updateAbsenceEnd(ctx, absence, endsOn);
  return getAbsence(ctx, absence);
}

export async function confirmReturn(ctx: TenantContext, id: string, input: unknown) {
  const absence = absenceUuid(id);
  const { returnedOn } = absenceReturnSchema.parse(input);
  await repo.confirmAbsenceReturn(ctx, absence, returnedOn);
  return getAbsence(ctx, absence);
}

/** Corrige a data do retorno confirmado (motivo obrigatório; só sem exame vinculado). */
export async function correctReturn(ctx: TenantContext, id: string, input: unknown) {
  const absence = absenceUuid(id);
  const { returnedOn, reason } = absenceReturnCorrectionSchema.parse(input);
  await repo.correctAbsenceReturn(ctx, absence, returnedOn, reason);
  return getAbsence(ctx, absence);
}

/**
 * Vincula o exame de retorno ao retorno confirmado, ou desfaz com `healthExamId: null`. Com
 * `late: { reason }` (F6a, D6.3), vincula exame feito depois do retorno como "cumprido com atraso".
 */
export async function linkReturnExam(ctx: TenantContext, id: string, input: unknown) {
  const absence = absenceUuid(id);
  const { healthExamId, late } = absenceReturnExamSchema.parse(input);
  await repo.linkAbsenceReturnExam(ctx, absence, healthExamId, late ?? null);
  return getAbsence(ctx, absence);
}

export async function cancelAbsence(ctx: TenantContext, id: string, input: unknown) {
  const absence = absenceUuid(id);
  const { reason } = absenceCancelSchema.parse(input);
  await repo.cancelEmployeeAbsence(ctx, absence, reason);
  return getAbsence(ctx, absence);
}

/** Área clínica (atestado e CID): só o coordenador vinculado; leitura auditada. */
export function readClinicalNotes(ctx: TenantContext, id: string) {
  return repo.readAbsenceClinicalNotes(ctx, absenceUuid(id));
}

export async function addClinicalNote(ctx: TenantContext, id: string, input: unknown) {
  const absence = absenceUuid(id);
  return repo.addAbsenceClinicalNote(
    ctx,
    absence,
    absenceClinicalNoteSchema.parse(input),
  );
}

export function canAccessClinical(ctx: TenantContext, id: string) {
  return repo.canAccessAbsenceClinical(ctx, absenceUuid(id));
}
