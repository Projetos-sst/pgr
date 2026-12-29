"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";

import type { GesCopyPreview } from "@/shared/domains/pgr/ges-copy";
import { searchCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";
import {
  copyGesAction,
  previewGesCopyAction,
} from "@/shared/server/actions/pgr/ges-copy";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";
import type { ActionResult } from "@/shared/server/result";

import { Button } from "../../../_ui/button";
import { Combobox } from "../../../_ui/combobox";
import { FormActions, FormError, FormSection, TextField } from "../../../_ui/form";
import { SectionLoadError } from "../../../_ui/section-load-error";
import { plural } from "../../[id]/_components/risk-review-modal";

/** Origem e destino precisam do serviço PGR: o servidor recusa a cópia (403) sem ele. */
const searchPgrCompanyOptions = (
  query: Parameters<typeof searchCompanyOptionsAction>[0],
) => searchCompanyOptionsAction({ ...query, module: "pgr" });

type Loaded = { key: string; result: ActionResult<GesCopyPreview> };

function parseWorkerCount(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function GesCopyForm({
  initialSourceId = "",
  initialCompanyId = "",
  initialWorkUnitId = "",
  lockedCompanyName,
  pgrId,
}: {
  initialSourceId?: string;
  initialCompanyId?: string;
  initialWorkUnitId?: string;
  lockedCompanyName?: string;
  pgrId?: string;
}) {
  const router = useRouter();
  const [sourceCompanyId, setSourceCompanyId] = useState("");
  const [sourceId, setSourceId] = useState(initialSourceId);
  const [companyId, setCompanyId] = useState(initialCompanyId);
  const [workUnitId, setWorkUnitId] = useState(initialWorkUnitId);
  const [name, setName] = useState("");
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [pending, startTransition] = useTransition();
  const seededFor = useRef<string | null>(null);

  const locked = lockedCompanyName !== undefined;
  const previewKey = `${sourceId}|${companyId}|${reloadKey}`;

  useEffect(() => {
    if (!sourceId) return;
    let active = true;
    (async () => {
      const result = await previewGesCopyAction(sourceId, companyId || undefined);
      if (!active) return;
      setLoaded({ key: previewKey, result });
      if (result.ok && seededFor.current !== sourceId) {
        seededFor.current = sourceId;
        setName(result.data.name);
      }
    })();
    return () => {
      active = false;
    };
  }, [sourceId, companyId, previewKey]);

  const current = sourceId && loaded?.key === previewKey ? loaded.result : null;
  const preview = current?.ok ? current.data : null;
  const previewFailed = current !== null && !current.ok;
  const previewLoading = sourceId !== "" && current === null;
  const jobRoles = preview?.jobRoles ?? [];

  const total = jobRoles.reduce(
    (sum, role) => sum + (parseWorkerCount(counts[role.jobRoleId] ?? "") ?? 0),
    0,
  );

  function selectSource(value: string) {
    setSourceId(value);
    setCounts({});
    setName("");
    seededFor.current = null;
    setErrors({});
  }

  function clearError(field: string) {
    setErrors((previous) => {
      const { [field]: _removed, ...rest } = previous;
      return rest;
    });
  }

  function selectCompany(value: string) {
    setCompanyId(value);
    setWorkUnitId("");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    if (!sourceId) {
      setErrors({ sourceId: "Escolha o GES de origem." });
      return;
    }
    if (!preview) {
      setErrors({});
      setFormError("Espere a prévia da cópia carregar para criar a cópia.");
      return;
    }
    const found: Record<string, string> = {};
    if (!companyId) found.companyId = "Empresa de destino é obrigatória";
    if (!workUnitId) found.workUnitId = "Unidade de destino é obrigatória";
    if (name.trim() === "") found.name = "Nome do GES é obrigatório";
    preview.jobRoles.forEach((role, index) => {
      if (parseWorkerCount(counts[role.jobRoleId] ?? "") === null) {
        found[`jobRoles.${index}.workerCount`] =
          `Informe o nº de trabalhadores de ${role.title} (0 ou mais).`;
      }
    });
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;

    const input = {
      companyId,
      workUnitId,
      name,
      jobRoles: preview.jobRoles.map((role) => ({
        jobRoleId: role.jobRoleId,
        workerCount: counts[role.jobRoleId] ?? "",
      })),
      pgrId,
    };

    startTransition(async () => {
      const result = await copyGesAction(sourceId, input);
      if (result.ok) {
        const skipped =
          result.data.skippedEpis > 0 ? `&skippedEpis=${result.data.skippedEpis}` : "";
        if (pgrId) {
          router.push(`/pgr/${pgrId}?tab=ges&copied=${result.data.id}${skipped}`);
          return;
        }
        router.push(`/ges/${result.data.id}/edit?copied=1${skipped}`);
        return;
      }
      setErrors(result.error.fields ?? {});
      setFormError(result.error.fields ? null : result.error.message);
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={formError} fields={errors} focusOnError pending={pending} />

      <FormSection title="De onde copiar">
        <Combobox
          label="Empresa de origem (opcional)"
          name="sourceCompanyId"
          value={sourceCompanyId}
          onChange={setSourceCompanyId}
          search={searchPgrCompanyOptions}
          placeholder="Todas as empresas"
          emptyMessage="Nenhuma empresa encontrada."
        />
        <Combobox
          label="GES"
          name="sourceId"
          value={sourceId}
          onChange={selectSource}
          search={(query) =>
            searchGesOptionsAction({ ...query, companyId: sourceCompanyId || undefined })
          }
          contextKey={sourceCompanyId}
          placeholder="Digite o nome do GES para buscar"
          emptyMessage="Nenhum GES encontrado."
          error={errors.sourceId}
        />
        {preview ? (
          <div className="flex flex-col gap-2 text-[13px] sm:col-span-full">
            <p className="text-text font-semibold">
              Origem: {preview.companyName} · {preview.workUnitName}
            </p>
            <p className="text-text">
              Vai na cópia: {plural(preview.riskCount, "risco", "riscos")},{" "}
              {plural(
                preview.pendingAssessmentCount,
                "avaliação de risco",
                "avaliações de risco",
              )}
              , {plural(preview.nr17Count, "avaliação NR-17", "avaliações NR-17")},{" "}
              {plural(preview.measureCount, "medida", "medidas")} e{" "}
              {plural(preview.epiCount, "EPI", "EPIs")}.
            </p>
            {preview.pendingAssessmentCount + preview.nr17Count > 0 ? (
              <p className="text-text-muted">
                As avaliações chegam pendentes de validação: só contam no PGR depois que
                você confirmar cada uma no novo GES.
              </p>
            ) : null}
            <p className="text-text-muted">
              Medições quantitativas não vão, e as medidas chegam sem responsável e prazo.
            </p>
            {preview.skippedEpiCount > 0 ? (
              <p className="text-amber-800">
                {plural(preview.skippedEpiCount, "EPI fica", "EPIs ficam")} de fora: o
                catálogo pertence a outra empresa.
              </p>
            ) : null}
          </div>
        ) : !sourceId ? (
          <p className="text-text-muted text-[13px] sm:col-span-full">
            Escolha o GES para ver de onde ele vem e o que vai na cópia.
          </p>
        ) : null}
      </FormSection>

      <FormSection title="Para onde vai">
        <Combobox
          label="Empresa"
          name="companyId"
          value={companyId}
          onChange={selectCompany}
          search={searchPgrCompanyOptions}
          initialOption={
            locked && companyId ? { value: companyId, label: lockedCompanyName } : null
          }
          disabled={locked}
          disabledReason="A empresa vem do PGR."
          emptyMessage="Nenhuma empresa encontrada."
          error={errors.companyId}
        />
        <Combobox
          label="Unidade de obra"
          name="workUnitId"
          value={workUnitId}
          onChange={setWorkUnitId}
          search={(query) => searchWorkUnitOptionsAction({ ...query, companyId })}
          contextKey={companyId}
          disabled={!companyId}
          disabledReason="Escolha a empresa primeiro."
          emptyMessage="Esta empresa ainda não tem unidade de obra."
          error={errors.workUnitId}
        />
        <TextField
          label="Nome do GES"
          name="name"
          value={name}
          onChange={setName}
          error={errors.name}
          isFullWidth
        />
      </FormSection>

      <FormSection title="Trabalhadores em cada função">
        {!sourceId ? (
          <p className="text-text-muted text-[13px] sm:col-span-full">
            Escolha o GES de origem para ver as funções.
          </p>
        ) : null}
        {previewLoading ? (
          <p role="status" className="text-text-muted text-[13px] sm:col-span-full">
            Carregando as funções do GES…
          </p>
        ) : null}
        {previewFailed ? (
          <div className="flex flex-col items-start gap-3 sm:col-span-full">
            <SectionLoadError what="a prévia da cópia" />
            <Button
              label="Tentar de novo"
              variant="secondary"
              onClick={() => setReloadKey((key) => key + 1)}
            />
          </div>
        ) : null}
        {preview && jobRoles.length === 0 ? (
          <p className="text-text-muted text-[13px] sm:col-span-full">
            O GES de origem não tem funções vinculadas.
          </p>
        ) : null}
        {jobRoles.map((role, index) => (
          <div key={role.jobRoleId} className="flex flex-col gap-1">
            <TextField
              label={`Nº de trabalhadores de ${role.title}`}
              name={`jobRoles.${index}.workerCount`}
              type="number"
              value={counts[role.jobRoleId] ?? ""}
              onChange={(value) => {
                setCounts((previous) => ({ ...previous, [role.jobRoleId]: value }));
                clearError(`jobRoles.${index}.workerCount`);
              }}
              error={errors[`jobRoles.${index}.workerCount`]}
              isMono
            />
            <p className="text-text-subtle text-xs">
              Na origem: {role.sourceWorkerCount}
              {companyId
                ? role.existsAtDestination
                  ? " · Já existe no destino"
                  : " · Será criada no destino"
                : ""}
              . Use 0 para não levar a função.
            </p>
          </div>
        ))}
        {preview ? (
          <p className="text-text text-sm font-semibold sm:col-span-full">
            Trabalhadores expostos: {total}
          </p>
        ) : null}
      </FormSection>

      <FormActions>
        <Button
          type="submit"
          label="Criar cópia"
          pendingLabel="Criando cópia…"
          pending={pending}
        />
      </FormActions>
    </form>
  );
}
