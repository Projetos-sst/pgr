import type { HealthRecordGuard } from "@/shared/domains/retention/health-record-guard";

function formatIsoDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Cartão "Guarda do prontuário" (NOB-110, F2a): só datas e bases normativas, nenhum dado clínico.
 * O prontuário não é excluído antes da data mínima; o sistema não descarta nada sozinho.
 */
export function HealthRecordGuardCard({
  guard,
  loadError,
}: {
  guard: (HealthRecordGuard & { lastRecordOn: string | null }) | null;
  loadError: string | null;
}) {
  return (
    <section
      aria-labelledby="health-record-guard-title"
      className="glass-card flex flex-col gap-3 rounded-xl p-5"
    >
      <h2 id="health-record-guard-title" className="font-semibold">
        Guarda do prontuário
      </h2>
      {loadError || !guard ? (
        <p role="alert" className="text-sm">
          {loadError ?? "Não foi possível calcular a guarda do prontuário."}
        </p>
      ) : (
        <>
          <p className="text-sm font-semibold">
            {guard.status === "computed" && guard.minimumUntil
              ? `Guarda mínima até ${formatIsoDate(guard.minimumUntil)}.`
              : guard.status === "not_started"
                ? "A contagem da guarda começa no desligamento."
                : "Guarda mínima indeterminada: faltam dados do cadastro."}
          </p>
          {guard.pending.length ? (
            <ul className="text-accent-amber-strong list-disc pl-5 text-sm">
              {guard.pending.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          <ul className="text-text-muted list-disc pl-5 text-xs">
            {guard.bases.map((basis) => (
              <li key={basis.reference}>
                {basis.reference}: {basis.description}
                {basis.until ? ` (até ${formatIsoDate(basis.until)})` : ""}
              </li>
            ))}
          </ul>
          <p className="text-text-subtle text-xs">
            {guard.lastRecordOn
              ? `Último registro de saúde em ${formatIsoDate(guard.lastRecordOn)}. `
              : "Sem registro de saúde. "}
            Exposição a cancerígenos ou radiação não informada conta como exposta (padrão
            conservador, pendente de decisão). O sistema não exclui o prontuário.
          </p>
        </>
      )}
    </section>
  );
}
