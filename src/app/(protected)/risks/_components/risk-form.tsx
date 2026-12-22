"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

import { createRiskAction, updateRiskAction } from "@/shared/server/actions/pgr/risks";
import { fillRisk } from "@/shared/server/actions/pgr/ai-risk-suggestion";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";
import {
  riskAgentTypeSchema,
  exposureTimeSchema,
  riskAgentTypeLabel,
  exposureTimeLabel,
} from "@/shared/domains/pgr/risks";
import {
  catalogAgentNames,
  catalogEsocialCode,
  catalogEsocialGap,
  unitOptionsFor,
  type EsocialGap,
} from "@/shared/domains/pgr/risk-agent-catalog";
import {
  hasTable24Agents,
  searchTable24,
  table24EntriesFor,
  table24Label,
} from "@/shared/domains/pgr/esocial-table24";
import { ESOCIAL_TABLE24_VERSION } from "@/shared/domains/pgr/esocial-table24-data";
import type { RiskInput } from "@/shared/domains/pgr/risk";
import { formatDecimalInput } from "@/shared/domains/pgr/decimal";
import type { CompanyOption } from "@/shared/domains/pgr/companies";
import type { ActionError } from "@/shared/server/result";
import {
  applyRiskFill,
  type RiskDraft,
  type RiskDraftField,
} from "@/shared/domains/pgr/ai-risk-suggestion";
import { aiFillErrorMessage } from "@/shared/domains/platform/ai-review";
import { riskInputSchema } from "@/shared/domains/pgr/risk";

import {
  CancelLink,
  FieldError,
  FieldLabel,
  FormActions,
  FormError,
  FormSection,
  RequiredFields,
  SelectField,
  SubmitButton,
  TextField,
} from "../../_ui/form";
import {
  AiFillButton,
  AiFilledBadge,
  AiSaveConfirm,
  useAiGenerateWarning,
} from "../../_ui/ai-review";
import { riskAfterSave } from "../../_ui/after-save";
import { Button } from "../../_ui/button";
import { Combobox } from "../../_ui/combobox";

const AGENT_TYPE_OPTIONS = riskAgentTypeSchema.options.map((v) => ({
  value: v,
  label: riskAgentTypeLabel(v),
}));
const EXPOSURE_TIME_OPTIONS = exposureTimeSchema.options.map((v) => ({
  value: v,
  label: exposureTimeLabel(v),
}));

const GAP_NOTICE: Record<EsocialGap, string> = {
  no_match: "Sem correspondência na Tabela 24 do eSocial: o risco fica sem código.",
  broad:
    "Este perigo reúne vários agentes da Tabela 24. Busque no código o agente específico pelo nome, por exemplo tolueno ou benzeno.",
};

function legacyNotice(catalogCode: string | null): string {
  const base = "Este código não está na Tabela 24 do eSocial para este grupo.";
  return catalogCode
    ? `${base} Código do perigo: ${table24Label(catalogCode)}.`
    : `${base} Escolha o código atual.`;
}

const WARNING_CLASS = "mt-1 text-xs text-amber-800";

const NO_TABLE_NOTICE =
  "Este grupo não tem agente na Tabela 24 do eSocial: deixe sem código ou use 09.01.001 quando não houver agente nocivo.";

type CodeState = { code: string; picked: boolean };

type LegacyCode = { code: string; agentType: string };

function codeFitsGroup(agentType: string, code: string): boolean {
  return table24EntriesFor(agentType).some((entry) => entry.code === code);
}

function initialCodeState(
  initial: RiskFormInitial | undefined,
  legacy: LegacyCode,
): CodeState {
  const copied = initial?.noxiousAgentCode ?? "";
  if (legacy.code !== "") return { code: legacy.code, picked: true };
  if (copied !== "" && codeFitsGroup(initial?.agentType ?? "", copied)) {
    return { code: copied, picked: true };
  }
  return { code: "", picked: false };
}

function syncCode(current: CodeState, draft: RiskDraft, legacy: LegacyCode): CodeState {
  const keepsLegacy =
    current.code === legacy.code && draft.agentType === legacy.agentType;
  if (current.picked && (codeFitsGroup(draft.agentType, current.code) || keepsLegacy)) {
    return current;
  }
  const suggested = catalogEsocialCode(draft.agentType, draft.hazard) ?? "";
  return { code: suggested, picked: false };
}

export type RiskFormInitial = {
  companyId?: string;
  workUnitId?: string;
  gesId?: string;
  agentType?: string;
  hazard?: string | null;
  description?: string | null;
  sources?: string | null;
  propagation?: string | null;
  exposureTime?: string | null;
  possibleInjuries?: string | null;
  noxiousAgentCode?: string | null;
  measurementUnit?: string | null;
  concentrationIntensity?: string | null;
};

function RiskFormFields({
  companies,
  riskId,
  initial,
  onboarding = false,
  returnTo = null,
}: {
  companies: CompanyOption[];
  riskId?: string;
  initial?: RiskFormInitial;
  returnTo?: string | null;
  /** Veio da Trilha de Sucesso (`?onboarding=1`): depois de criar, volta para a Trilha. */
  onboarding?: boolean;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [companyId, setCompanyId] = useState(initial?.companyId ?? "");
  const [workUnitId, setWorkUnitId] = useState(initial?.workUnitId ?? "");
  const [gesId, setGesId] = useState(initial?.gesId ?? "");
  const legacy: LegacyCode = {
    code: riskId ? (initial?.noxiousAgentCode ?? "") : "",
    agentType: initial?.agentType ?? "",
  };
  const [{ draft, aiFilled, codeState }, setFields] = useState<{
    draft: RiskDraft;
    aiFilled: ReadonlySet<RiskDraftField>;
    codeState: CodeState;
  }>({
    codeState: initialCodeState(initial, legacy),
    draft: {
      agentType: initial?.agentType ?? "",
      exposureTime: initial?.exposureTime ?? "",
      hazard: initial?.hazard ?? "",
      description: initial?.description ?? "",
      sources: initial?.sources ?? "",
      propagation: initial?.propagation ?? "",
      possibleInjuries: initial?.possibleInjuries ?? "",
    },
    aiFilled: new Set(),
  });
  const [pendingInput, setPendingInput] = useState<RiskInput | null>(null);
  const [filling, startFill] = useTransition();
  const agentType = draft.agentType;
  const noTable = agentType !== "" && !hasTable24Agents(agentType);
  const gap = catalogEsocialGap(agentType, draft.hazard);
  const codeGapNotice = gap !== null && codeState.code === "" ? GAP_NOTICE[gap] : null;
  const legacyForGroup = agentType === legacy.agentType ? legacy.code : "";
  const showsLegacy =
    codeState.code !== "" &&
    codeState.code === legacyForGroup &&
    !codeFitsGroup(agentType, codeState.code);
  const catalogCode = catalogEsocialCode(agentType, draft.hazard);
  const codeFromHazard = !codeState.picked && codeState.code !== "";

  function selectCompany(value: string) {
    setCompanyId(value);
    setWorkUnitId("");
    setGesId("");
  }

  function selectWorkUnit(value: string) {
    setWorkUnitId(value);
    setGesId("");
  }

  function editField(field: RiskDraftField, value: string) {
    setFields((prev) => {
      const next = { ...prev.draft, [field]: value };
      return {
        draft: next,
        aiFilled: new Set([...prev.aiFilled].filter((f) => f !== field)),
        codeState: syncCode(prev.codeState, next, legacy),
      };
    });
  }

  function pickCode(value: string) {
    setFields((prev) => ({ ...prev, codeState: { code: value, picked: value !== "" } }));
  }

  function fill() {
    setFormError(null);
    startFill(async () => {
      const result = await fillRisk(gesId, {
        agentType: draft.agentType,
        hazard: draft.hazard,
        description: draft.description,
      });
      if (!result.ok) {
        setFormError(aiFillErrorMessage(result.error));
        return;
      }
      const risk = result.data.risk;
      if (!risk) {
        setFormError(
          "A IA pgr-e não conseguiu preencher este risco. Descreva melhor o GES ou preencha manualmente.",
        );
        return;
      }
      setFields((prev) => {
        const applied = applyRiskFill(prev.draft, risk);
        return {
          draft: applied.draft,
          aiFilled: new Set([...prev.aiFilled, ...applied.filled]),
          codeState: syncCode(prev.codeState, applied.draft, legacy),
        };
      });
    });
  }

  const warning = useAiGenerateWarning(fill);

  function aiBadge(field: RiskDraftField) {
    return aiFilled.has(field) ? <AiFilledBadge className="mt-1.5" /> : null;
  }

  function buildInput(formEl: HTMLFormElement): RiskInput {
    const fd = new FormData(formEl);
    const value = (key: string) => String(fd.get(key) ?? "");
    return {
      companyId,
      workUnitId,
      gesId,
      agentType: value("agentType") as RiskInput["agentType"],
      hazard: value("hazard"),
      description: value("description"),
      sources: value("sources"),
      propagation: value("propagation"),
      exposureTime: value("exposureTime") as RiskInput["exposureTime"],
      possibleInjuries: value("possibleInjuries"),
      noxiousAgentCode: value("noxiousAgentCode"),
      measurementUnit: value("measurementUnit") as RiskInput["measurementUnit"],
      concentrationIntensity: value("concentrationIntensity"),
    };
  }

  function applyError(error: ActionError) {
    setErrors(error.fields ?? {});
    setFormError(error.fields ? null : error.message);
  }

  function save(input: RiskInput) {
    startTransition(async () => {
      const result = riskId
        ? await updateRiskAction(riskId, input)
        : await createRiskAction(input);
      if (result.ok) {
        router.push(
          riskAfterSave({
            mode: riskId ? "update" : "create",
            id: result.data.id,
            onboarding,
            returnTo,
          }),
        );
        router.refresh();
        return;
      }
      setPendingInput(null);
      applyError(result.error);
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = buildInput(event.currentTarget);
    if (aiFilled.size > 0) {
      setPendingInput(input);
      return;
    }
    save(input);
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full flex-col gap-[22px]">
      <FormError message={formError} fields={errors} focusOnError pending={pending} />

      <FormSection title="Localização do risco" columns={3}>
        <SelectField
          label="Empresa"
          name="companyId"
          value={companyId}
          onChange={selectCompany}
          options={companies.map((c) => ({ value: c.id, label: c.razaoSocial }))}
        />
        {/* F8 · P11: obra e GES com busca no servidor (sem o teto de 100); o contexto
            (empresa, obra) só restringe — um GES de outra obra nunca aparece aqui. */}
        <Combobox
          label="Obra/Contrato"
          name="workUnitId"
          value={workUnitId}
          onChange={selectWorkUnit}
          search={(query) => searchWorkUnitOptionsAction({ ...query, companyId })}
          contextKey={companyId}
          disabled={!companyId}
          disabledReason="Escolha a empresa primeiro."
          emptyMessage="Empresa sem obras."
        />
        <Combobox
          label="GES"
          name="gesId"
          value={gesId}
          onChange={setGesId}
          search={(query) => searchGesOptionsAction({ ...query, companyId, workUnitId })}
          contextKey={`${companyId}:${workUnitId}`}
          disabled={!workUnitId}
          disabledReason="Escolha a obra primeiro."
          emptyMessage="Obra sem GES."
          error={errors.gesId}
        />
      </FormSection>

      {gesId ? (
        <div className="glass-panel rounded-card flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-text-muted text-sm">
            A IA pgr-e preenche este risco a partir do GES e do que você já digitou.
            Revise antes de salvar.
          </p>
          <AiFillButton onClick={warning.request} pending={filling} disabled={pending} />
        </div>
      ) : null}

      <FormSection title="Caracterização do agente">
        <div>
          <SelectField
            label="Grupo do agente"
            name="agentType"
            value={draft.agentType}
            onChange={(v) => editField("agentType", v)}
            options={AGENT_TYPE_OPTIONS}
            error={errors.agentType}
          />
          {aiBadge("agentType")}
        </div>
        <div>
          <SelectField
            label="Tempo de exposição"
            name="exposureTime"
            value={draft.exposureTime}
            onChange={(v) => editField("exposureTime", v)}
            options={EXPOSURE_TIME_OPTIONS}
            emptyLabel="— não informado —"
            error={errors.exposureTime}
          />
          {aiBadge("exposureTime")}
        </div>
        <div>
          <TextField
            label="Perigo"
            name="hazard"
            value={draft.hazard}
            onChange={(v) => editField("hazard", v)}
            suggestions={catalogAgentNames(agentType)}
            error={errors.hazard}
          />
          {aiBadge("hazard")}
        </div>
        <div>
          <TextField
            label="Descrição"
            name="description"
            value={draft.description}
            onChange={(v) => editField("description", v)}
            error={errors.description}
          />
          {aiBadge("description")}
        </div>
        <div className="sm:col-span-full">
          <Combobox
            label="Código do agente (S-2240)"
            name="noxiousAgentCode"
            value={codeState.code}
            onChange={pickCode}
            contextKey={agentType}
            search={async (query) => ({
              ok: true,
              data: searchTable24(agentType, query, legacyForGroup),
            })}
            placeholder="Busque por código ou nome"
            emptyMessage="Nenhum agente da Tabela 24 com esse texto."
            debounceMs={0}
            wrapOptions
            error={errors.noxiousAgentCode}
          />
          {codeFromHazard ? (
            <p className="text-text-muted mt-1 text-xs">Preenchido pelo perigo.</p>
          ) : null}
          {codeGapNotice ? <p className={WARNING_CLASS}>{codeGapNotice}</p> : null}
          {noTable && codeState.code === "" ? (
            <p className="text-text-muted mt-1 text-xs">{NO_TABLE_NOTICE}</p>
          ) : null}
          {showsLegacy ? (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className={WARNING_CLASS}>{legacyNotice(catalogCode)}</p>
              {catalogCode ? (
                <Button
                  variant="secondary"
                  label={`Usar ${catalogCode}`}
                  onClick={() => pickCode(catalogCode)}
                />
              ) : null}
            </div>
          ) : null}
          <p className="text-text-subtle mt-1 text-[11px]">{`Fonte: ${ESOCIAL_TABLE24_VERSION}.`}</p>
        </div>
      </FormSection>

      <FormSection title="Fontes, propagação e lesões">
        <div>
          <TextField
            label="Fontes geradoras"
            name="sources"
            value={draft.sources}
            onChange={(v) => editField("sources", v)}
            error={errors.sources}
          />
          {aiBadge("sources")}
        </div>
        <div>
          <TextField
            label="Meios de propagação"
            name="propagation"
            value={draft.propagation}
            onChange={(v) => editField("propagation", v)}
            error={errors.propagation}
          />
          {aiBadge("propagation")}
        </div>
        <div>
          <TextField
            label="Possíveis lesões"
            name="possibleInjuries"
            value={draft.possibleInjuries}
            onChange={(v) => editField("possibleInjuries", v)}
            error={errors.possibleInjuries}
          />
          {aiBadge("possibleInjuries")}
        </div>
      </FormSection>

      <FormSection title="Medição de referência">
        <SelectField
          label="Unidade de medida"
          name="measurementUnit"
          defaultValue={initial?.measurementUnit ?? ""}
          options={unitOptionsFor(agentType)}
          emptyLabel="— não informado —"
          error={errors.measurementUnit}
        />
        <TextField
          label="Concentração/intensidade"
          name="concentrationIntensity"
          defaultValue={formatDecimalInput(initial?.concentrationIntensity)}
          error={errors.concentrationIntensity}
        />
      </FormSection>

      <FieldError message={errors._} />
      <FormActions>
        {riskId ? <CancelLink href={returnTo ?? `/risks/${riskId}`} /> : null}
        <SubmitButton
          pending={pending}
          label={riskId ? "Salvar alterações" : "Criar risco"}
        />
      </FormActions>

      {warning.modal}
      <AiSaveConfirm
        open={pendingInput !== null}
        pending={pending}
        onConfirm={() => pendingInput && save(pendingInput)}
        onCancel={() => setPendingInput(null)}
      />
    </form>
  );
}

/** Obrigatórios ("*" e `aria-required`) derivados do schema do formulário (F8 · P10). */
export function RiskForm(props: Parameters<typeof RiskFormFields>[0]) {
  return (
    <RequiredFields schema={riskInputSchema}>
      <RiskFormFields {...props} />
    </RequiredFields>
  );
}
