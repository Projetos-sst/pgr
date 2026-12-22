import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import {
  PSYCHOSOCIAL_AGENT_TYPE,
  psychosocialEvaluationStatus,
  type PsychosocialEvaluationRecord,
  type PsychosocialEvaluationStatus,
  type PsychosocialEvaluationValues,
} from "@/shared/domains/pgr/psychosocial-evaluation";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { ges } from "../schema/ges";
import { pgrGes } from "../schema/pgr";
import {
  pgrGesPsychosocialEvaluations,
  type PgrGesPsychosocialEvaluation,
} from "../schema/pgr-psychosocial-evaluation";
import { psychosocialCampaigns } from "../schema/psychosocial";
import { risks } from "../schema/risks";
import { auditedTenantWrite } from "./audited-write";

const AUDIT_OP = "pgr.psychosocial_evaluation.write_rejected";

export type PgrGesPsychosocialState = {
  gesId: string;
  risks: { id: string; description: string; agentType: string }[];
  record: PsychosocialEvaluationRecord | null;
  status: PsychosocialEvaluationStatus;
};

function toRecord(
  row: PgrGesPsychosocialEvaluation,
  campaignName: string | null,
): PsychosocialEvaluationRecord {
  return {
    outcome: row.outcome,
    justification: row.justification,
    listeningMethod: row.listeningMethod,
    listeningDescription: row.listeningDescription,
    campaignId: row.campaignId,
    campaignName,
    confirmedBy: row.confirmedBy,
    confirmedOn: row.confirmedOn,
    recordedBy: row.recordedBy,
    recordedAt: new Date(row.recordedAt).toISOString(),
  };
}

async function assertGesInPgrTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
  gesId: string,
) {
  const [row] = await tx
    .select({ id: ges.id, workUnitId: ges.workUnitId })
    .from(pgrGes)
    .innerJoin(ges, and(eq(ges.id, pgrGes.gesId), eq(ges.orgId, orgId)))
    .where(and(eq(pgrGes.orgId, orgId), eq(pgrGes.pgrId, pgrId), eq(pgrGes.gesId, gesId)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

async function assertCampaignTx(
  tx: TenantTransaction,
  orgId: string,
  campaignId: string,
  workUnitId: string,
) {
  const [campaign] = await tx
    .select({
      id: psychosocialCampaigns.id,
      workUnitId: psychosocialCampaigns.workUnitId,
    })
    .from(psychosocialCampaigns)
    .where(
      and(
        eq(psychosocialCampaigns.orgId, orgId),
        eq(psychosocialCampaigns.id, campaignId),
      ),
    )
    .limit(1);
  if (!campaign || campaign.workUnitId !== workUnitId)
    throw new ValidationError(
      "A campanha precisa ser da mesma unidade de trabalho do GES.",
      {
        campaignId: "Escolha uma campanha da unidade de trabalho deste GES.",
      },
    );
}

async function assertNoPsychosocialRiskTx(
  tx: TenantTransaction,
  orgId: string,
  gesId: string,
) {
  const [risk] = await tx
    .select({ id: risks.id })
    .from(risks)
    .where(
      and(
        eq(risks.orgId, orgId),
        eq(risks.gesId, gesId),
        eq(risks.agentType, PSYCHOSOCIAL_AGENT_TYPE),
      ),
    )
    .limit(1);
  if (risk)
    throw new ValidationError(
      "Este GES já tem risco psicossocial no inventário: não dá para registrar fatores psicossociais não identificados.",
    );
}

async function campaignNamesTx(
  tx: TenantTransaction,
  orgId: string,
  campaignIds: string[],
): Promise<Map<string, string>> {
  if (campaignIds.length === 0) return new Map();
  const rows = await tx
    .select({ id: psychosocialCampaigns.id, name: psychosocialCampaigns.name })
    .from(psychosocialCampaigns)
    .where(
      and(
        eq(psychosocialCampaigns.orgId, orgId),
        inArray(psychosocialCampaigns.id, campaignIds),
      ),
    );
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function listPsychosocialRecordsByPgrTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<Map<string, PsychosocialEvaluationRecord>> {
  const rows = await tx
    .select()
    .from(pgrGesPsychosocialEvaluations)
    .where(
      and(
        eq(pgrGesPsychosocialEvaluations.orgId, orgId),
        eq(pgrGesPsychosocialEvaluations.pgrId, pgrId),
      ),
    );
  const campaignIds = rows.flatMap((r) => (r.campaignId ? [r.campaignId] : []));
  const names = await campaignNamesTx(tx, orgId, campaignIds);
  return new Map(
    rows.map((r) => [
      r.gesId,
      toRecord(r, r.campaignId ? (names.get(r.campaignId) ?? null) : null),
    ]),
  );
}

export async function loadPgrPsychosocialStatesTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<Map<string, PgrGesPsychosocialState>> {
  const links = await tx
    .select({ gesId: pgrGes.gesId })
    .from(pgrGes)
    .where(and(eq(pgrGes.orgId, orgId), eq(pgrGes.pgrId, pgrId)));
  const gesIds = links.map((l) => l.gesId);
  const states = new Map<string, PgrGesPsychosocialState>();
  if (gesIds.length === 0) return states;
  const [riskRows, records] = await Promise.all([
    tx
      .select({
        id: risks.id,
        gesId: risks.gesId,
        description: risks.description,
        agentType: risks.agentType,
      })
      .from(risks)
      .where(and(eq(risks.orgId, orgId), inArray(risks.gesId, gesIds))),
    listPsychosocialRecordsByPgrTx(tx, orgId, pgrId),
  ]);
  for (const gesId of gesIds) {
    const gesRisks = riskRows.filter((r) => r.gesId === gesId);
    const record = records.get(gesId) ?? null;
    states.set(gesId, {
      gesId,
      risks: gesRisks.map(({ id, description, agentType }) => ({
        id,
        description,
        agentType,
      })),
      record,
      status: psychosocialEvaluationStatus({ risks: gesRisks }, record),
    });
  }
  return states;
}

export type PsychosocialEvaluationScreen = {
  gesId: string;
  gesName: string;
  risks: { id: string; description: string }[];
  record: PsychosocialEvaluationRecord | null;
  status: PsychosocialEvaluationStatus;
  campaigns: { id: string; name: string }[];
};

export async function loadPsychosocialEvaluationScreen(
  orgId: string,
  pgrId: string,
  gesId: string,
): Promise<PsychosocialEvaluationScreen> {
  return withOrg(orgId, async (tx) => {
    const target = await assertGesInPgrTx(tx, orgId, pgrId, gesId);
    const [states, campaigns, [named]] = await Promise.all([
      loadPgrPsychosocialStatesTx(tx, orgId, pgrId),
      tx
        .select({ id: psychosocialCampaigns.id, name: psychosocialCampaigns.name })
        .from(psychosocialCampaigns)
        .where(
          and(
            eq(psychosocialCampaigns.orgId, orgId),
            eq(psychosocialCampaigns.workUnitId, target.workUnitId),
          ),
        )
        .orderBy(asc(psychosocialCampaigns.name)),
      tx.select({ name: ges.name }).from(ges).where(eq(ges.id, gesId)).limit(1),
    ]);
    const state = states.get(gesId);
    if (!state || !named) throw new NotFoundError();
    return {
      gesId,
      gesName: named.name,
      risks: state.risks
        .filter((r) => r.agentType === PSYCHOSOCIAL_AGENT_TYPE)
        .map(({ id, description }) => ({ id, description })),
      record: state.record,
      status: state.status,
      campaigns,
    };
  });
}

export async function getPsychosocialEvaluation(
  orgId: string,
  pgrId: string,
  gesId: string,
): Promise<PsychosocialEvaluationRecord | null> {
  return withOrg(orgId, async (tx) => {
    await assertGesInPgrTx(tx, orgId, pgrId, gesId);
    const records = await listPsychosocialRecordsByPgrTx(tx, orgId, pgrId);
    return records.get(gesId) ?? null;
  });
}

export async function upsertPsychosocialEvaluation(
  orgId: string,
  pgrId: string,
  gesId: string,
  values: PsychosocialEvaluationValues,
  recordedBy: string,
): Promise<PsychosocialEvaluationRecord> {
  return auditedTenantWrite(orgId, AUDIT_OP, () =>
    withOrg(orgId, async (tx) => {
      const target = await assertGesInPgrTx(tx, orgId, pgrId, gesId);
      await assertNoPsychosocialRiskTx(tx, orgId, gesId);
      if (values.campaignId)
        await assertCampaignTx(tx, orgId, values.campaignId, target.workUnitId);
      const campaignId =
        values.listeningMethod === "campaign" ? (values.campaignId ?? null) : null;
      const listeningDescription =
        values.listeningMethod === "campaign"
          ? null
          : (values.listeningDescription ?? null);
      const content = {
        outcome: "not_identified" as const,
        justification: values.justification,
        listeningMethod: values.listeningMethod,
        listeningDescription,
        campaignId,
        confirmedBy: values.confirmedBy,
        confirmedOn: values.confirmedOn,
        recordedBy,
        recordedAt: new Date(),
      };
      await tx
        .insert(pgrGesPsychosocialEvaluations)
        .values({ orgId, pgrId, gesId, ...content })
        .onConflictDoUpdate({
          target: [
            pgrGesPsychosocialEvaluations.orgId,
            pgrGesPsychosocialEvaluations.pgrId,
            pgrGesPsychosocialEvaluations.gesId,
          ],
          set: content,
        });
      const records = await listPsychosocialRecordsByPgrTx(tx, orgId, pgrId);
      const record = records.get(gesId);
      if (!record) throw new NotFoundError();
      return record;
    }),
  );
}

export async function deletePsychosocialEvaluation(
  orgId: string,
  pgrId: string,
  gesId: string,
): Promise<boolean> {
  return auditedTenantWrite(orgId, AUDIT_OP, () =>
    withOrg(orgId, async (tx) => {
      await assertGesInPgrTx(tx, orgId, pgrId, gesId);
      const rows = await tx
        .delete(pgrGesPsychosocialEvaluations)
        .where(
          and(
            eq(pgrGesPsychosocialEvaluations.orgId, orgId),
            eq(pgrGesPsychosocialEvaluations.pgrId, pgrId),
            eq(pgrGesPsychosocialEvaluations.gesId, gesId),
          ),
        )
        .returning({ id: pgrGesPsychosocialEvaluations.id });
      return rows.length > 0;
    }),
  );
}
