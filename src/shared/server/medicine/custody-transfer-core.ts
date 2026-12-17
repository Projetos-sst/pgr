import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import { getCompanyById } from "@/shared/db/repositories/companies";
import * as repo from "@/shared/db/repositories/medical-record-custody";
import {
  custodyEventSchema,
  openCustodyTransferSchema,
} from "@/shared/domains/medicine/custody-transfer";
import {
  buildCustodyTransferPdfHtml,
  custodyTransferPdfFileName,
} from "@/shared/domains/medicine/custody-transfer-pdf-template";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";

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

/**
 * PDF do termo (§13, resíduo 8): a mesma leitura da tela (mesmo acesso: Medicina na empresa;
 * outro tenant 404), sem a lista nominal e sem as notas dos eventos; só partes, data, contagens e
 * situação. Não é arquivado. Gotenberg fora → 503.
 */
export async function renderCustodyTransferPdf(
  ctx: TenantContext,
  id: string,
): Promise<{ fileName: string; pdf: Buffer }> {
  const view = await repo.getCustodyTransfer(ctx, transferUuid(id));
  const company = await getCompanyById(ctx.tenantId, view.companyId);
  if (!company) throw new NotFoundError();
  const html = buildCustodyTransferPdfHtml({
    company: {
      razaoSocial: company.razaoSocial,
      cnpj: company.cnpj,
      registrationType: company.registrationType,
      caepf: company.caepf,
    },
    transfer: {
      id: view.id,
      fromMedicoName: view.fromMedicoName,
      toMedicoName: view.toMedicoName,
      transferOn: view.transferOn,
      counts: view.counts,
      inventorySha256: view.inventorySha256,
      physicalArchiveNote: view.physicalArchiveNote,
      custodianNote: view.custodianNote,
      openedAt: view.openedAt,
      statusLabel: view.statusLabel,
      events: view.events.map((e) => ({ label: e.label, recordedAt: e.recordedAt })),
    },
    generatedOn: todayInSaoPaulo(),
  });
  return {
    fileName: custodyTransferPdfFileName(view),
    pdf: await htmlToPdf(html, "index.html"),
  };
}
