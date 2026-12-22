import Link from "next/link";

function parseCount(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

const NEXT_STEP = "Agora exclua o risco na lista de riscos desta versão.";

function versionMessage(replaced: number | null): string {
  if (!replaced) {
    return `Nova versão do GES criada. Nenhum PGR em rascunho usava a versão anterior, e os PGRs emitidos continuam com ela. ${NEXT_STEP}`;
  }
  const drafts = replaced === 1 ? "1 PGR em rascunho" : `${replaced} PGRs em rascunho`;
  return `Nova versão do GES criada e colocada no lugar da anterior em ${drafts}. Os PGRs emitidos continuam com a versão anterior. ${NEXT_STEP}`;
}

export function GesVersionNotice({ replacedInPgrs }: { replacedInPgrs?: string }) {
  return (
    <div
      role="status"
      className="rounded-field flex flex-col gap-1 border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-900"
    >
      <p className="font-semibold">{versionMessage(parseCount(replacedInPgrs))}</p>
      <Link href="#riscos" className="self-start font-semibold underline">
        Ir para os riscos desta versão
      </Link>
    </div>
  );
}
