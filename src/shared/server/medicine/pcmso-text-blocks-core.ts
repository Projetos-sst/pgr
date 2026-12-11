import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { isActorCompanyCoordinator } from "@/shared/db/repositories/medico-user-links";
import * as repo from "@/shared/db/repositories/pcmso-text-blocks";
import {
  getPcmsoTextBlock,
  PCMSO_TEXT_TEMPLATE_VERSION,
  pcmsoTextBlockInputSchema,
  pcmsoTextBlockKeySchema,
  pcmsoTextSha256,
  resolvePcmsoTextBlocks,
  type CurrentPcmsoTextBlock,
} from "@/shared/domains/medicine/pcmso-text-template";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

const companyUuid = (id: string) => requiredUuid("Empresa inválida.").parse(id);

const toCurrent = (row: repo.TextBlockRow): CurrentPcmsoTextBlock => ({
  key: row.blockKey,
  version: row.version,
  body: row.body,
  revertedToDefault: row.revertedToDefault,
  adoptedDefaultSha256: row.adoptedDefaultSha256,
  templateVersion: row.templateVersion,
  authorName: row.authorName ?? "",
  authoredAt: new Date(row.authoredAt).toISOString(),
});

/** Versões vigentes dos blocos editados da empresa (formato da composição e da conferência). */
export async function currentTextBlocks(ctx: TenantContext, companyId: string) {
  return (await repo.listCurrentTextBlocks(ctx, companyUuid(companyId))).map(toCurrent);
}

/**
 * Todos os blocos do texto-base, em ordem, com o texto efetivo e a proveniência, e se a conta
 * atual pode editar (coordenador em vigor, médico verificado). `canEdit` só orienta a tela: a
 * inclusão confere de novo no servidor e na RLS.
 */
export async function listTextBlocks(ctx: TenantContext, companyId: string) {
  const id = companyUuid(companyId);
  const current = await currentTextBlocks(ctx, id);
  const canEdit = await isActorCompanyCoordinator(ctx, id);
  return {
    templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
    canEdit,
    blocks: resolvePcmsoTextBlocks(current),
  };
}

/** Histórico (todas as versões) de um bloco editável, com o texto padrão do modelo. */
export async function textBlockHistory(
  ctx: TenantContext,
  companyId: string,
  key: string,
) {
  const parsed = pcmsoTextBlockKeySchema.parse(key);
  const definition = getPcmsoTextBlock(parsed)!;
  const rows = await repo.listTextBlockHistory(ctx, companyUuid(companyId), parsed);
  return {
    key: parsed,
    title: definition.title,
    reference: definition.reference,
    defaultBody: definition.defaultBody,
    templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
    versions: rows.map(toCurrent),
  };
}

/**
 * Nova versão de um bloco editável, só pelo coordenador em vigor (NOB-109). Na adoção expressa do
 * padrão, grava o texto padrão vigente do modelo e o SHA-256 dele: se o modelo mudar depois, o
 * documento segue com o texto adotado e a conferência volta a pedir revisão.
 */
export async function defineTextBlock(
  ctx: TenantContext,
  companyId: string,
  input: unknown,
) {
  const values = pcmsoTextBlockInputSchema.parse(input);
  const defaultBody = getPcmsoTextBlock(values.key)!.defaultBody;
  return repo.insertTextBlock(ctx, companyUuid(companyId), {
    key: values.key,
    body: values.revertToDefault ? defaultBody : values.body!,
    revertToDefault: values.revertToDefault,
    adoptedDefaultSha256: values.revertToDefault ? pcmsoTextSha256(defaultBody) : null,
    templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
  });
}
