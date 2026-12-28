"use client";

/** Falha inesperada ao montar o relatório: mensagem legível e nova tentativa. */
export default function AnalyticalReportError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 px-4 py-8 sm:px-6">
      <p role="alert" className="text-amber-900">
        Não foi possível carregar o relatório analítico agora. Nenhum dado foi alterado.
      </p>
      <button
        type="button"
        onClick={reset}
        className="w-fit rounded-lg border border-black/10 px-3 py-2 text-sm font-semibold"
      >
        Tentar de novo
      </button>
    </div>
  );
}
