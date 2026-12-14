import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import * as repo from "@/shared/db/repositories/medical-pgr-communications";
import {
  pgrCommunicationEventSchema,
  pgrCommunicationInputSchema,
} from "@/shared/domains/medicine/pgr-communication";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

const companyUuid = (id: string) => requiredUuid("Empresa inválida.").parse(id);
const communicationUuid = (id: string) => requiredUuid("Comunicação inválida.").parse(id);

/**
 * Comunicação da Medicina ao PGR (NOB-110, F6b, lacuna 9; NR-7 7.5.5, 7.5.19.4, 7.5.19.5 d):
 * núcleo comum da Server Action e do REST. Mesmo Zod e mesmo repositório nas duas superfícies.
 * Nenhum envio real (e-mail, eSocial): o envio ao PGR externo é só registrado.
 */
export async function listPgrCommunications(ctx: TenantContext, companyId: string) {
  return repo.listCompanyCommunications(ctx, companyUuid(companyId));
}

export async function getPgrCommunication(ctx: TenantContext, id: string) {
  return repo.getCommunication(ctx, communicationUuid(id));
}

export async function listPgrCommunicationScopes(ctx: TenantContext, companyId: string) {
  return repo.listCommunicationScopeOptions(ctx, companyUuid(companyId));
}

/** Só o coordenador do PCMSO em vigor (D9.1). Nunca automático (D9.6). */
export async function createPgrCommunication(
  ctx: TenantContext,
  companyId: string,
  input: unknown,
) {
  return repo.createCommunication(
    ctx,
    companyUuid(companyId),
    pgrCommunicationInputSchema.parse(input),
  );
}

export async function recordPgrCommunicationEvent(
  ctx: TenantContext,
  id: string,
  input: unknown,
) {
  return repo.recordCommunicationEvent(
    ctx,
    communicationUuid(id),
    pgrCommunicationEventSchema.parse(input),
    todayInSaoPaulo(),
  );
}
