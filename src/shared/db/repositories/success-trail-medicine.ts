import "server-only";

import { sql } from "drizzle-orm";

import {
  criteriaCoverage,
  type CurrentCriterion,
} from "@/shared/domains/medicine/interpretation-criteria";
import {
  pcmsoTextBlocksOnDefault,
  type CurrentPcmsoTextBlock,
} from "@/shared/domains/medicine/pcmso-text-template";
import type { CompanyTrailCounts } from "@/shared/domains/platform/trail-tracks";

import { identityVerified } from "../schema/clinical-actor";
import {
  coordinatorAssignmentInForceToday,
  saoPauloTodaySql,
} from "../schema/coordinator-in-force";
import { readFactGroup, type FactRead, type FactTx } from "./fact-group";

/**
 * Fatos da trilha da Medicina por empresa (F8 · M1, §4.1) — só leitura, só existência e
 * contagem. Lidos só no detalhe da empresa, num SAVEPOINT próprio (grupo `medicine`) da mesma
 * transação `withOrg` dos outros grupos:
 *
 * - 1 consulta agregada (uma linha por empresa, subconsultas escalares filtradas pela própria
 *   empresa — princípio 2) + 1 para os blocos atuais do texto-base + 1 para os exames do plano
 *   aprovado e os critérios. O número de consultas não cresce com o número de empresas.
 * - Os mesmos critérios das telas: coordenador "em vigor e único" (`coordinatorAssignmentInForceToday`),
 *   acesso clínico da conta do coordenador (o predicado de `actor_clinical_medico_ids`, com
 *   `identityVerified`), fonte não substituída,
 *   ASO vigente (não substituído), disponibilização e finalização não anuladas, critérios por
 *   `criteriaCoverage` e texto-base por `pcmsoTextBlocksOnDefault`.
 * - Sigilo: nenhuma coluna clínica é lida (aptidão, conclusão, prontuário, texto de critério). O
 *   id da conta do coordenador só decide, no servidor, se quem pede é o coordenador; não sai no
 *   payload.
 */

type Counts = Partial<CompanyTrailCounts>;

export type MedicineFacts = {
  byCompany: Map<string, Counts>;
  /**
   * Conta vinculada do coordenador em vigor (único) que passa no gate clínico (vínculo efetivo e
   * identidade válida), por empresa: só ela age nas etapas do coordenador.
   */
  coordinatorUser: Map<string, string>;
};

const OPERATION = "platform.onboarding.company_facts";

const idList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

type AggregateRow = {
  companyId: string;
  coordinatorUserId: string | null;
} & Record<
  | "medPhysicians"
  | "medCoordinatorsInForce"
  | "medCoordinatorLinked"
  | "medRiskSources"
  | "medRiskEntries"
  | "medRisksValidated"
  | "medRiskAbsences"
  | "medRiskAuthorizer"
  | "medRiskProfessionals"
  | "medPlansPrepared"
  | "medPlansApproved"
  | "medActionCycles"
  | "medExams"
  | "medAsoCurrent"
  | "medAsoDelivered"
  | "medReportsFinalized"
  | "medSignedOver12Months"
  | "medExemptionDeclared",
  number
>;

function aggregate(sp: FactTx, orgId: string, ids: readonly string[]) {
  const today = saoPauloTodaySql;
  const liveSource = (alias: string) =>
    sql.raw(`not exists (select 1 from public.medical_risk_sources n
        where n.org_id = ${alias}.org_id and n.supersedes_source_id = ${alias}.id)`);
  const coordinatorLink = sql`from public.pcmso_coordinator_assignments a
        join public.medico_user_links l on l.org_id = a.org_id and l.medico_id = a.medico_id
          and l.revoked_at is null
        where a.org_id = co.org_id and a.company_id = co.id
          and ${coordinatorAssignmentInForceToday("a")}`;
  // Acesso clínico efetivo da conta vinculada: o mesmo predicado de `actor_clinical_medico_ids`
  // (gate dos atos do coordenador), aplicado à conta do vínculo e não à sessão — médico ativo e
  // médico, conta membro do escritório, vínculo por convite ou reconfirmado, identidade válida.
  const clinicalAccess = sql`exists (select 1 from public.medicos vm
          join public.org_memberships om on om.org_id = vm.org_id and om.user_id = l.user_id
          where vm.id = l.medico_id and vm.org_id = l.org_id
            and vm.status = 'active' and vm.profession = 'physician')
        and (l.invitation_id is not null or exists (select 1
          from public.medico_link_reconfirmations rc
          where rc.org_id = l.org_id and rc.link_id = l.id and rc.user_id = l.user_id))
        and ${identityVerified(sql`l.org_id`, sql`l.medico_id`, sql`l.user_id`)}`;
  return sp.execute(sql`
    select co.id as "companyId",
      (select count(*)::int from public.medicos m
        where m.org_id = co.org_id and m.status = 'active' and m.profession = 'physician'
      ) as "medPhysicians",
      (select count(*)::int from public.pcmso_coordinator_assignments a
        where a.org_id = co.org_id and a.company_id = co.id and a.starts_on <= ${today}
          and (a.ends_on is null or a.ends_on >= ${today})
      ) as "medCoordinatorsInForce",
      (select count(*)::int ${coordinatorLink}) as "medCoordinatorLinked",
      (select l.user_id ${coordinatorLink} and ${clinicalAccess}
        order by l.user_id limit 1) as "coordinatorUserId",
      (select count(*)::int from public.medical_risk_sources s
        where s.org_id = co.org_id and s.company_id = co.id and ${liveSource("s")}
      ) as "medRiskSources",
      (select count(*)::int from public.medical_risk_entries e
        join public.medical_risk_sources s on s.id = e.source_id and s.org_id = e.org_id
        where e.org_id = co.org_id and e.company_id = co.id and ${liveSource("s")}
      ) as "medRiskEntries",
      (select count(*)::int from public.medical_risk_entries e
        join public.medical_risk_sources s on s.id = e.source_id and s.org_id = e.org_id
        where e.org_id = co.org_id and e.company_id = co.id and e.status = 'validated'
          and ${liveSource("s")}
      ) as "medRisksValidated",
      (select count(*)::int from public.medical_risk_absence_declarations d
        join public.medical_risk_sources s on s.id = d.source_id and s.org_id = d.org_id
        where d.org_id = co.org_id and d.company_id = co.id and ${liveSource("s")}
      ) as "medRiskAbsences",
      (select count(*)::int from public.company_risk_authorizers ra
        where ra.org_id = co.org_id and ra.company_id = co.id and ra.user_id is not null
      ) as "medRiskAuthorizer",
      (select count(*)::int from public.professional_risk_authorizations pa
        where pa.org_id = co.org_id and pa.company_id = co.id and pa.active = true
      ) as "medRiskProfessionals",
      (select count(*)::int from public.medical_exam_plans p
        where p.org_id = co.org_id and p.company_id = co.id and p.status in ('draft', 'approved')
      ) as "medPlansPrepared",
      (select count(*)::int from public.medical_exam_plans p
        where p.org_id = co.org_id and p.company_id = co.id and p.status = 'approved'
      ) as "medPlansApproved",
      (select count(*)::int from public.pcmso_action_cycles c
        where c.org_id = co.org_id and c.company_id = co.id and c.status in ('baselined', 'closed')
      ) as "medActionCycles",
      (select count(*)::int from public.health_exams h
        where h.org_id = co.org_id and h.company_id = co.id and h.annulled_at is null
      ) as "medExams",
      (select count(*)::int from public.aso_signed_documents s
        where s.org_id = co.org_id and s.company_id = co.id
          and not exists (select 1 from public.aso_signed_documents r
            where r.org_id = s.org_id and r.replaces_id = s.id)
      ) as "medAsoCurrent",
      (select count(*)::int from public.aso_deliveries d
        where d.org_id = co.org_id and d.company_id = co.id and d.kind = 'made_available'
          and not exists (select 1 from public.aso_deliveries v
            where v.org_id = d.org_id and v.voids_id = d.id)
      ) as "medAsoDelivered",
      (select count(*)::int from public.pcmso_analytical_report_events ev
        where ev.org_id = co.org_id and ev.company_id = co.id and ev.kind = 'finalized'
          and not exists (select 1 from public.pcmso_analytical_report_events v
            where v.org_id = ev.org_id and v.kind = 'voided' and v.voids_id = ev.id)
      ) as "medReportsFinalized",
      (select case when min(s.signed_on) <= (${today} - interval '12 months')::date
          then 1 else 0 end
        from public.pcmso_signed_documents s
        where s.org_id = co.org_id and s.company_id = co.id
      ) as "medSignedOver12Months",
      (select case when x.kind = 'declared' and x.valid_from <= ${today}
            and (x.valid_until is null or x.valid_until >= ${today}) then 1 else 0 end
        from public.company_pcmso_exemption_declarations x
        where x.org_id = co.org_id and x.company_id = co.id
        order by x.declared_at desc, x.id desc limit 1
      ) as "medExemptionDeclared"
    from public.companies co
    where co.org_id = ${orgId} and co.id in (${idList(ids)})
  `);
}

type TextBlockRow = {
  companyId: string;
  key: string;
  version: number;
  body: string | null;
  revertedToDefault: boolean;
  adoptedDefaultSha256: string | null;
  templateVersion: string;
};

/** Versão atual de cada bloco do texto-base (o mesmo critério de `listCurrentTextBlocks`). */
function currentTextBlocks(sp: FactTx, orgId: string, ids: readonly string[]) {
  return sp.execute(sql`
    select distinct on (b.company_id, b.block_key)
      b.company_id as "companyId", b.block_key as "key", b.version, b.body,
      b.reverted_to_default as "revertedToDefault",
      b.adopted_default_sha256 as "adoptedDefaultSha256",
      b.template_version as "templateVersion"
    from public.pcmso_text_blocks b
    where b.org_id = ${orgId} and b.company_id in (${idList(ids)})
    order by b.company_id, b.block_key, b.version desc
  `);
}

type ProcedureRow = {
  companyId: string;
  source: "plan" | "criteria";
  procedureCode: string;
  otherDescription: string | null;
};

/**
 * Exames mantidos no plano aprovado e procedimentos com critério registrado (o mesmo conjunto de
 * `approvedPlannedProcedures` e `currentCriteria`); a cobertura é decidida por `criteriaCoverage`.
 */
function planAndCriteria(sp: FactTx, orgId: string, ids: readonly string[]) {
  return sp.execute(sql`
    select i.company_id as "companyId", 'plan' as "source",
      i.procedure_code as "procedureCode", i.other_description as "otherDescription"
    from public.medical_exam_plan_items i
    join public.medical_exam_plans p on p.id = i.plan_id and p.org_id = i.org_id
    where i.org_id = ${orgId} and i.company_id in (${idList(ids)})
      and p.status = 'approved' and i.decision = 'kept'
    union all
    select distinct c.company_id, 'criteria', c.procedure_code, c.other_description
    from public.pcmso_interpretation_criteria c
    where c.org_id = ${orgId} and c.company_id in (${idList(ids)})
  `);
}

const rowsOf = <T>(result: unknown) => result as unknown as T[];

const NO_AUTHOR = { authorName: "", authoredAt: "" };

function textsPending(rows: readonly TextBlockRow[]): number {
  const blocks: CurrentPcmsoTextBlock[] = rows.map(({ companyId: _c, ...row }) => ({
    ...row,
    ...NO_AUTHOR,
  }));
  return pcmsoTextBlocksOnDefault(blocks).length;
}

function criteriaMissing(rows: readonly ProcedureRow[]): number {
  const planned = rows.filter((row) => row.source === "plan");
  const current = rows
    .filter((row) => row.source === "criteria")
    .map(
      (row): CurrentCriterion => ({
        id: "",
        procedureCode: row.procedureCode,
        otherDescription: row.otherDescription,
        version: 0,
        criteria: "",
        conduct: "",
        ...NO_AUTHOR,
      }),
    );
  return criteriaCoverage(planned, current).missing.length;
}

const byCompanyOf = <T extends { companyId: string }>(rows: readonly T[]) => {
  const map = new Map<string, T[]>();
  for (const row of rows)
    map.set(row.companyId, [...(map.get(row.companyId) ?? []), row]);
  return map;
};

/** Lê o grupo `medicine` para as empresas dadas, na transação corrente (3 consultas). */
export async function readMedicineFacts(
  tx: FactTx,
  orgId: string,
  ids: string[],
): Promise<FactRead<MedicineFacts>> {
  return readFactGroup(
    tx,
    "medicine",
    async (sp) => {
      const byCompany = new Map<string, Counts>();
      const coordinatorUser = new Map<string, string>();
      if (ids.length === 0) return { byCompany, coordinatorUser };
      // Sequenciais: a transação usa uma conexão só.
      const rows = rowsOf<AggregateRow>(await aggregate(sp, orgId, ids));
      const texts = byCompanyOf(
        rowsOf<TextBlockRow>(await currentTextBlocks(sp, orgId, ids)),
      );
      const procedures = byCompanyOf(
        rowsOf<ProcedureRow>(await planAndCriteria(sp, orgId, ids)),
      );
      for (const { companyId, coordinatorUserId, ...counts } of rows) {
        if (coordinatorUserId) coordinatorUser.set(companyId, coordinatorUserId);
        // Verificado = a conta do coordenador passa no gate clínico (o id dela não sai daqui).
        byCompany.set(companyId, {
          ...counts,
          medCoordinatorLinked: counts.medCoordinatorLinked > 0 ? 1 : 0,
          medCoordinatorVerified: coordinatorUserId ? 1 : 0,
          medSignedOver12Months: counts.medSignedOver12Months ?? 0,
          medExemptionDeclared: counts.medExemptionDeclared ?? 0,
          medTextsPending: textsPending(texts.get(companyId) ?? []),
          medCriteriaMissing: criteriaMissing(procedures.get(companyId) ?? []),
        });
      }
      return { byCompany, coordinatorUser };
    },
    OPERATION,
  );
}
