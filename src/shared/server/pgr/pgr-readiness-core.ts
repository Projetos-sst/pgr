import "server-only";
import { createHash } from "node:crypto";
import { getPgrGenerationSnapshot } from "@/shared/db/repositories/pgr-generation-snapshot";
import { getPgrById } from "@/shared/db/repositories/pgr";
import { countOpenInternalCommunications } from "@/shared/db/repositories/medical-pgr-communications";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { checkPgrReadiness } from "@/shared/domains/pgr/pgr-readiness";
import { pgrDocxTextsSha256 } from "@/shared/domains/pgr/pgr-docx/texts-hash";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { pgrExemptInForce } from "./pgr-exemption-core";
import { isPgrLocked } from "./pgr-lock";
export function pgrSnapshotHash(
  snapshot: NonNullable<Awaited<ReturnType<typeof getPgrGenerationSnapshot>>>,
) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        consolidated: snapshot.consolidated,
        extras: snapshot.extras,
        classificationBands: snapshot.methodology.classificationBands,
        textsSha256: pgrDocxTextsSha256(snapshot.textVersion?.overrides ?? {}),
      }),
    )
    .digest("hex");
}
export async function getPgrReadiness(orgId: string, pgrId: string) {
  const id = requiredUuid("PGR inválido.").parse(pgrId);
  const [snapshot, head] = await Promise.all([
    getPgrGenerationSnapshot(orgId, id),
    // Só para os links das pendências de cadastro da empresa (leitura já existente, `withOrg`).
    getPgrById(orgId, id),
  ]);
  if (!snapshot) throw new NotFoundError();
  const exemptionDeclared = head?.companyId
    ? await pgrExemptInForce(orgId, head.companyId)
    : false;
  const locked = await isPgrLocked(orgId, id);
  const report = checkPgrReadiness(
    snapshot.consolidated,
    snapshot.extras,
    snapshot.methodology.classificationBands,
    { companyId: head?.companyId ?? null, exemptionDeclared, locked },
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
