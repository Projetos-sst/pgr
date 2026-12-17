import { Skeleton } from "../../_ui/skeleton";

/** Esqueleto enquanto o servidor monta a consulta do Anexo I. */
export default function AnnexILoading() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-5 px-6 py-8">
      <span className="sr-only">Carregando o Anexo I da NR-7</span>
      <Skeleton className="h-7 w-72 max-w-[80vw]" />
      <div className="glass-card flex flex-col gap-3 rounded-xl p-5">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-5/6" />
      </div>
    </div>
  );
}
