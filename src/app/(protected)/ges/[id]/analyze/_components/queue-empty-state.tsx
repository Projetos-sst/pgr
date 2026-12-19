import { EmptyState, PrimaryLink, SecondaryLink } from "@/app/(protected)/_ui/list";

export function QueueEmptyState({
  gesId,
  finished,
}: {
  gesId: string;
  finished: boolean;
}) {
  if (!finished) {
    return (
      <EmptyState
        title="Nada a analisar"
        message="Os riscos deste GES já têm análise e medidas."
        action={
          <QueueLinks
            primary={{ href: `/ges/${gesId}/edit`, label: "Voltar ao GES" }}
            secondary={{ href: `/ges/${gesId}/edit#riscos`, label: "Ver riscos do GES" }}
          />
        }
      />
    );
  }
  return (
    <EmptyState
      title="Riscos do GES analisados"
      message="O que você confirmou já está no inventário do GES."
      action={
        <QueueLinks
          primary={{ href: `/ges/${gesId}/edit#riscos`, label: "Ver riscos do GES" }}
          secondary={{ href: `/ges/${gesId}/edit`, label: "Voltar ao GES" }}
        />
      }
    />
  );
}

type LinkTarget = { href: string; label: string };

function QueueLinks({
  primary,
  secondary,
}: {
  primary: LinkTarget;
  secondary: LinkTarget;
}) {
  return (
    <div className="flex flex-wrap justify-center gap-3">
      <PrimaryLink href={primary.href}>{primary.label}</PrimaryLink>
      <SecondaryLink href={secondary.href}>{secondary.label}</SecondaryLink>
    </div>
  );
}
