"use client";

import { useState, type FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  catalogPeriodForYear,
  HEALTH_CAMPAIGN_CATALOG,
  HEALTH_CAMPAIGN_CATALOG_REFERENCE_DATE,
  HEALTH_CAMPAIGN_CATALOG_VERSION,
  HEALTH_CAMPAIGN_CATEGORY_LABELS,
  healthCampaignSourceLabel,
} from "@/shared/domains/medicine/health-campaign-catalog";
import { suggestHealthCampaignsAction } from "@/shared/server/actions/medicine/health-campaigns";

import { FieldError, FormError, SubmitButton, TextField } from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: { year: "Ano", responsibleName: "Responsável", items: "Campanhas" },
  lists: {
    items: {
      item: "Campanha escolhida",
      fields: { code: "código", periodStart: "início", periodEnd: "fim" },
    },
  },
});

/**
 * "Sugerir a partir do catálogo" (NOB-108): marca campanhas do calendário do Ministério da Saúde
 * e de leis federais e cria as planejadas do ano escolhido. Idempotente: as que a empresa já tem
 * no ano ficam como estão. Data variável exige o período confirmado.
 */
export function CatalogSuggestForm({
  companyId,
  defaultYear,
  existingCodes,
}: {
  companyId: string;
  defaultYear: number;
  /** Códigos já planejados no ano exibido (só orientação; o servidor confere). */
  existingCodes: readonly string[];
}) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  const [selected, setSelected] = useState<string[]>([]);
  const [periods, setPeriods] = useState<Record<string, { start: string; end: string }>>(
    {},
  );
  const [result, setResult] = useState<string | null>(null);
  const [year, setYear] = useState(String(defaultYear));
  const yearNumber = Number(year) || defaultYear;
  const existing = new Set(existingCodes);

  function toggle(code: string) {
    setSelected((list) =>
      list.includes(code) ? list.filter((c) => c !== code) : [...list, code],
    );
  }

  function setPeriod(code: string, key: "start" | "end", value: string) {
    setPeriods((all) => ({
      ...all,
      [code]: { ...(all[code] ?? { start: "", end: "" }), [key]: value },
    }));
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    // Ordem do catálogo: os erros por item batem com a lista mostrada.
    const codes = HEALTH_CAMPAIGN_CATALOG.map((e) => e.code).filter((c) =>
      selected.includes(c),
    );
    setResult(null);
    run(
      () =>
        suggestHealthCampaignsAction(companyId, {
          year,
          responsibleName: fd.get("responsibleName"),
          items: codes.map((code) => ({
            code,
            periodStart: periods[code]?.start ?? "",
            periodEnd: periods[code]?.end ?? "",
          })),
        }),
      {
        slots: ["year", "responsibleName"],
        onOk: (ok) => {
          setSelected([]);
          setResult(
            `${ok.data.created.length} campanha(s) planejada(s) para ${ok.data.year}${
              ok.data.skipped.length
                ? `; ${ok.data.skipped.length} já existia(m) e ficou(aram) como estava(m)`
                : ""
            }.`,
          );
        },
      },
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 text-sm">
      <p className="text-text-muted text-[13px]">
        Catálogo {HEALTH_CAMPAIGN_CATALOG_VERSION} (fontes consultadas em{" "}
        {HEALTH_CAMPAIGN_CATALOG_REFERENCE_DATE.split("-").reverse().join("/")}). É só
        sugestão: nenhuma campanha é obrigação da NR-7. Escolha as que fazem sentido para
        a empresa; tema, público e período podem ser ajustados depois em cada campanha.
      </p>
      <FormError message={feedback.formError} details={feedback.details} />
      {result ? (
        <p role="status" className="text-accent-green font-semibold">
          {result}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Ano do planejamento"
          name="year"
          type="number"
          required
          value={year}
          onChange={setYear}
          error={feedback.fields.year}
        />
        <TextField
          label="Responsável pelas campanhas"
          name="responsibleName"
          required
          placeholder="Ex.: Enfermeira do trabalho; SESMT"
          error={feedback.fields.responsibleName}
        />
      </div>
      <ul className="flex flex-col gap-2">
        {HEALTH_CAMPAIGN_CATALOG.map((entry) => {
          const checked = selected.includes(entry.code);
          // Data variável só vale no ano de referência; em outro ano a empresa define o período.
          const period = catalogPeriodForYear(entry, yearNumber);
          const variable = period.needsPeriod;
          return (
            <li
              key={entry.code}
              className="rounded-field border border-white/60 bg-white/40 p-3"
            >
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(entry.code)}
                  className="mt-1"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-text font-semibold">
                    {entry.theme}
                    {existing.has(entry.code) ? (
                      <span className="text-text-subtle font-normal">
                        {" "}
                        · já planejada no ano exibido
                      </span>
                    ) : null}
                  </span>
                  <span className="text-text-muted">
                    {variable ? "período a informar" : period.label} ·{" "}
                    {HEALTH_CAMPAIGN_CATEGORY_LABELS[entry.category]} · público sugerido:{" "}
                    {entry.suggestedAudience}
                  </span>
                  <span className="text-text-subtle text-xs">
                    {healthCampaignSourceLabel(entry)} ·{" "}
                    <a
                      href={entry.officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      fonte oficial
                    </a>
                  </span>
                  {variable ? (
                    <span className="text-accent-amber-strong text-xs font-semibold">
                      {period.label}
                    </span>
                  ) : null}
                </span>
              </label>
              {checked && variable ? (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <label className="text-xs">
                    Início confirmado
                    <input
                      type="date"
                      required
                      value={periods[entry.code]?.start ?? ""}
                      onChange={(e) => setPeriod(entry.code, "start", e.target.value)}
                      className="glass-input rounded-field block w-full px-2 py-1"
                    />
                  </label>
                  <label className="text-xs">
                    Fim confirmado
                    <input
                      type="date"
                      required
                      value={periods[entry.code]?.end ?? ""}
                      onChange={(e) => setPeriod(entry.code, "end", e.target.value)}
                      className="glass-input rounded-field block w-full px-2 py-1"
                    />
                  </label>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <FieldError message={feedback.fields.items} />
      <div>
        <SubmitButton
          pending={pending}
          label={`Planejar ${selected.length || ""} campanha(s) escolhida(s)`}
        />
      </div>
    </form>
  );
}
