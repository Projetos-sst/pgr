import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  deletePsychosocialEvaluation,
  getPsychosocialEvaluation,
  loadPsychosocialEvaluationScreen,
  upsertPsychosocialEvaluation,
} from "@/shared/db/repositories/pgr-psychosocial-evaluation";
import { listMembershipsByOrg } from "@/shared/db/repositories/org-memberships";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import {
  psychosocialEvaluationInputSchema,
  type PsychosocialEvaluationRecord,
} from "@/shared/domains/pgr/psychosocial-evaluation";
import { NotFoundError } from "@/shared/errors/not-found-error";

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
  const [locked, recordedByName] = await Promise.all([
    isPgrLocked(ctx.tenantId, pgr),
    screen.record ? memberName(ctx.tenantId, screen.record.recordedBy) : null,
  ]);
  return { ...screen, locked, recordedByName };
}

async function memberName(orgId: string, userId: string): Promise<string> {
  const { rows } = await listMembershipsByOrg(orgId, { pageSize: 1000 });
  const member = rows.find((row) => row.userId === userId);
  const name = [member?.firstName, member?.lastName].filter(Boolean).join(" ").trim();
  return name || member?.email || "usuário removido da equipe";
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
