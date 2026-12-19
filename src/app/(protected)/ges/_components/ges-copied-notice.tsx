import Link from "next/link";

function parseSkipped(value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

export function GesCopiedNotice({
  skippedEpis,
  reviewHref = "#riscos",
  reviewLabel = "Ir para os riscos",
}: {
  skippedEpis?: string;
  reviewHref?: string;
  reviewLabel?: string;
}) {
  const skipped = parseSkipped(skippedEpis);
  return (
    <div
      role="status"
      className="rounded-field flex flex-col gap-1 border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-900"
    >
      <p className="font-semibold">
        GES copiado. Avalie os riscos e informe responsável e prazo das medidas.
      </p>
      {skipped > 0 ? (
        <p>
          {skipped === 1
            ? "1 EPI não foi copiado porque é do catálogo de outra empresa."
            : `${skipped} EPIs não foram copiados porque são do catálogo de outra empresa.`}
        </p>
      ) : null}
      <Link href={reviewHref} className="self-start font-semibold underline">
        {reviewLabel}
      </Link>
    </div>
  );
}
