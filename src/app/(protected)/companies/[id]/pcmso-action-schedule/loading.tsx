import { Skeleton } from "../../../_ui/skeleton";

/** Esqueleto enquanto o servidor carrega os ciclos; o texto `sr-only` anuncia a espera. */
export default function ActionScheduleLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-5 px-4 py-8 sm:px-6"
    >
      <span className="sr-only">Carregando o cronograma anual de ações</span>
      <Skeleton className="h-7 w-72 max-w-[80vw]" />
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="glass-card flex flex-col gap-3 rounded-xl p-5">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-5/6" />
        </div>
      ))}
    </div>
  );
}
