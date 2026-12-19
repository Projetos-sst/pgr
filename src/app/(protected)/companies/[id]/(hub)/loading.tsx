import { Skeleton } from "../../../_ui/skeleton";

/**
 * Esqueleto do hub da empresa enquanto o servidor lê a trilha. Vale só para o hub (grupo
 * `(hub)`), não para as subpáginas da empresa. Os blocos são decorativos (`aria-hidden` no
 * `Skeleton`); quem anuncia a espera é o container `role="status"`.
 */
export default function CompanyHubLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-6 px-4 pt-8 pb-10 sm:px-[30px]"
    >
      <span className="sr-only">Carregando a empresa</span>

      <div className="flex items-center gap-3.5">
        <Skeleton className="h-10 w-10 rounded-xl" />
        <Skeleton className="h-[50px] w-[50px] rounded-[15px]" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-64 max-w-[60vw]" />
          <Skeleton className="h-3 w-80 max-w-[70vw]" />
        </div>
      </div>

      <Skeleton className="h-5 w-48" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className="glass-card flex flex-col gap-4 rounded-[20px] p-6">
            <div className="flex items-center justify-between">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-6 w-24" />
            </div>
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-16 w-full rounded-2xl" />
            <Skeleton className="h-20 w-full rounded-2xl" />
          </div>
        ))}
      </div>

      <Skeleton className="h-5 w-48" />
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="glass-card flex flex-col gap-4 rounded-[20px] p-6">
          <Skeleton className="h-4 w-56" />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, j) => (
              <Skeleton key={j} className="h-11 w-full rounded-xl" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
