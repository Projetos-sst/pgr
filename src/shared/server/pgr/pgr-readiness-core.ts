import "server-only";
import { getPgrDocumentSource } from "@/shared/db/repositories/pgr-frozen-versions";
import { pgrSnapshotHash } from "@/shared/domains/pgr/pgr-docx/snapshot-hash";
import { getPgrById } from "@/shared/db/repositories/pgr";
import { countOpenInternalCommunications } from "@/shared/db/repositories/medical-pgr-communications";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { checkPgrReadiness } from "@/shared/domains/pgr/pgr-readiness";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { pgrExemptInForce } from "./pgr-exemption-core";
import { isPgrLocked } from "./pgr-lock";
/** Mesmo hash da versão do documento (mora no repositório, junto da leitura da fonte). */
export { pgrSnapshotHash };
/**
 * Contexto da conferência que depende do banco (empresa, dispensa e trava). O editor e a
 * emissão final usam o mesmo, para a mesma pendência não ser aviso numa tela e bloqueio na outra.
 */
export async function pgrReadinessLinks(
  orgId: string,
  pgrId: string,
  companyId: string | null,
) {
  const exemptionDeclared = companyId ? await pgrExemptInForce(orgId, companyId) : false;
  const locked = await isPgrLocked(orgId, pgrId);
  return { companyId, exemptionDeclared, locked };
}

export async function getPgrReadiness(orgId: string, pgrId: string) {
  const id = requiredUuid("PGR inválido.").parse(pgrId);
  const [source, head] = await Promise.all([
    // PGR assinado/publicado: confere a versão congelada (a que o documento usa).
    getPgrDocumentSource(orgId, id),
    // Só para os links das pendências de cadastro da empresa (leitura já existente, `withOrg`).
    getPgrById(orgId, id),
  ]);
  if (!source) throw new NotFoundError();
  const { snapshot } = source;
  const report = checkPgrReadiness(
    snapshot.consolidated,
    snapshot.extras,
    snapshot.methodology.classificationBands,
    await pgrReadinessLinks(orgId, id, head?.companyId ?? null),
  );
  // §13, resíduo 10: comunicação da Medicina ao PGR desta empresa ainda em aberto vira AVISO (nunca
  // bloqueia e não entra no hash da fonte). Só a contagem; o conteúdo fica na tela da comunicação.
  const openCommunications = head?.companyId
    ? await countOpenInternalCommunications(orgId, head.companyId)
    : 0;
  if (head?.companyId && openCommunications > 0) {
    report.issues.push({
      code: "medical_communications_open",
      severity: "warning",
      message: `${openCommunications} comunicação(ões) da Medicina do Trabalho a este PGR em aberto. Confira e registre a resposta antes de emitir.`,
      context: "Comunicação da Medicina",
      href: `/companies/${head.companyId}/pgr-communications`,
      linkLabel: "Abrir comunicações",
    });
    report.warningCount += 1;
  }
  return { ...report, sourceSha256: pgrSnapshotHash(snapshot) };
}
