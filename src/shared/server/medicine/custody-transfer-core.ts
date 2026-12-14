import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/medical-record-custody";
import {
  custodyEventSchema,
  openCustodyTransferSchema,
} from "@/shared/domains/medicine/custody-transfer";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

const uuid = (message: string) => (id: string) => requiredUuid(message).parse(id);
const companyUuid = uuid("Empresa inválida.");
const transferUuid = uuid("Termo de transferência inválido.");

/**
 * Termo de transferência de prontuários (NOB-110, F6b, lacuna 3; NR-7 7.6.1.2): núcleo comum da
 * Server Action e do REST. O termo da troca nasce no repositório do coordenador; aqui ficam a
 * leitura, os eventos e o termo manual de designações antigas.
 */
export async function listCompanyCustodyTransfers(ctx: TenantContext, companyId: string) {
  return repo.listCompanyCustodyTransfers(ctx, companyUuid(companyId));
}

export async function listAssignmentsWithoutTransfer(
  ctx: TenantContext,
  companyId: string,
) {
  return repo.listAssignmentsWithoutTransfer(ctx, companyUuid(companyId));
}

export async function getCustodyTransfer(ctx: TenantContext, id: string) {
  return repo.getCustodyTransfer(ctx, transferUuid(id));
}

export async function openManualCustodyTransfer(
  ctx: TenantContext,
  companyId: string,
  input: unknown,
) {
  return repo.openManualCustodyTransfer(
    ctx,
    companyUuid(companyId),
    openCustodyTransferSchema.parse(input),
  );
}

export async function recordCustodyTransferEvent(
  ctx: TenantContext,
  id: string,
  input: unknown,
) {
  return repo.recordCustodyTransferEvent(
    ctx,
    transferUuid(id),
    custodyEventSchema.parse(input),
  );
}
