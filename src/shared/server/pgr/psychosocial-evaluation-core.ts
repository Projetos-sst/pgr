import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  deletePsychosocialEvaluation,
  getPsychosocialEvaluation,
  loadPsychosocialEvaluationScreen,
  upsertPsychosocialEvaluation,
} from "@/shared/db/repositories/pgr-psychosocial-evaluation";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import {
  psychosocialEvaluationInputSchema,
  type PsychosocialEvaluationRecord,
  type PsychosocialEvaluationScreenRecord,
} from "@/shared/domains/pgr/psychosocial-evaluation";
import { NotFoundError } from "@/shared/errors/not-found-error";

import { REMOVED_MEMBER_LABEL, memberNamesById } from "../platform/member-names";

import { assertPgrEditable, isPgrLocked } from "./pgr-lock";

const pgrUuid = requiredUuid("PGR inválido.");
const gesUuid = requiredUuid("GES inválido.");

export async function getPgrPsychosocialEvaluation(
  ctx: TenantContext,
  pgrId: string,
  gesId: string,
): Promise<PsychosocialEvaluationRecord | null> {
  return getPsychosocialEvaluation(
    ctx.tenantId,
    pgrUuid.parse(pgrId),
    gesUuid.parse(gesId),
  );
}

export async function getPgrPsychosocialScreen(
  ctx: TenantContext,
  pgrId: string,
  gesId: string,
) {
  const pgr = pgrUuid.parse(pgrId);
  const screen = await loadPsychosocialEvaluationScreen(
    ctx.tenantId,
    pgr,
    gesUuid.parse(gesId),
  );
  const [locked, record] = await Promise.all([
    isPgrLocked(ctx.tenantId, pgr),
    withRecordedByName(ctx.tenantId, screen.record),
  ]);
  return { ...screen, record, locked };
}

async function withRecordedByName(
  orgId: string,
  record: PsychosocialEvaluationRecord | null,
): Promise<PsychosocialEvaluationScreenRecord | null> {
  if (!record) return null;
  const names = await memberNamesById(orgId);
  return {
    ...record,
    recordedByName: names.get(record.recordedBy) ?? REMOVED_MEMBER_LABEL,
  };
}

export async function savePgrPsychosocialEvaluation(
  ctx: TenantContext,
  pgrId: string,
  gesId: string,
  raw: unknown,
): Promise<PsychosocialEvaluationRecord> {
  const pgr = pgrUuid.parse(pgrId);
  const ges = gesUuid.parse(gesId);
  await assertPgrEditable(ctx.tenantId, pgr);
  const values = psychosocialEvaluationInputSchema.parse(raw);
  return upsertPsychosocialEvaluation(ctx.tenantId, pgr, ges, values, ctx.userId);
}

export async function removePgrPsychosocialEvaluation(
  ctx: TenantContext,
  pgrId: string,
  gesId: string,
): Promise<{ gesId: string }> {
  const pgr = pgrUuid.parse(pgrId);
  const ges = gesUuid.parse(gesId);
  await assertPgrEditable(ctx.tenantId, pgr);
  const deleted = await deletePsychosocialEvaluation(ctx.tenantId, pgr, ges);
  if (!deleted) throw new NotFoundError();
  return { gesId: ges };
}
