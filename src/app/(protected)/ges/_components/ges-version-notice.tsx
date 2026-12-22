import Link from "next/link";

function parseCount(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function versionMessage(replaced: number | null): string {
  if (!replaced) {
    return "Nova versão do GES criada. Nenhum PGR em rascunho usava a versão anterior; os PGRs emitidos continuam com ela.";
  }
  const drafts = replaced === 1 ? "1 PGR em rascunho" : `${replaced} PGRs em rascunho`;
  return `Nova versão do GES criada. Ela entrou no lugar da anterior em ${drafts}; os PGRs emitidos continuam com a versão anterior.`;
}

export function GesVersionNotice({ replacedInPgrs }: { replacedInPgrs?: string }) {
  return (
    <div
      role="status"
      className="rounded-field flex flex-col gap-1 border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-900"
    >
      <p className="font-semibold">{versionMessage(parseCount(replacedInPgrs))}</p>
      <Link href="#riscos" className="self-start font-semibold underline">
        Ir para os riscos
      </Link>
    </div>
  );
}
