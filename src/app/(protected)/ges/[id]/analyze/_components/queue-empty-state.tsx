import { EmptyState, PrimaryLink, SecondaryLink } from "@/app/(protected)/_ui/list";
import { returnLabel, withReturnTo } from "@/app/(protected)/_ui/return-to";

type QueueLink = { href: string; label: string };

function queueLinks(
  gesId: string,
  finished: boolean,
  returnTo: string | null,
): [QueueLink, QueueLink] {
  const ges = {
    href: withReturnTo(`/ges/${gesId}/edit`, returnTo),
    label: "Voltar ao GES",
  };
  const risks = {
    href: withReturnTo(`/ges/${gesId}/edit#riscos`, returnTo),
    label: "Ver riscos do GES",
  };
  if (returnTo)
    return [{ href: returnTo, label: returnLabel(returnTo, "Voltar") }, risks];
  return finished ? [risks, ges] : [ges, risks];
}

export function QueueEmptyState({
  gesId,
  finished,
  returnTo = null,
}: {
  gesId: string;
  finished: boolean;
  returnTo?: string | null;
}) {
  const [primary, secondary] = queueLinks(gesId, finished, returnTo);
  return (
    <EmptyState
      title={finished ? "Riscos do GES analisados" : "Nada a analisar"}
      message={
        finished
          ? "O que você confirmou já está no inventário do GES."
          : "Os riscos deste GES já têm análise e medidas."
      }
      action={
        <div className="flex flex-wrap justify-center gap-3">
          <PrimaryLink href={primary.href}>{primary.label}</PrimaryLink>
          <SecondaryLink href={secondary.href}>{secondary.label}</SecondaryLink>
        </div>
      }
    />
  );
}
