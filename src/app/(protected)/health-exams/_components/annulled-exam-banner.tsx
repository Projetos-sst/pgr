/**
 * Faixa do exame com registro anulado (NOB-110, F2a): o registro continua no prontuário (NR-7
 * 7.6.1), legível, mas não é editado nem serve ao ASO. Sem dado clínico: só data e motivo.
 */
export function AnnulledExamBanner({
  annulledAt,
  reason,
}: {
  annulledAt: Date | string | null;
  reason: string | null;
}) {
  if (!annulledAt) return null;
  const on = new Date(annulledAt).toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });
  return (
    <div
      role="status"
      className="rounded-xl border border-[#f4c7c7] bg-[#fdecec] px-4 py-3 text-sm text-[#7a1f1f]"
    >
      <p className="font-semibold">Registro anulado em {on}.</p>
      <p>
        O exame continua no prontuário (NR-7 7.6.1), mas não é editado nem serve ao ASO.
        {reason ? ` Motivo: ${reason}` : ""}
      </p>
    </div>
  );
}
