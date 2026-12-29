import "server-only";

import { getPgrDocumentSource } from "@/shared/db/repositories/pgr-frozen-versions";
import { buildPgrHtml, type PgrPdfOptions } from "@/shared/domains/pgr/pgr-pdf-template";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import { slugifyFileName } from "@/shared/integrations/storage/documents-storage";
import { dateInSaoPaulo, todayInSaoPaulo } from "@/shared/dates";
import { assertPgrEmissionAllowed } from "@/shared/server/commercial/emission-gate";
import {
  assertPgrApprovalCurrent,
  currentPgrApprovalState,
} from "@/shared/server/pgr/document-approval-core";
import { frozenNotice } from "@/shared/server/platform/pgr-docx-core";

export type GeneratedReport = { fileName: string; pdf: Buffer };

export type PgrPdfInput = Omit<PgrPdfOptions, "generatedAt">;

/**
 * Nome legível para quem baixa: `pgr-<empresa>-<unidade>-<data>.pdf`. O UUID do PGR
 * não entra — não diz nada para o usuário e o arquivo acaba salvo em disco/e-mail.
 */
function buildPgrPdfFileName(
  data: { pgr: { companyName: string; workUnitName: string | null } },
  generatedAt: string,
): string {
  const parts = ["pgr", data.pgr.companyName, data.pgr.workUnitName, generatedAt].filter(
    (part): part is string => Boolean(part && part.trim()),
  );
  return slugifyFileName(`${parts.join(" ")}.pdf`);
}

/**
 * Gera o PDF do PGR (fatia #40). Reusa a leitura consolidada (fatia 022) — o HTML é
 * montado no servidor APÓS o gate de tenant (Princípio I) e enviado ao Gotenberg.
 * PGR inexistente/cross-tenant → NOT_FOUND; serviço de PDF ausente/falho →
 * REPORT_UNAVAILABLE (503, via `htmlToPdf`).
 *
 * NOB-130: PGR assinado ou publicado sai da versão congelada (`getPgrDocumentSource`), com a data
 * do congelamento e o aviso da versão, nunca dos dados atuais. O gate da aprovação vale para a
 * prévia (o documento que ainda vai ser emitido); o PGR já assinado é só recuperado. A prévia leva
 * a marca em todas as páginas.
 */
export async function generatePgrPdf(
  orgId: string,
  pgrId: string,
  options: PgrPdfInput = {},
): Promise<GeneratedReport> {
  const source = await getPgrDocumentSource(orgId, pgrId);
  if (!source) throw new NotFoundError();
  const { frozen } = source;
  const data = source.snapshot.consolidated;
  if (!frozen) await assertPgrApprovalCurrent(orgId, pgrId);
  await assertPgrEmissionAllowed({ orgId, pgrId });

  const locked = frozen !== null;
  const approval = locked ? null : await currentPgrApprovalState(orgId, pgrId);
  const generatedAt = frozen
    ? (dateInSaoPaulo(frozen.frozenAt) ?? todayInSaoPaulo())
    : todayInSaoPaulo();
  const neutralPlanStates = !locked && approval?.status !== "approved";
  const html = buildPgrHtml(data, {
    ...options,
    generatedAt,
    neutralPlanStates,
    locked,
    preview: !locked,
    frozenNotice: frozen ? frozenNotice(frozen) : null,
  });
  const pdf = await htmlToPdf(html);
  return { fileName: buildPgrPdfFileName(data, generatedAt), pdf };
}
