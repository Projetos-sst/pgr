import "server-only";

import { and, asc, desc, eq, inArray, sql, type SQL, type SQLWrapper } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import {
  CAT_EVENT_LABELS,
  CAT_NATURE_LABELS,
  CAT_NOTICE_STATUS_LABELS,
  deriveCatNoticeStatus,
  type CatEventKind,
  type CatNoticeEventValues,
  type CatNoticeValues,
  type CatNoticeView,
} from "@/shared/domains/medicine/cat-notice";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { accidents } from "../schema/accidents";
import { companies } from "../schema/companies";
import { employeeAbsences } from "../schema/employee-absences";
import { employees } from "../schema/employees";
import { healthExams } from "../schema/health-exams";
import {
  medicalCatNoticeEvents as events,
  medicalCatNotices as notices,
  type MedicalCatNotice,
} from "../schema/medical-cat-notices";
import { medicos } from "../schema/medicos";
import type { TenantTransaction } from "../with-org";
import { auditedTenantWrite } from "./audited-write";
import { actorClinicalMedicoIdsTx } from "./clinical-actor";
import { actorTx, requireClinicalAccessTx } from "./clinical-records";
import { assertCompanyModuleTx } from "./company-modules";
import { assertActorIsCompanyCoordinator } from "./medico-user-links";
import { assignmentInForceTodayTx } from "./pcmso-coordinator-in-force";

/**
 * Indicação de CAT pelo médico (NOB-110, F6b, lacuna 10; NR-7 7.5.19.5 a–c, 7.5.19.6). Lembra a
 * organização sem emitir: nada vai ao INSS, ao eSocial (S-2210) ou por e-mail. Sem CID e sem
 * diagnóstico. A RLS (Medicina, escopo da conta, autor clínico) é o backstop; aqui ficam as
 * mensagens e a situação derivada.
 */

const WRITE_EVENT = "medicine.cat_notices.write_rejected";
const STAFF = new Set(["owner", "collaborator"]);

function availableEventsFor(
  status: CatNoticeView["status"],
  ctx: TenantContext,
  isAuthor: boolean,
): CatEventKind[] {
  if (status !== "pending_employer") return [];
  const out: CatEventKind[] = [];
  // O desfecho é da organização: a equipe do escritório, nunca o próprio médico autor.
  if (STAFF.has(ctx.role) && !isAuthor) out.push("cat_registered", "not_issued");
  if (isAuthor) out.push("cancelled");
  return out;
}

async function viewsTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  rows: MedicalCatNotice[],
): Promise<CatNoticeView[]> {
  if (!rows.length) return [];
  const orgId = ctx.tenantId;
  const ids = rows.map((r) => r.id);
  const evs = await tx
    .select()
    .from(events)
    .where(and(eq(events.orgId, orgId), inArray(events.noticeId, ids)))
    .orderBy(asc(events.recordedAt));
  const names = await tx
    .select({ id: employees.id, name: employees.fullName })
    .from(employees)
    .where(
      and(
        eq(employees.orgId, orgId),
        inArray(employees.id, [...new Set(rows.map((r) => r.employeeId))]),
      ),
    );
  const authors = await tx
    .select({ id: medicos.id, name: medicos.name })
    .from(medicos)
    .where(
      and(
        eq(medicos.orgId, orgId),
        inArray(medicos.id, [...new Set(rows.map((r) => r.authoredByMedicoId))]),
      ),
    );
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const authorOf = new Map(authors.map((a) => [a.id, a.name]));
  // Nota livre (pode descrever o quadro): só para os clínicos da indicação — o médico autor, o
  // examinador do exame ligado e o coordenador em vigor da empresa da indicação, pela conta
  // vinculada. A equipe não clínica vê só a indicação, a data e o desfecho.
  const clinical = await actorClinicalMedicoIdsTx(tx, orgId);
  const clinicianOf = new Map<string, boolean>();
  if (clinical.length) {
    const examIds = [
      ...new Set(rows.flatMap((r) => (r.healthExamId ? [r.healthExamId] : []))),
    ];
    const exams = examIds.length
      ? await tx
          .select({ id: healthExams.id, doctorId: healthExams.doctorId })
          .from(healthExams)
          .where(and(eq(healthExams.orgId, orgId), inArray(healthExams.id, examIds)))
      : [];
    const doctorOf = new Map(exams.map((e) => [e.id, e.doctorId]));
    const coordinatorOf = new Map<string, string | null>();
    for (const companyId of new Set(rows.map((r) => r.companyId)))
      coordinatorOf.set(
        companyId,
        (await assignmentInForceTodayTx(tx, orgId, companyId))?.medicoId ?? null,
      );
    for (const row of rows) {
      const candidates = [
        row.authoredByMedicoId,
        row.healthExamId ? doctorOf.get(row.healthExamId) : null,
        coordinatorOf.get(row.companyId),
      ];
      clinicianOf.set(
        row.id,
        candidates.some((m) => !!m && clinical.includes(m)),
      );
    }
  }
  return rows.map((row) => {
    const own = evs.filter((e) => e.noticeId === row.id);
    const status = deriveCatNoticeStatus(own);
    const last = own.at(-1);
    return {
      id: row.id,
      companyId: row.companyId,
      employeeId: row.employeeId,
      employeeName: nameOf.get(row.employeeId) ?? null,
      healthExamId: row.healthExamId,
      absenceId: row.absenceId,
      nature: row.nature,
      natureLabel: CAT_NATURE_LABELS[row.nature],
      eventOn: row.eventOn,
      leaveRecommended: row.leaveRecommended,
      socialSecurityReferralRecommended: row.socialSecurityReferralRecommended,
      note: row.createdBy === ctx.userId || clinicianOf.get(row.id) ? row.note : null,
      authorName: authorOf.get(row.authoredByMedicoId) ?? null,
      createdAt: row.createdAt.toISOString(),
      status,
      statusLabel: CAT_NOTICE_STATUS_LABELS[status],
      event: last
        ? {
            kind: last.kind,
            label: CAT_EVENT_LABELS[last.kind],
            accidentId: last.accidentId,
            note: last.note,
            recordedAt: last.recordedAt.toISOString(),
          }
        : null,
      availableEvents: availableEventsFor(status, ctx, row.createdBy === ctx.userId),
    };
  });
}

async function employeeTx(tx: TenantTransaction, orgId: string, employeeId: string) {
  const [row] = await tx
    .select({ id: employees.id, companyId: employees.companyId })
    .from(employees)
    .where(and(eq(employees.orgId, orgId), eq(employees.id, employeeId)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export async function listEmployeeCatNotices(
  ctx: TenantContext,
  employeeId: string,
): Promise<CatNoticeView[]> {
  return actorTx(ctx, async (tx) => {
    await employeeTx(tx, ctx.tenantId, employeeId);
    // Pela empresa da INDICAÇÃO (a RLS de módulo vale para cada linha): o trabalhador que mudou
    // para empresa sem Medicina continua com a indicação e o desfecho alcançáveis.
    const rows = await tx
      .select()
      .from(notices)
      .where(and(eq(notices.orgId, ctx.tenantId), eq(notices.employeeId, employeeId)))
      .orderBy(desc(notices.createdAt));
    return viewsTx(tx, ctx, rows);
  });
}

export async function listCompanyCatNotices(
  ctx: TenantContext,
  companyId: string,
): Promise<CatNoticeView[]> {
  return actorTx(ctx, async (tx) => {
    const [company] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.orgId, ctx.tenantId), eq(companies.id, companyId)))
      .limit(1);
    if (!company) throw new NotFoundError();
    await assertCompanyModuleTx(tx, ctx.tenantId, companyId, "medicine");
    const rows = await tx
      .select()
      .from(notices)
      .where(and(eq(notices.orgId, ctx.tenantId), eq(notices.companyId, companyId)))
      .orderBy(desc(notices.createdAt));
    return viewsTx(tx, ctx, rows);
  });
}

async function findTx(tx: TenantTransaction, orgId: string, id: string) {
  const [row] = await tx
    .select()
    .from(notices)
    .where(and(eq(notices.orgId, orgId), eq(notices.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

export async function getCatNotice(
  ctx: TenantContext,
  id: string,
): Promise<CatNoticeView> {
  return actorTx(ctx, async (tx) => {
    const [view] = await viewsTx(tx, ctx, [await findTx(tx, ctx.tenantId, id)]);
    return view;
  });
}

/**
 * Indicação do médico (D10.1): com exame, o examinador ou o coordenador em vigor da empresa do
 * exame (mesma regra do prontuário); sem exame, o coordenador em vigor da empresa atual do
 * trabalhador. Ato explícito; nada é inferido do exame.
 */
export async function createCatNotice(
  ctx: TenantContext,
  values: CatNoticeValues,
  today: string,
): Promise<CatNoticeView> {
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      const employee = await employeeTx(tx, orgId, values.employeeId);
      if (values.eventOn > today)
        throw new ValidationError("A data do evento não pode ser futura.", {
          eventOn: "Data futura.",
        });
      let companyId = employee.companyId;
      let medicoId: string;
      if (values.healthExamId) {
        const access = await requireClinicalAccessTx(tx, ctx, values.healthExamId);
        if (access.exam.employeeId !== employee.id)
          throw new ValidationError("O exame ligado não é deste trabalhador.", {
            healthExamId: "Outro trabalhador.",
          });
        if (!access.exam.companyId)
          throw new ValidationError(
            "O exame não tem a empresa de origem: indique sem o exame, como coordenador.",
          );
        companyId = access.exam.companyId;
        medicoId = access.medicoId;
      } else {
        await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
        medicoId = (await assertActorIsCompanyCoordinator(tx, ctx, companyId)).medicoId;
      }
      await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
      if (values.absenceId) {
        const [absence] = await tx
          .select({ employeeId: employeeAbsences.employeeId })
          .from(employeeAbsences)
          .where(
            and(
              eq(employeeAbsences.orgId, orgId),
              eq(employeeAbsences.id, values.absenceId),
              eq(employeeAbsences.companyId, companyId),
            ),
          )
          .limit(1);
        if (!absence || absence.employeeId !== employee.id)
          throw new ReferenceNotFoundError("absenceId");
      }
      const [row] = await tx
        .insert(notices)
        .values({
          orgId,
          companyId,
          employeeId: employee.id,
          healthExamId: values.healthExamId ?? null,
          absenceId: values.absenceId ?? null,
          nature: values.nature,
          eventOn: values.eventOn,
          leaveRecommended: values.leaveRecommended,
          socialSecurityReferralRecommended: values.socialSecurityReferralRecommended,
          note: values.note ?? null,
          authoredByMedicoId: medicoId,
          createdBy: ctx.userId,
        })
        .returning();
      const [view] = await viewsTx(tx, ctx, [row]);
      return view;
    }),
  );
}

/** Desfecho pela organização (CAT registrada com o acidente, ou não emitida) ou cancelamento. */
export async function recordCatNoticeEvent(
  ctx: TenantContext,
  id: string,
  values: CatNoticeEventValues,
): Promise<CatNoticeView> {
  return auditedTenantWrite(ctx.tenantId, WRITE_EVENT, () =>
    actorTx(ctx, async (tx) => {
      const orgId = ctx.tenantId;
      const row = await findTx(tx, orgId, id);
      const [before] = await viewsTx(tx, ctx, [row]);
      if (before.status !== "pending_employer")
        throw new ValidationError(
          `A indicação já tem desfecho: "${before.statusLabel}".`,
        );
      if (!before.availableEvents.includes(values.kind))
        throw new ForbiddenError(
          values.kind === "cancelled"
            ? "Só o médico autor cancela a indicação."
            : "Só a equipe do escritório (outra conta que não a do médico autor) registra o desfecho da CAT.",
        );
      if (values.accidentId) {
        const [accident] = await tx
          .select({ companyId: accidents.companyId, employeeId: accidents.employeeId })
          .from(accidents)
          .where(and(eq(accidents.orgId, orgId), eq(accidents.id, values.accidentId)))
          .limit(1);
        if (!accident) throw new ReferenceNotFoundError("accidentId");
        if (
          accident.companyId !== row.companyId ||
          accident.employeeId !== row.employeeId
        )
          throw new ValidationError(
            "O acidente ligado precisa ser da mesma empresa e do mesmo trabalhador da indicação.",
            { accidentId: "Outro trabalhador ou empresa." },
          );
      }
      await tx.insert(events).values({
        orgId,
        companyId: row.companyId,
        noticeId: row.id,
        kind: values.kind,
        accidentId: values.accidentId ?? null,
        note: values.note ?? null,
        actorUserId: ctx.userId,
      });
      const [view] = await viewsTx(tx, ctx, [row]);
      return view;
    }),
  );
}

/**
 * Indicação pendente = sem nenhum desfecho (CAT registrada, não emitida ou cancelada). Um predicado
 * só, usado pela lista abaixo e pelo `exists` do sino (`pending-items.ts`).
 */
export function catNoticeIsPending(orgId: string, noticeId: SQLWrapper): SQL {
  return sql`not exists (
    select 1 from public.medical_cat_notice_events ev
    where ev.org_id = ${orgId} and ev.notice_id = ${noticeId}
  )`;
}

/**
 * Indicações aguardando a organização (`/pending-items`): só empresas com Medicina e o que a RLS
 * do ator mostra. Nome do trabalhador, natureza e data; nada clínico. Os desfechos saem na consulta.
 */
export async function orgPendingCatNoticesTx(
  tx: TenantTransaction,
  orgId: string,
): Promise<{ id: string; employeeId: string; employeeName: string; label: string }[]> {
  const rows = await tx
    .select({
      id: notices.id,
      employeeId: notices.employeeId,
      employeeName: employees.fullName,
      nature: notices.nature,
      eventOn: notices.eventOn,
    })
    .from(notices)
    .innerJoin(
      employees,
      and(eq(employees.id, notices.employeeId), eq(employees.orgId, orgId)),
    )
    .where(and(eq(notices.orgId, orgId), catNoticeIsPending(orgId, notices.id)))
    .orderBy(asc(notices.createdAt));
  return rows.map((r) => ({
    id: r.id,
    employeeId: r.employeeId,
    employeeName: r.employeeName,
    label: `${CAT_NATURE_LABELS[r.nature]} · evento em ${r.eventOn.split("-").reverse().join("/")}`,
  }));
}
