import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import * as repo from "@/shared/db/repositories/medical-cat-notices";
import {
  catNoticeEventSchema,
  catNoticeInputSchema,
} from "@/shared/domains/medicine/cat-notice";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

const uuid = (message: string) => (id: string) => requiredUuid(message).parse(id);
const employeeUuid = uuid("Funcionário inválido.");
const companyUuid = uuid("Empresa inválida.");
const noticeUuid = uuid("Indicação de CAT inválida.");

/**
 * Indicação de CAT pelo médico (NOB-110, F6b, lacuna 10; NR-7 7.5.19.5 a–c, 7.5.19.6): núcleo
 * comum da Server Action e do REST. Não emite a CAT, não gera S-2210, não transmite nada.
 */
export async function listEmployeeCatNotices(ctx: TenantContext, employeeId: string) {
  return repo.listEmployeeCatNotices(ctx, employeeUuid(employeeId));
}

export async function listCompanyCatNotices(ctx: TenantContext, companyId: string) {
  return repo.listCompanyCatNotices(ctx, companyUuid(companyId));
}

export async function getCatNotice(ctx: TenantContext, id: string) {
  return repo.getCatNotice(ctx, noticeUuid(id));
}

/** O trabalhador vem do caminho (REST) e o corpo não pode trocá-lo. */
export async function createCatNotice(
  ctx: TenantContext,
  employeeId: string,
  input: unknown,
) {
  const body = (input ?? {}) as Record<string, unknown>;
  return repo.createCatNotice(
    ctx,
    catNoticeInputSchema.parse({ ...body, employeeId: employeeUuid(employeeId) }),
    todayInSaoPaulo(),
  );
}

export async function recordCatNoticeEvent(
  ctx: TenantContext,
  id: string,
  input: unknown,
) {
  return repo.recordCatNoticeEvent(
    ctx,
    noticeUuid(id),
    catNoticeEventSchema.parse(input),
  );
}
