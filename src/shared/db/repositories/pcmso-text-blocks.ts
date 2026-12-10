import "server-only";

import { and, desc, eq, max, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { NotFoundError } from "@/shared/errors/not-found-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import { medicos } from "../schema/medicos";
import {
  pcmsoTextBlocks as blocks,
  type PcmsoTextBlock,
} from "../schema/pcmso-text-blocks";
import { assertCompanyModuleTx } from "./company-modules";
import { auditedTenantWrite } from "./audited-write";
import { assertActorIsCompanyCoordinator } from "./medico-user-links";

export type TextBlockRow = PcmsoTextBlock & { authorName: string | null };

async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

async function assertCompany(tx: TenantTransaction, orgId: string, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
}

const row = {
  id: blocks.id,
  orgId: blocks.orgId,
  companyId: blocks.companyId,
  blockKey: blocks.blockKey,
  version: blocks.version,
  body: blocks.body,
  revertedToDefault: blocks.revertedToDefault,
  adoptedDefaultSha256: blocks.adoptedDefaultSha256,
  templateVersion: blocks.templateVersion,
  authoredByMedicoId: blocks.authoredByMedicoId,
  authoredByUser: blocks.authoredByUser,
  authoredAt: blocks.authoredAt,
  authorName: medicos.name,
};

const withAuthor = and(
  eq(medicos.id, blocks.authoredByMedicoId),
  eq(medicos.orgId, blocks.orgId),
);

/** Versão vigente (a mais recente) de cada bloco editado da empresa. */
export async function listCurrentTextBlocks(
  ctx: TenantContext,
  companyId: string,
): Promise<TextBlockRow[]> {
  return actorTx(ctx, async (tx) => {
    await assertCompany(tx, ctx.tenantId, companyId);
    return tx
      .selectDistinctOn([blocks.blockKey], row)
      .from(blocks)
      .leftJoin(medicos, withAuthor)
      .where(and(eq(blocks.orgId, ctx.tenantId), eq(blocks.companyId, companyId)))
      .orderBy(blocks.blockKey, desc(blocks.version));
  });
}

/** Todas as versões de um bloco, da mais recente à mais antiga (histórico). */
export async function listTextBlockHistory(
  ctx: TenantContext,
  companyId: string,
  key: string,
): Promise<TextBlockRow[]> {
  return actorTx(ctx, async (tx) => {
    await assertCompany(tx, ctx.tenantId, companyId);
    return tx
      .select(row)
      .from(blocks)
      .leftJoin(medicos, withAuthor)
      .where(
        and(
          eq(blocks.orgId, ctx.tenantId),
          eq(blocks.companyId, companyId),
          eq(blocks.blockKey, key),
        ),
      )
      .orderBy(desc(blocks.version));
  });
}

/**
 * Nova versão de um bloco editável. Só a conta vinculada ao coordenador com designação em vigor
 * hoje, médico com identidade verificada (NOB-109/NOB-158), em nome desse médico; a RLS repete a
 * regra. A versão é sequencial por (empresa, bloco), serializada por trava transacional.
 */
export async function insertTextBlock(
  ctx: TenantContext,
  companyId: string,
  input: {
    key: string;
    /** Texto da versão: o próprio do coordenador ou o texto padrão adotado. */
    body: string;
    revertToDefault: boolean;
    /** SHA-256 do texto padrão adotado; `null` em texto próprio. */
    adoptedDefaultSha256: string | null;
    templateVersion: string;
  },
): Promise<PcmsoTextBlock> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.pcmso_text_blocks.write_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        await assertCompany(tx, ctx.tenantId, companyId);
        const { medicoId } = await assertActorIsCompanyCoordinator(tx, ctx, companyId);
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`pcmso-text-blocks:${companyId}:${input.key}`}, 0))`,
        );
        const [{ last }] = await tx
          .select({ last: max(blocks.version) })
          .from(blocks)
          .where(
            and(
              eq(blocks.orgId, ctx.tenantId),
              eq(blocks.companyId, companyId),
              eq(blocks.blockKey, input.key),
            ),
          );
        const [created] = await tx
          .insert(blocks)
          .values({
            orgId: ctx.tenantId,
            companyId,
            blockKey: input.key,
            version: (last ?? 0) + 1,
            body: input.body,
            revertedToDefault: input.revertToDefault,
            adoptedDefaultSha256: input.adoptedDefaultSha256,
            templateVersion: input.templateVersion,
            authoredByMedicoId: medicoId,
            authoredByUser: ctx.userId,
          })
          .returning();
        return created;
      }),
  );
}
