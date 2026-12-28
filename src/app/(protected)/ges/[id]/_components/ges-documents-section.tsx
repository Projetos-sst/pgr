import { DocumentAttachmentsSection } from "../../../documents/_components/document-attachments-section";
import { withReturnTo } from "../../../_ui/return-to";

/**
 * Anexos do GED vinculados a este GES pela relação polimórfica
 * (`related_entity_type = "ges"`, issue #45).
 */
export function GesDocumentsSection({
  gesId,
  gesName,
  returnTo,
}: {
  gesId: string;
  gesName: string;
  returnTo?: string | null;
}) {
  const attachHref =
    `/documents/new?relatedEntityType=ges&relatedEntityId=${gesId}` +
    `&returnTo=${encodeURIComponent(withReturnTo(`/ges/${gesId}/edit`, returnTo ?? null))}` +
    `&returnLabel=${encodeURIComponent(gesName)}`;

  return (
    <DocumentAttachmentsSection
      relatedEntityType="ges"
      relatedEntityId={gesId}
      attachHref={attachHref}
      description="Documentos vinculados a este GES — laudos, PPPs, evidências técnicas."
    />
  );
}
