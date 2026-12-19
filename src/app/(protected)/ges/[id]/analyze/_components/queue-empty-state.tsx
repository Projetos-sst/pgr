import { EmptyState, PrimaryLink, SecondaryLink } from "@/app/(protected)/_ui/list";

export function QueueEmptyState({
  gesId,
  finished,
}: {
  gesId: string;
  finished: boolean;
}) {
  const gesHref = `/ges/${gesId}/edit`;
  const risksHref = `${gesHref}#riscos`;
  if (!finished) {
    return (
      <EmptyState
        title="Nada a analisar"
        message="Os riscos deste GES já têm análise e medidas."
        action={
          <div className="flex flex-wrap justify-center gap-3">
            <PrimaryLink href={gesHref}>Voltar ao GES</PrimaryLink>
            <SecondaryLink href={risksHref}>Ver riscos do GES</SecondaryLink>
          </div>
        }
      />
    );
  }
  return (
    <EmptyState
      title="Riscos do GES analisados"
      message="O que você confirmou já está no inventário do GES."
      action={
        <div className="flex flex-wrap justify-center gap-3">
          <PrimaryLink href={risksHref}>Ver riscos do GES</PrimaryLink>
          <SecondaryLink href={gesHref}>Voltar ao GES</SecondaryLink>
        </div>
      }
    />
  );
}
