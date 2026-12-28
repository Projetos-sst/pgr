import { Skeleton } from "./skeleton";

/**
 * Esqueleto genérico de rota (`loading.tsx`) para as telas pesadas fora da Medicina (§6,
 * "Carregamento"). `list` = cabeçalho + barra + linhas; `detail` = cabeçalho + cartões.
 * Os blocos são decorativos (`aria-hidden` no `Skeleton`); quem anuncia a espera é o
 * container `role="status"` com o texto `sr-only`.
 */
export function PageSkeleton({
  label,
  variant = "detail",
}: {
  /** Texto lido pelo leitor de tela, ex.: "Carregando o PGR". */
  label: string;
  variant?: "list" | "detail";
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-[22px] px-4 pt-8 pb-10 sm:px-[30px]"
    >
      <span className="sr-only">{label}</span>

      <div className="flex items-center gap-3.5">
        <Skeleton className="h-[50px] w-[50px] rounded-[15px]" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-56 max-w-[60vw]" />
          <Skeleton className="h-3 w-72 max-w-[70vw]" />
        </div>
      </div>

      {variant === "list" ? (
        <div className="glass-card overflow-hidden rounded-[20px]">
          <div className="flex flex-wrap gap-3.5 border-b border-black/5 p-[18px_20px]">
            <Skeleton className="h-11 w-full rounded-xl sm:w-64" />
            <Skeleton className="h-11 min-w-0 flex-1 basis-[220px] rounded-xl" />
          </div>
          {Array.from({ length: 6 }, (_, i) => (
            <div
              key={i}
              className="flex items-center gap-4 border-b border-black/5 px-6 py-[15px] last:border-b-0"
            >
              <Skeleton className="h-4 w-40 max-w-[40%]" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-6 w-24 shrink-0" />
            </div>
          ))}
        </div>
      ) : (
        <>
          <Skeleton className="h-11 w-full max-w-2xl rounded-2xl" />
          {Array.from({ length: 2 }, (_, i) => (
            <div key={i} className="glass-card flex flex-col gap-4 rounded-[20px] p-6">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-16 w-full rounded-2xl" />
              <Skeleton className="h-20 w-full rounded-2xl" />
            </div>
          ))}
        </>
      )}
    </div>
  );
}
