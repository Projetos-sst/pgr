import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getSignedAso } from "@/shared/db/repositories/aso";
import * as repo from "@/shared/db/repositories/esocial-events";
import type { EsocialEvent, EsocialEventType } from "@/shared/db/schema";
import { buildEsocialXml } from "@/shared/domains/esocial/builders";
import {
  esocialEventStatusView,
  eventTypeSchema,
  type ListFilters,
} from "@/shared/domains/esocial/events";
import type { S2220Problem } from "@/shared/domains/esocial/s2220";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { getS2220ForSignedAso } from "@/shared/server/esocial/s2220-core";

/**
 * Caminho genérico do eSocial (eventos, lote e relatório) com a regra central do S-2220 (NOB-110,
 * auditoria C-08). O S-2220 só nasce do ASO assinado (`s2220-core`: elegibilidade, carimbo,
 * conferência na transação); aqui:
 * - a geração genérica recusa o tipo S-2220;
 * - a leitura de um S-2220 exige o ASO assinado visível (tenant e módulo Medicina da empresa; sem
 *   ele, 404) e devolve `stale`/`staleReasons` do rascunho, como a tela do ASO;
 * - o relatório omite o XML de S-2220 sem acesso ou desatualizado (com o motivo no comentário);
 * - o lote passa pela regra de saída (`assertS2220ExportableTx`, no repositório).
 */

export const S2220_GENERIC_GENERATION_MESSAGE =
  "O S-2220 só é gerado a partir do ASO assinado do exame (Saúde ocupacional › exame › ASO), com a conferência de elegibilidade e dos dados de entrada. O caminho genérico do eSocial não gera S-2220.";

export type CheckedEsocialEvent = EsocialEvent & {
  /** Protocolo do lote (`null` sem lote): decide o rótulo honesto do detalhe. */
  protocolNumber: string | null;
  /** S-2220 em rascunho que não vale mais (mesma regra da tela do ASO); demais: `false`. */
  stale: boolean;
  staleReasons: S2220Problem[];
};

const FRESH = { stale: false, staleReasons: [] as S2220Problem[] };

/** Tipo de evento aceito na geração genérica (S-2220 → VALIDATION). */
export function genericEventType(type: unknown): EsocialEventType {
  const eventType = eventTypeSchema.parse(type) as EsocialEventType;
  if (eventType === "S-2220")
    throw new ValidationError(S2220_GENERIC_GENERATION_MESSAGE, {
      type: S2220_GENERIC_GENERATION_MESSAGE,
    });
  return eventType;
}

/** Gera e grava um evento pelo caminho genérico (status `pending`). */
export async function generateGenericEvent(
  ctx: TenantContext,
  type: unknown,
  input: unknown,
  referenceId?: string | null,
): Promise<{ id: string }> {
  const eventType = genericEventType(type);
  const payload = buildEsocialXml(eventType, input);
  return repo.createEvent(ctx.tenantId, {
    eventType,
    payload,
    referenceId: referenceId ?? null,
  });
}

/**
 * Situação de um S-2220 na leitura genérica: `null` quando o ASO assinado não é visível (sem ASO,
 * outro tenant, módulo Medicina desligado na empresa) — o XML não é mostrado.
 */
async function s2220View(
  ctx: TenantContext,
  event: Pick<EsocialEvent, "id" | "status" | "referenceId">,
): Promise<{ stale: boolean; staleReasons: S2220Problem[] } | null> {
  if (!event.referenceId) return null;
  const signed = await getSignedAso(ctx, event.referenceId).catch((error: unknown) => {
    if (error instanceof NotFoundError) return null;
    throw error;
  });
  if (!signed) return null;
  if (event.status !== "draft") return FRESH;
  const current = await getS2220ForSignedAso(ctx, signed.healthExamId, signed.id);
  if (!current || current.eventId !== event.id)
    return {
      stale: true,
      staleReasons: [
        {
          code: "draft.superseded",
          message: "Há rascunho mais recente do S-2220 deste ASO. Use o da tela do ASO.",
        },
      ],
    };
  return { stale: current.stale, staleReasons: current.staleReasons };
}

/** Evento do tenant pela leitura genérica, com a regra do S-2220 (404 sem acesso). */
export async function getEsocialEvent(
  ctx: TenantContext,
  id: string,
): Promise<CheckedEsocialEvent> {
  const row = await repo.getEvent(ctx.tenantId, id);
  if (!row) throw new NotFoundError();
  if (row.eventType !== "S-2220") return { ...row, ...FRESH };
  const view = await s2220View(ctx, row);
  if (!view) throw new NotFoundError();
  return { ...row, ...view };
}

/** Relatório: XMLs dos eventos filtrados num texto; S-2220 sem acesso ou desatualizado sem XML. */
export async function generateEsocialXmlReport(
  ctx: TenantContext,
  filters: ListFilters = {},
): Promise<string> {
  const rows = await repo.listEventsWithPayload(ctx.tenantId, filters);
  const parts: string[] = [];
  for (const r of rows) {
    // Rótulo honesto (revisão F12R): nunca `accepted`/`sent` cru num relatório que sai do sistema.
    const head = `${r.eventType} · ${esocialEventStatusView(r).label}`;
    if (r.eventType !== "S-2220") {
      parts.push(`<!-- ${head} -->\n${r.payload}`);
      continue;
    }
    const view = await s2220View(ctx, r);
    if (!view)
      parts.push(
        `<!-- ${head} · XML omitido: sem ASO assinado acessível (Medicina da empresa) -->`,
      );
    else if (view.stale)
      parts.push(
        `<!-- ${head} · XML omitido: rascunho desatualizado; gere novamente a partir do ASO -->`,
      );
    else parts.push(`<!-- ${head} -->\n${r.payload}`);
  }
  return `<!-- Relatório eSocial · ${rows.length} evento(s) -->\n${parts.join("\n")}`;
}
