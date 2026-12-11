import "server-only";

import { randomInt } from "node:crypto";

import { and, desc, eq, inArray, ne, notInArray, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { eventStatusLabel } from "@/shared/domains/esocial/events";
import {
  S2220_RETIFICATION_MESSAGE,
  s2220BlockedMessage,
  s2220DtAsoOf,
  s2220EligibilityProblems,
  s2220ExamLockKey,
  s2220ProblemFields,
  s2220ResequenceEventId,
  s2220WithEventId,
} from "@/shared/domains/esocial/s2220";
import {
  ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE,
  signedCurrentRows,
} from "@/shared/domains/medicine/aso-signed";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";

import {
  asoSignedDocuments,
  employees,
  esocialEvents,
  healthExams,
  type EsocialEvent,
} from "../schema";
import { withOrg, type TenantTransaction } from "../with-org";
import { signedAsosOfExamForS2220Tx } from "./aso";
import { auditedTenantWrite } from "./audited-write";

const WRITE_EVENT = "esocial.s2220.write_rejected";

/**
 * S-2220 gerado a partir do ASO assinado (NOB-140). Fica em `esocial_events` como rascunho
 * (`draft`), com `reference_id` = id do ASO assinado (`aso_signed_documents`). Nada é transmitido:
 * o lote simulado só pega eventos `pending`, e o rascunho nunca é marcado como enviado aqui.
 */

/** Matrícula e data de admissão do funcionário (o resto do vínculo vem dos fatos do ASO). */
export async function loadEmployeeS2220Facts(
  ctx: TenantContext,
  employeeId: string,
): Promise<{ registration: string | null; admissionDate: string | null }> {
  return withOrg(ctx.tenantId, async (tx) => {
    const [row] = await tx
      .select({
        registration: employees.registration,
        admissionDate: employees.admissionDate,
      })
      .from(employees)
      .where(and(eq(employees.orgId, ctx.tenantId), eq(employees.id, employeeId)))
      .limit(1);
    if (!row) throw new NotFoundError();
    return row;
  });
}

/**
 * `dtAso` dos S-2220 (qualquer situação) já gerados para ASOs de OUTROS exames do funcionário.
 * O sistema não modela contrato: funcionário = vínculo (limitação documentada).
 */
export async function listOtherS2220DtAsos(
  orgId: string,
  employeeId: string,
  examId: string,
): Promise<string[]> {
  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({ payload: esocialEvents.payload })
      .from(esocialEvents)
      .innerJoin(
        asoSignedDocuments,
        and(
          eq(asoSignedDocuments.orgId, esocialEvents.orgId),
          eq(asoSignedDocuments.id, esocialEvents.referenceId),
        ),
      )
      .innerJoin(
        healthExams,
        and(
          eq(healthExams.orgId, asoSignedDocuments.orgId),
          eq(healthExams.id, asoSignedDocuments.healthExamId),
        ),
      )
      .where(
        and(
          eq(esocialEvents.orgId, orgId),
          eq(esocialEvents.eventType, "S-2220"),
          eq(healthExams.employeeId, employeeId),
          ne(healthExams.id, examId),
        ),
      );
    return rows.flatMap((r) => {
      const dtAso = s2220DtAsoOf(r.payload);
      return dtAso ? [dtAso] : [];
    });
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

const MAX_ID_ATTEMPTS = 20;

/**
 * Id do evento único: o sequencial (5 últimas posições) é sorteado na geração; aqui, com lock
 * transacional pelo próprio Id (gerações concorrentes do mesmo Id se serializam), confere se outro
 * evento do tenant já usa o Id e sorteia outro sequencial se usar.
 */
async function uniqueEventIdTx(
  tx: TenantTransaction,
  orgId: string,
  eventId: string,
  ownIds: string[],
): Promise<string> {
  let candidate = eventId;
  for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt++) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`esocial-event-id:${orgId}:${candidate}`}, 0))`,
    );
    const [taken] = await tx
      .select({ id: esocialEvents.id })
      .from(esocialEvents)
      .where(
        and(
          eq(esocialEvents.orgId, orgId),
          sql`${esocialEvents.payload} like ${`%Id="${candidate}"%`}`,
          ownIds.length ? notInArray(esocialEvents.id, ownIds) : undefined,
        ),
      )
      .limit(1);
    if (!taken) return candidate;
    candidate = s2220ResequenceEventId(eventId, randomInt(1, 100000));
  }
  throw new Error("Não foi possível obter um Id único para o evento S-2220.");
}

/**
 * Grava o rascunho do S-2220 do ASO assinado, idempotente por ASO, numa transação travada pelo
 * EXAME (lock transacional por exame + exame lido com FOR SHARE, que espera o registro de um ASO
 * substituto):
 * - refaz a conferência de elegibilidade com os dados da transação (documento do exame, vigente,
 *   não substituído, efetivo e — fluxo B — não desatualizado, refeito aqui);
 * - relê os dados do exame AQUI (NOB-110, revisão integrada A2) e recusa se o carimbo deles não é o
 *   dos dados com que o XML foi montado e a desatualização do fluxo A foi conferida (edição do exame
 *   entre a conferência e a gravação): o rascunho gravado sempre corresponde ao exame travado;
 * - evento do mesmo ASO já fora de rascunho: recusa (o rascunho só é refeito enquanto rascunho);
 * - evento fora de rascunho de um ASO substituído do exame: recusa (seria retificação, com
 *   `indRetif` 2 + `nrRecibo`, que depende da transmissão, fora do escopo);
 * - rascunhos dos ASOs substituídos do exame são apagados;
 * - com rascunho, o XML é substituído no mesmo evento (sem versões do payload); senão, cria.
 * Devolve o XML gravado (o Id pode ter sido trocado para não colidir).
 */
export async function saveS2220Draft(
  ctx: TenantContext,
  input: {
    examId: string;
    signedAsoId: string;
    payload: string;
    eventId: string;
    /** Carimbo dos dados do exame usados no XML e na conferência (`asoExamFactsStamp`). */
    factsStamp: string;
  },
): Promise<{ id: string; replaced: boolean; xml: string; eventId: string }> {
  const orgId = ctx.tenantId;
  return auditedTenantWrite(orgId, WRITE_EVENT, () =>
    withOrg(orgId, async (tx) => {
      await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${s2220ExamLockKey(orgId, input.examId)}, 0))`,
      );
      const { items, factsStamp } = await signedAsosOfExamForS2220Tx(
        tx,
        ctx,
        input.examId,
      );
      const item = items.find((i) => i.id === input.signedAsoId);
      if (!item) throw new NotFoundError();
      const problems = s2220EligibilityProblems(item, {
        currentResolved: signedCurrentRows(items).length === 1,
      });
      if (problems.length)
        throw new ValidationError(
          s2220BlockedMessage(problems),
          s2220ProblemFields(problems),
        );
      if (factsStamp !== input.factsStamp)
        throw new ValidationError(ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE, {
          "exam.changed": ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE,
        });
      const otherIds = items.filter((i) => i.id !== input.signedAsoId).map((i) => i.id);

      const isS2220 = and(
        eq(esocialEvents.orgId, orgId),
        eq(esocialEvents.eventType, "S-2220"),
      );
      const rows = await tx
        .select({
          id: esocialEvents.id,
          status: esocialEvents.status,
          referenceId: esocialEvents.referenceId,
        })
        .from(esocialEvents)
        .where(
          and(
            isS2220,
            inArray(esocialEvents.referenceId, [input.signedAsoId, ...otherIds]),
          ),
        )
        .orderBy(desc(esocialEvents.createdAt));
      const own = rows.filter((r) => r.referenceId === input.signedAsoId);
      const beyondDraft = own.find((r) => r.status !== "draft");
      if (beyondDraft) {
        const message = `Já existe um S-2220 deste ASO na situação "${eventStatusLabel(beyondDraft.status)}". O rascunho só é gerado de novo enquanto o evento for rascunho.`;
        throw new ValidationError(message, { "event.status": message });
      }
      if (rows.some((r) => r.referenceId !== input.signedAsoId && r.status !== "draft"))
        throw new ValidationError(S2220_RETIFICATION_MESSAGE, {
          "event.retification": S2220_RETIFICATION_MESSAGE,
        });
      if (otherIds.length > 0)
        await tx
          .delete(esocialEvents)
          .where(
            and(
              isS2220,
              eq(esocialEvents.status, "draft"),
              inArray(esocialEvents.referenceId, otherIds),
            ),
          );

      const eventId = await uniqueEventIdTx(
        tx,
        orgId,
        input.eventId,
        own.map((r) => r.id),
      );
      const xml = s2220WithEventId(input.payload, input.eventId, eventId);
      const [draft, ...duplicates] = own;
      if (draft) {
        await tx
          .update(esocialEvents)
          .set({ payload: xml, inputStamp: input.factsStamp, updatedAt: new Date() })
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
        return { id: draft.id, replaced: true, xml, eventId };
      }
      const [row] = await tx
        .insert(esocialEvents)
        .values({
          orgId,
          eventType: "S-2220",
          payload: xml,
          referenceId: input.signedAsoId,
          status: "draft",
          // A2: dados de entrada do rascunho; a leitura compara com os de hoje (`stale`).
          inputStamp: input.factsStamp,
        })
        .returning({ id: esocialEvents.id });
      return { id: row.id, replaced: false, xml, eventId };
    }),
  );
}
