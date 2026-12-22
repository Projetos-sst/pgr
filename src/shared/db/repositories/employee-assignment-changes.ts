import "server-only";

import { and, asc, desc, eq, inArray, sql, type SQL, type SQLWrapper } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import { medicalSourceFingerprint } from "@/shared/domains/medicine/source-fingerprint";
import {
  compareAssignmentRisks,
  deriveRiskChanges,
  PENDING_RISK_CHANGE_STATUSES,
  type AssignmentScope,
  type RiskChangeAssessmentValues,
  type RiskChangeSource,
  type RiskChangeView,
  type RiskComparison,
} from "@/shared/domains/medicine/risk-change";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";

import type { TenantTransaction } from "../with-org";
import { companyModules } from "../schema/company-modules";
import {
  assignmentChangeRiskAssessments as assessments,
  employeeAssignmentChanges as changes,
} from "../schema/employee-assignment-changes";
import { employees } from "../schema/employees";
import { ges } from "../schema/ges";
import { gesJobRoles } from "../schema/ges-job-roles";
import { healthExams } from "../schema/health-exams";
import { jobRoles } from "../schema/job-roles";
import { medicalRiskEntries, medicalRiskSources } from "../schema/medical-risk-sources";
import { auditedTenantWrite } from "./audited-write";
import { actorTx } from "./clinical-records";
import { activeHealthExam } from "./health-exams";
import { getInternalMedicalSources } from "./medical-risk-sources";
import { assertActorIsCompanyCoordinator } from "./medico-user-links";
import { effectiveGesId, effectiveGesMapTx } from "./ges-lineage";

/**
 * Histórico de lotação e mudança de riscos (NOB-110, F6a, lacuna 5; NR-7 7.5.10). O histórico é
 * escrito pelo gatilho do banco; aqui ficam a comparação do sistema (na mesma transação da troca),
 * a leitura com a situação derivada, a simulação e a avaliação do coordenador. Só datas, ids,
 * tipo e descrição dos riscos do PGR: nada clínico.
 */

/** O módulo de Medicina está habilitado para a empresa? (Sem erro: só o fato.) */
export async function medicineEnabledTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: companyModules.id })
    .from(companyModules)
    .where(
      and(
        eq(companyModules.orgId, orgId),
        eq(companyModules.companyId, companyId),
        eq(companyModules.module, "medicine"),
        eq(companyModules.enabled, true),
      ),
    )
    .limit(1);
  return !!row;
}

/**
 * Base de riscos da Medicina da empresa com a situação de cada risco e a frescura de cada fonte,
 * lida na transação do chamador (mesma regra de `liveMedicalRiskBasisTx`).
 */
export async function riskChangeSourcesTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
): Promise<RiskChangeSource[]> {
  const all = await tx
    .select()
    .from(medicalRiskSources)
    .where(
      and(
        eq(medicalRiskSources.orgId, orgId),
        eq(medicalRiskSources.companyId, companyId),
      ),
    );
  const superseded = new Set(all.map((row) => row.supersedesSourceId).filter(Boolean));
  const live = all.filter((row) => !superseded.has(row.id));
  if (!live.length) return [];
  const entries = await tx
    .select({
      sourceId: medicalRiskEntries.sourceId,
      status: medicalRiskEntries.status,
      content: medicalRiskEntries.content,
    })
    .from(medicalRiskEntries)
    .where(
      and(
        eq(medicalRiskEntries.orgId, orgId),
        eq(medicalRiskEntries.companyId, companyId),
        inArray(
          medicalRiskEntries.sourceId,
          live.map((row) => row.id),
        ),
      ),
    );
  const internal = live.filter((row) => row.originPgrId);
  const current = await getInternalMedicalSources(
    orgId,
    companyId,
    internal.map((row) => row.originPgrId!),
    tx,
  );
  return live.map((row) => {
    const pgr = row.originPgrId
      ? current.find((c) => c.pgrId === row.originPgrId)
      : undefined;
    const freshness =
      row.kind === "external"
        ? ("external_reference" as const)
        : !pgr
          ? ("unavailable" as const)
          : medicalSourceFingerprint(pgr) === row.fingerprint
            ? ("current" as const)
            : ("changed" as const);
    return {
      id: row.id,
      version: String(row.version),
      fingerprint: row.fingerprint ?? null,
      superseded: false,
      freshness,
      risks: entries
        .filter((e) => e.sourceId === row.id)
        .map((e) => ({
          status: e.status,
          content: {
            exposureGroup: e.content.exposureGroup,
            jobRole: e.content.jobRole ?? undefined,
            originGesId: e.content.originGesId ?? undefined,
            description: e.content.description,
            agentType: e.content.agentType,
          },
        })),
    };
  });
}

/** Nome do GES e título da função (escopo da comparação); ids inexistentes viram nulos. */
async function scopeTx(
  tx: TenantTransaction,
  orgId: string,
  gesId: string | null,
  jobRoleId: string | null,
): Promise<AssignmentScope> {
  const [g] = gesId
    ? await tx
        .select({ name: ges.name, companyId: ges.companyId })
        .from(ges)
        .where(and(eq(ges.orgId, orgId), eq(ges.id, gesId)))
        .limit(1)
    : [];
  const [j] = jobRoleId
    ? await tx
        .select({ title: jobRoles.title })
        .from(jobRoles)
        .where(and(eq(jobRoles.orgId, orgId), eq(jobRoles.id, jobRoleId)))
        .limit(1)
    : [];
  const effective = g ? await effectiveGesMapTx(tx, orgId, g.companyId) : new Map();
  return {
    gesId: g ? effectiveGesId(effective, gesId) : null,
    gesName: g?.name ?? null,
    jobRole: j?.title ?? null,
  };
}

async function compareTx(
  tx: TenantTransaction,
  orgId: string,
  input: {
    companyId: string;
    previousCompanyId: string | null;
    previousGesId: string | null;
    previousJobRoleId: string | null;
    newGesId: string | null;
    newJobRoleId: string | null;
  },
): Promise<RiskComparison> {
  const companyChanged =
    input.previousCompanyId !== null && input.previousCompanyId !== input.companyId;
  if (companyChanged)
    return compareAssignmentRisks({
      sources: [],
      previous: { gesId: null, gesName: null, jobRole: null },
      next: { gesId: null, gesName: null, jobRole: null },
      companyChanged: true,
    });
  const [sources, previous, next] = [
    await riskChangeSourcesTx(tx, orgId, input.companyId),
    await scopeTx(tx, orgId, input.previousGesId, input.previousJobRoleId),
    await scopeTx(tx, orgId, input.newGesId, input.newJobRoleId),
  ];
  return compareAssignmentRisks({ sources, previous, next, companyChanged: false });
}

/**
 * Depois do UPDATE de `employees` (na mesma transação): grava a comparação do sistema para as
 * mudanças que o gatilho acabou de escrever. Só com ator e com o módulo de Medicina na empresa
 * nova; sem isso, a mudança fica "a avaliar" (nada é inferido).
 */
export async function recordSystemComparisonsTx(
  tx: TenantTransaction,
  orgId: string,
  employeeId: string,
  actor: string | null,
): Promise<void> {
  if (!actor) return;
  // A policy de inclusão exige que o ator seja da equipe do escritório. Sem isso (sessão sem
  // vínculo no banco), a comparação não é gravada e a mudança fica "a avaliar": a edição do RH
  // nunca é bloqueada por ela (D5.6; regressão shared-company-records).
  const staff = await tx.execute(
    sql`select 1 from public.org_memberships om where om.org_id = ${orgId} and om.user_id = ${actor}
      and om.role in ('owner','collaborator','org:admin','org:member') limit 1`,
  );
  if (!staff.length) return;
  const fresh = await tx
    .select()
    .from(changes)
    .where(
      and(
        eq(changes.orgId, orgId),
        eq(changes.employeeId, employeeId),
        // `now()` é o início da transação: só as mudanças escritas nesta transação.
        sql`${changes.recordedAt} = now()`,
      ),
    )
    .orderBy(asc(changes.id));
  for (const change of fresh) {
    if (!(await medicineEnabledTx(tx, orgId, change.companyId))) continue;
    const comparison = await compareTx(tx, orgId, change);
    await tx.insert(assessments).values({
      orgId,
      companyId: change.companyId,
      changeId: change.id,
      kind: "system_comparison",
      outcome: comparison.outcome,
      previousRisks: comparison.previousRisks,
      newRisks: comparison.newRisks,
      basisSources: comparison.basisSources,
      actorUserId: actor,
    });
  }
}

/** Mudança de lotação como a tela e a API devolvem (sem justificativa do médico). */
export type AssignmentChangeView = {
  id: string;
  companyId: string;
  previousCompanyId: string | null;
  previousGesId: string | null;
  previousGesName: string | null;
  previousJobRoleId: string | null;
  previousJobRoleTitle: string | null;
  newGesId: string | null;
  newGesName: string | null;
  newJobRoleId: string | null;
  newJobRoleTitle: string | null;
  effectiveOn: string;
  recordedAt: string;
  assessments: {
    id: string;
    kind: "system_comparison" | "medical_waiver" | "medical_required";
    outcome: "changed" | "unchanged" | "unknown" | "company_change";
    previousRisks: { agentType: string; description: string }[] | null;
    newRisks: { agentType: string; description: string }[] | null;
    recordedAt: string;
  }[];
  /** Situação derivada; `null` sem o módulo de Medicina na empresa da mudança. */
  riskChange: RiskChangeView | null;
  /** Origem: cadastro, GES excluído ou função excluída (revisão F6a, P1). */
  origin: "employee_update" | "ges_deleted" | "job_role_deleted";
};

async function namesTx(tx: TenantTransaction, orgId: string, ids: (string | null)[]) {
  const list = [...new Set(ids.filter((v): v is string => !!v))];
  if (!list.length) return { gesNames: new Map(), roleTitles: new Map() };
  const [gesRows, roleRows] = [
    await tx
      .select({ id: ges.id, name: ges.name })
      .from(ges)
      .where(and(eq(ges.orgId, orgId), inArray(ges.id, list))),
    await tx
      .select({ id: jobRoles.id, title: jobRoles.title })
      .from(jobRoles)
      .where(and(eq(jobRoles.orgId, orgId), inArray(jobRoles.id, list))),
  ];
  return {
    gesNames: new Map<string, string>(gesRows.map((r) => [r.id, r.name])),
    roleTitles: new Map<string, string>(roleRows.map((r) => [r.id, r.title])),
  };
}

/**
 * Situação derivada das mudanças (lidas pelo chamador) com as avaliações e os exames de mudança
 * de riscos não anulados das empresas envolvidas. Só leitura, na transação do chamador.
 */
async function deriveTx(
  tx: TenantTransaction,
  orgId: string,
  employeeIds: readonly string[],
  today: string,
): Promise<Map<string, RiskChangeView>> {
  // Revisão F6a (P2): a situação é derivada SEMPRE com todas as mudanças do trabalhador (a mudança
  // seguinte limita o exame com atraso), qualquer que seja a tela.
  const ids0 = [...new Set(employeeIds)];
  if (!ids0.length) return new Map();
  const rows = await tx
    .select()
    .from(changes)
    .where(and(eq(changes.orgId, orgId), inArray(changes.employeeId, ids0)));
  if (!rows.length) return new Map();
  const ids = rows.map((r) => r.id);
  const assessmentRows = await tx
    .select({
      changeId: assessments.changeId,
      kind: assessments.kind,
      outcome: assessments.outcome,
      recordedAt: assessments.recordedAt,
    })
    .from(assessments)
    .where(and(eq(assessments.orgId, orgId), inArray(assessments.changeId, ids)))
    // Desempate (revisão F11R): o domínio compara `recordedAt` em milissegundos (ISO) com sort
    // estável, então no mesmo milissegundo vale esta ordem — `recorded_at` (microssegundos) e
    // `id`, a MESMA de `riskChangeRequirementOpen`. Sem ela, a última avaliação ficava na ordem
    // física da tabela e podia divergir do SQL do sino e da lista.
    .orderBy(asc(assessments.recordedAt), asc(assessments.id));
  const exams = await tx
    .select({
      id: healthExams.id,
      employeeId: healthExams.employeeId,
      companyId: healthExams.companyId,
      performedAt: healthExams.performedAt,
    })
    .from(healthExams)
    .where(
      and(
        eq(healthExams.orgId, orgId),
        inArray(healthExams.employeeId, [...new Set(rows.map((r) => r.employeeId))]),
        eq(healthExams.examType, "change_of_function"),
        activeHealthExam(),
      ),
    );
  const views = deriveRiskChanges({
    changes: rows.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      companyId: r.companyId,
      previousCompanyId: r.previousCompanyId,
      effectiveOn: r.effectiveOn,
      recordedAt: r.recordedAt.toISOString(),
    })),
    assessments: assessmentRows.map((a) => ({
      ...a,
      recordedAt: a.recordedAt.toISOString(),
    })),
    exams,
    today,
  });
  return new Map(views.map((v) => [v.changeId, v]));
}

/** Histórico de lotação do funcionário (mais recente primeiro), com a situação quando há Medicina. */
export async function listEmployeeAssignmentChanges(
  ctx: TenantContext,
  employeeId: string,
  today: string,
): Promise<AssignmentChangeView[]> {
  return actorTx(ctx, async (tx) => {
    const orgId = ctx.tenantId;
    const [employee] = await tx
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.orgId, orgId), eq(employees.id, employeeId)))
      .limit(1);
    if (!employee) throw new NotFoundError();
    const rows = await tx
      .select()
      .from(changes)
      .where(and(eq(changes.orgId, orgId), eq(changes.employeeId, employeeId)))
      .orderBy(desc(changes.effectiveOn), desc(changes.recordedAt), desc(changes.id));
    const medicine = new Map<string, boolean>();
    for (const companyId of new Set(rows.map((r) => r.companyId)))
      medicine.set(companyId, await medicineEnabledTx(tx, orgId, companyId));
    const derived = await deriveTx(tx, orgId, [employeeId], today);
    const assessmentRows = rows.length
      ? await tx
          .select({
            id: assessments.id,
            changeId: assessments.changeId,
            kind: assessments.kind,
            outcome: assessments.outcome,
            previousRisks: assessments.previousRisks,
            newRisks: assessments.newRisks,
            recordedAt: assessments.recordedAt,
          })
          .from(assessments)
          .where(
            and(
              eq(assessments.orgId, orgId),
              inArray(
                assessments.changeId,
                rows.map((r) => r.id),
              ),
            ),
          )
          .orderBy(asc(assessments.recordedAt), asc(assessments.id))
      : [];
    const { gesNames, roleTitles } = await namesTx(
      tx,
      orgId,
      rows.flatMap((r) => [
        r.previousGesId,
        r.newGesId,
        r.previousJobRoleId,
        r.newJobRoleId,
      ]),
    );
    return rows.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      previousCompanyId: r.previousCompanyId,
      previousGesId: r.previousGesId,
      previousGesName: r.previousGesId ? (gesNames.get(r.previousGesId) ?? null) : null,
      previousJobRoleId: r.previousJobRoleId,
      previousJobRoleTitle: r.previousJobRoleId
        ? (roleTitles.get(r.previousJobRoleId) ?? null)
        : null,
      newGesId: r.newGesId,
      newGesName: r.newGesId ? (gesNames.get(r.newGesId) ?? null) : null,
      newJobRoleId: r.newJobRoleId,
      newJobRoleTitle: r.newJobRoleId ? (roleTitles.get(r.newJobRoleId) ?? null) : null,
      effectiveOn: r.effectiveOn,
      recordedAt: r.recordedAt.toISOString(),
      assessments: assessmentRows
        .filter((a) => a.changeId === r.id)
        .map((a) => ({
          id: a.id,
          kind: a.kind,
          outcome: a.outcome,
          previousRisks: a.previousRisks ?? null,
          newRisks: a.newRisks ?? null,
          recordedAt: a.recordedAt.toISOString(),
        })),
      riskChange: medicine.get(r.companyId) ? (derived.get(r.id) ?? null) : null,
      origin: r.origin,
    }));
  });
}

/**
 * Pendências de mudança de riscos da empresa (painel, `/pending-items`, cronograma anual), na
 * transação do chamador. Empresa sem Medicina: nenhuma.
 */
export async function companyRiskChangesTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  today: string,
): Promise<RiskChangeView[]> {
  if (!(await medicineEnabledTx(tx, orgId, companyId))) return [];
  const rows = await tx
    .select({ employeeId: changes.employeeId })
    .from(changes)
    .where(and(eq(changes.orgId, orgId), eq(changes.companyId, companyId)));
  const derived = await deriveTx(
    tx,
    orgId,
    rows.map((r) => r.employeeId),
    today,
  );
  return [...derived.values()].filter((v) => v.companyId === companyId);
}

/**
 * Simulação (só leitura): os riscos mudam se o funcionário for para o GES/função informado, na
 * MESMA empresa? Nada é gravado. Sem o módulo de Medicina, `null`.
 */
export async function previewAssignmentRiskChange(
  ctx: TenantContext,
  employeeId: string,
  target: { gesId: string | null; jobRoleId: string | null },
): Promise<{ medicine: boolean; comparison: RiskComparison | null }> {
  return actorTx(ctx, async (tx) => {
    const orgId = ctx.tenantId;
    const [employee] = await tx
      .select({
        companyId: employees.companyId,
        gesId: employees.gesId,
        jobRoleId: employees.jobRoleId,
      })
      .from(employees)
      .where(and(eq(employees.orgId, orgId), eq(employees.id, employeeId)))
      .limit(1);
    if (!employee) throw new NotFoundError();
    if (target.gesId) {
      const [g] = await tx
        .select({ id: ges.id })
        .from(ges)
        .where(
          and(
            eq(ges.orgId, orgId),
            eq(ges.id, target.gesId),
            eq(ges.companyId, employee.companyId),
          ),
        )
        .limit(1);
      if (!g) throw new ReferenceNotFoundError("ges");
    }
    if (target.jobRoleId) {
      if (!target.gesId) throw new ReferenceNotFoundError("job_role");
      const [link] = await tx
        .select({ id: gesJobRoles.id })
        .from(gesJobRoles)
        .where(
          and(
            eq(gesJobRoles.orgId, orgId),
            eq(gesJobRoles.gesId, target.gesId),
            eq(gesJobRoles.jobRoleId, target.jobRoleId),
          ),
        )
        .limit(1);
      if (!link) throw new ReferenceNotFoundError("job_role");
    }
    if (!(await medicineEnabledTx(tx, orgId, employee.companyId)))
      return { medicine: false, comparison: null };
    return {
      medicine: true,
      comparison: await compareTx(tx, orgId, {
        companyId: employee.companyId,
        previousCompanyId: employee.companyId,
        previousGesId: employee.gesId,
        previousJobRoleId: employee.jobRoleId,
        newGesId: target.gesId,
        newJobRoleId: target.jobRoleId,
      }),
    };
  });
}

/**
 * Avaliação do coordenador em vigor (D5.5): exige ou dispensa o exame, com justificativa. Só
 * inclusão; a mais recente prevalece. O banco repete a regra (policy de autoria).
 */
export async function recordRiskChangeAssessment(
  ctx: TenantContext,
  changeId: string,
  values: RiskChangeAssessmentValues,
  today: string,
): Promise<RiskChangeView> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.assignment_changes.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        const orgId = ctx.tenantId;
        const [change] = await tx
          .select()
          .from(changes)
          .where(and(eq(changes.orgId, orgId), eq(changes.id, changeId)))
          .limit(1);
        if (!change) throw new NotFoundError();
        if (!(await medicineEnabledTx(tx, orgId, change.companyId)))
          throw new ForbiddenError("Serviço não habilitado para esta empresa.");
        // Mesma regra das outras ações do coordenador (vínculo verificado + designação em vigor).
        const { medicoId } = await assertActorIsCompanyCoordinator(
          tx,
          ctx,
          change.companyId,
        );
        const [system] = await tx
          .select({ outcome: assessments.outcome })
          .from(assessments)
          .where(
            and(
              eq(assessments.orgId, orgId),
              eq(assessments.changeId, change.id),
              eq(assessments.kind, "system_comparison"),
            ),
          )
          .orderBy(desc(assessments.recordedAt))
          .limit(1);
        await tx.insert(assessments).values({
          orgId,
          companyId: change.companyId,
          changeId: change.id,
          kind: values.kind,
          outcome: system?.outcome ?? "unknown",
          justification: values.justification,
          medicoId,
          actorUserId: ctx.userId,
        });
        const derived = await deriveTx(tx, orgId, [change.employeeId], today);
        return derived.get(change.id)!;
      }),
  );
}

/**
 * Mudança com exigência em aberto pelas avaliações (a mesma regra de `requirementOf`): a do médico
 * mais recente prevalece (dispensa = terminal; exigência = aberta); sem a do médico, a comparação
 * do sistema mais recente (`unchanged` e `company_change` = terminal; `changed`, `unknown` ou sem
 * comparação = aberta). "Mais recente" = maior `(recorded_at, id)`, o mesmo desempate da carga de
 * `deriveTx` (no mesmo milissegundo o domínio segue essa ordem). O exame que cumpre a mudança é
 * casado depois, em `deriveRiskChanges` (casamento guloso por trabalhador): isto é a condição
 * necessária, na consulta. Usado pela lista abaixo e pelo `exists` do sino.
 */
export function riskChangeRequirementOpen(orgId: string, changeId: SQLWrapper): SQL {
  const latest = (open: SQL, kinds: SQL) => sql`(
    select ${open} from public.assignment_change_risk_assessments a
    where a.org_id = ${orgId} and a.change_id = ${changeId} and a.kind in (${kinds})
    order by a.recorded_at desc, a.id desc limit 1
  )`;
  return sql`coalesce(
    ${latest(sql`a.kind = 'medical_required'`, sql`'medical_waiver', 'medical_required'`)},
    ${latest(sql`a.outcome not in ('unchanged', 'company_change')`, sql`'system_comparison'`)},
    true
  )`;
}

/**
 * Pendências de mudança de riscos do escritório (`/pending-items`): só empresas com Medicina e
 * só o que a RLS do ator mostra. Nome do trabalhador, prazo e situação; nada clínico. Dispensa e
 * "não exigido" saem na consulta; o "realizado" depende do casamento de exames do domínio.
 */
export async function orgRiskChangePendingsTx(
  tx: TenantTransaction,
  orgId: string,
  today: string,
): Promise<(RiskChangeView & { employeeName: string })[]> {
  const candidates = await tx
    .select({
      changeId: changes.id,
      employeeId: changes.employeeId,
      employeeName: employees.fullName,
    })
    .from(changes)
    .innerJoin(
      employees,
      and(eq(employees.id, changes.employeeId), eq(employees.orgId, orgId)),
    )
    .innerJoin(
      companyModules,
      and(
        eq(companyModules.orgId, orgId),
        eq(companyModules.companyId, changes.companyId),
        eq(companyModules.module, "medicine"),
        eq(companyModules.enabled, true),
      ),
    )
    .where(and(eq(changes.orgId, orgId), riskChangeRequirementOpen(orgId, changes.id)));
  if (!candidates.length) return [];
  const nameOf = new Map(candidates.map((c) => [c.employeeId, c.employeeName]));
  const open = new Set(candidates.map((c) => c.changeId));
  // A situação usa TODAS as mudanças do trabalhador (a seguinte limita o exame com atraso).
  const derived = await deriveTx(tx, orgId, [...nameOf.keys()], today);
  return [...derived.values()]
    .filter(
      (v) => open.has(v.changeId) && PENDING_RISK_CHANGE_STATUSES.includes(v.status),
    )
    .map((v) => ({ ...v, employeeName: nameOf.get(v.employeeId)! }))
    .sort((a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999"));
}
