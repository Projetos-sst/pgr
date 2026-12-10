import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { eventStatusLabel } from "@/shared/domains/esocial/events";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import { employees, esocialEvents, type EsocialEvent } from "../schema";
import { withOrg } from "../with-org";
import { auditedTenantWrite } from "./audited-write";

const WRITE_EVENT = "esocial.s2220.write_rejected";

/**
 * S-2220 gerado a partir do ASO assinado (NOB-140). Fica em `esocial_events` como rascunho
 * (`draft`), com `reference_id` = id do ASO assinado (`aso_signed_documents`). Nada é transmitido:
 * o lote simulado só pega eventos `pending`, e o rascunho nunca é marcado como enviado aqui.
 */

/** Matrícula do funcionário (o resto do vínculo vem dos fatos do ASO). */
export async function loadEmployeeRegistration(
  ctx: TenantContext,
  employeeId: string,
): Promise<string | null> {
  return withOrg(ctx.tenantId, async (tx) => {
    const [row] = await tx
      .select({ registration: employees.registration })
      .from(employees)
      .where(and(eq(employees.orgId, ctx.tenantId), eq(employees.id, employeeId)))
      .limit(1);
    if (!row) throw new NotFoundError();
    return row.registration;
  });
}

/** Evento S-2220 mais recente ligado ao ASO assinado (qualquer situação); `null` sem evento. */
export async function getS2220EventForSignedAso(
  orgId: string,
  signedAsoId: string,
): Promise<EsocialEvent | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(esocialEvents)
      .where(
        and(
          eq(esocialEvents.orgId, orgId),
          eq(esocialEvents.eventType, "S-2220"),
          eq(esocialEvents.referenceId, signedAsoId),
        ),
      )
      .orderBy(desc(esocialEvents.createdAt))
      .limit(1);
    return row ?? null;
  });
}

/**
 * Grava o rascunho do S-2220 do ASO assinado, idempotente por ASO: com rascunho, o XML é
 * substituído no mesmo evento (a tabela não guarda versões do payload); sem evento, cria um
 * rascunho. Evento do mesmo ASO já fora de rascunho (pendente, enviado, aceito…) não é tocado: a
 * geração é recusada. Rascunhos de ASOs substituídos do mesmo exame (`staleSignedAsoIds`) são
 * apagados, para não ficar "pronto para envio" um S-2220 de ASO que não vale mais. O lock
 * transacional por ASO serializa gerações concorrentes (sem índice único na tabela).
 */
export async function saveS2220Draft(
  orgId: string,
  input: { signedAsoId: string; staleSignedAsoIds: string[]; payload: string },
): Promise<{ id: string; replaced: boolean }> {
  return auditedTenantWrite(orgId, WRITE_EVENT, () =>
    withOrg(orgId, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`esocial-s2220:${orgId}:${input.signedAsoId}`}, 0))`,
      );
      const isS2220 = and(
        eq(esocialEvents.orgId, orgId),
        eq(esocialEvents.eventType, "S-2220"),
      );
      const rows = await tx
        .select({ id: esocialEvents.id, status: esocialEvents.status })
        .from(esocialEvents)
        .where(and(isS2220, eq(esocialEvents.referenceId, input.signedAsoId)))
        .orderBy(desc(esocialEvents.createdAt));
      const beyondDraft = rows.find((r) => r.status !== "draft");
      if (beyondDraft) {
        const message = `Já existe um S-2220 deste ASO na situação "${eventStatusLabel(beyondDraft.status)}". O rascunho só é gerado de novo enquanto o evento for rascunho.`;
        throw new ValidationError(message, { "event.status": message });
      }
      if (input.staleSignedAsoIds.length > 0)
        await tx
          .delete(esocialEvents)
          .where(
            and(
              isS2220,
              eq(esocialEvents.status, "draft"),
              inArray(esocialEvents.referenceId, input.staleSignedAsoIds),
            ),
          );
      const [draft, ...duplicates] = rows;
      if (draft) {
        await tx
          .update(esocialEvents)
          .set({ payload: input.payload, updatedAt: new Date() })
          .where(and(isS2220, eq(esocialEvents.id, draft.id)));
        // Legado com mais de um rascunho do mesmo ASO: fica um só.
        if (duplicates.length > 0)
          await tx.delete(esocialEvents).where(
            and(
              isS2220,
              inArray(
                esocialEvents.id,
                duplicates.map((d) => d.id),
              ),
            ),
          );
        return { id: draft.id, replaced: true };
      }
      const [row] = await tx
        .insert(esocialEvents)
        .values({
          orgId,
          eventType: "S-2220",
          payload: input.payload,
          referenceId: input.signedAsoId,
          status: "draft",
        })
        .returning({ id: esocialEvents.id });
      return { id: row.id, replaced: false };
    }),
  );
}
