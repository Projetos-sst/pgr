"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";

import { createGesAction, updateGesAction } from "@/shared/server/actions/pgr/ges";
import { addGesToPgrAction } from "@/shared/server/actions/pgr/pgr-ges";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";
import { roofLabel, type GesInput, type Ges } from "@/shared/domains/pgr/ges";
import { formatDecimalInput } from "@/shared/domains/pgr/decimal";
import type { CompanyOption } from "@/shared/domains/pgr/companies";

import { GES_FIELD_HINTS } from "@/shared/domains/pgr/field-hints";
import { gesInputSchema } from "@/shared/domains/pgr/ges";

import {
  FieldError,
  FormActions,
  FormError,
  FormSection,
  RequiredFields,
  SelectField,
  SubmitButton,
  TextField,
} from "../../_ui/form";
import { Button } from "../../_ui/button";
import { FieldHint } from "../../_ui/field-hint";
import { Combobox } from "../../_ui/combobox";
import {
  gesAfterSave,
  gesCreatedForPgrDestination,
  withOnboarding,
} from "../../_ui/after-save";
import { withReturnTo } from "../../_ui/return-to";

const ROOF_OPTIONS = [
  { value: "none", label: roofLabel.none },
  { value: "partial", label: roofLabel.partial },
  { value: "total", label: roofLabel.total },
];

// `ceilingHeight` e `roof` têm renderização própria (input com dica de formato e
// select fechado, respectivamente) — os demais são texto livre genérico.
const ENV_FIELDS: { name: keyof Ges; label: string }[] = [
  { name: "processDescription", label: "Descrição do processo" },
  { name: "constructionType", label: "Tipo de construção" },
  { name: "floor", label: "Piso" },
  { name: "lighting", label: "Iluminação" },
  { name: "ventilation", label: "Ventilação" },
  { name: "otherCharacteristics", label: "Outras características" },
];

/**
 * Nova unidade de obra para a empresa escolhida; salvar a unidade volta a este GES
 * (`returnTo`) com a empresa já escolhida e sem perder a Trilha.
 */
function newWorkUnitHref({
  companyId,
  ges,
  pgrId,
  returnTo,
  onboarding,
}: {
  companyId: string;
  ges?: Ges;
  pgrId?: string;
  returnTo?: string;
  onboarding: boolean;
}) {
  const pgrParam = pgrId ? `&pgrId=${encodeURIComponent(pgrId)}` : "";
  const back = ges
    ? withReturnTo(`/ges/${ges.id}/edit`, returnTo ?? null)
    : withOnboarding(
        `/ges/new?companyId=${encodeURIComponent(companyId)}${pgrParam}`,
        onboarding,
      );
  return withOnboarding(
    `/work-units/new?companyId=${encodeURIComponent(companyId)}` +
      `&returnTo=${encodeURIComponent(back)}`,
    onboarding && !ges,
  );
}

function GesFormFields({
  companies,
  ges,
  exposedWorkers,
  exposedComputed,
  initialCompanyId,
  onboarding = false,
  onDirtyChange,
  pgrId,
  returnTo,
}: {
  companies: CompanyOption[];
  ges?: Ges;
  exposedWorkers?: number;
  exposedComputed?: number;
  /** Empresa pré-selecionada na criação (ex.: de volta da nova unidade de obra). */
  initialCompanyId?: string;
  /** Veio da Trilha de Sucesso (`?onboarding=1`): o destino depois de salvar a mantém. */
  onboarding?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  pgrId?: string;
  returnTo?: string;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [companyId, setCompanyId] = useState(ges?.companyId ?? initialCompanyId ?? "");
  const [workUnitId, setWorkUnitId] = useState(ges?.workUnitId ?? "");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const savedSnapshot = useRef<string | null>(null);
  const readSnapshot = useCallback(
    () =>
      JSON.stringify([
        companyId,
        workUnitId,
        ...new FormData(formRef.current ?? undefined),
      ]),
    [companyId, workUnitId],
  );
  const reportedDirty = useRef(false);
  const reportDirty = useCallback(() => {
    const dirty = readSnapshot() !== savedSnapshot.current;
    if (dirty === reportedDirty.current) return;
    reportedDirty.current = dirty;
    onDirtyChange?.(dirty);
  }, [readSnapshot, onDirtyChange]);
  useEffect(() => {
    if (savedSnapshot.current === null) savedSnapshot.current = readSnapshot();
    reportDirty();
  }, [readSnapshot, reportDirty]);
  // A empresa tem alguma unidade? (pré-requisito do GES). As opções vêm do Combobox.
  const [unitCount, setUnitCount] = useState<number | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [loadFailedFor, setLoadFailedFor] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const blockedReasonId = useId();
  const exposedHintId = useId();

  useEffect(() => {
    if (!companyId) return;
    let active = true;
    (async () => {
      // Primeira página da busca do seletor (F8 · P11): basta saber se há alguma.
      const result = await searchWorkUnitOptionsAction({ companyId });
      if (!active) return;
      // Falha de leitura nunca vira "a empresa não tem unidades" (erro ≠ vazio).
      if (!result.ok) {
        setUnitCount(null);
        setLoadFailedFor(companyId);
        return;
      }
      setUnitCount(result.data.items.length);
      setLoadFailedFor(null);
      setLoadedFor(companyId);
    })();
    return () => {
      active = false;
    };
  }, [companyId, reloadKey]);

  function selectCompany(value: string) {
    setCompanyId(value);
    setWorkUnitId("");
    setUnitCount(null);
    setLoadedFor(null);
    setLoadFailedFor(null);
  }

  const loadFailed = loadFailedFor === companyId && companyId !== "";
  const noWorkUnits =
    !loadFailed && loadedFor === companyId && companyId !== "" && unitCount === 0;
  // Pré-requisito faltando: o botão fica desabilitado com o motivo, não em "Salvando…".
  const blockedReason = loadFailed
    ? "Não foi possível carregar as unidades de obra desta empresa."
    : noWorkUnits
      ? "Para criar o GES, a empresa precisa de ao menos uma unidade de obra."
      : null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const value = (key: string) => String(fd.get(key) ?? "");
    const input: GesInput = {
      companyId,
      workUnitId,
      name: value("name"),
      processDescription: value("processDescription"),
      constructionType: value("constructionType"),
      ceilingHeight: value("ceilingHeight"),
      floor: value("floor"),
      roof: value("roof"),
      lighting: value("lighting"),
      ventilation: value("ventilation"),
      otherCharacteristics: value("otherCharacteristics"),
    };

    startTransition(async () => {
      if (createdId) {
        await afterCreate(createdId);
        return;
      }
      const result = ges
        ? await updateGesAction(ges.id, input)
        : await createGesAction(input);
      if (!result.ok) {
        setErrors(result.error.fields ?? {});
        setFormError(result.error.fields ? null : result.error.message);
        return;
      }
      savedSnapshot.current = readSnapshot();
      reportDirty();
      if (ges) {
        goTo(gesAfterSave({ mode: "update", id: ges.id, onboarding, returnTo }));
        return;
      }
      setCreatedId(result.data.id);
      await afterCreate(result.data.id);
    });
  }

  function goTo(href: string) {
    router.push(href);
    router.refresh();
  }

  async function afterCreate(id: string) {
    if (!pgrId) {
      goTo(gesAfterSave({ mode: "create", id, onboarding }));
      return;
    }
    const linked = await addGesToPgrAction(pgrId, { gesId: id });
    if (!linked.ok) {
      setFormError(
        "O GES foi criado, mas não foi possível vinculá-lo ao PGR. Use Vincular ao PGR para tentar de novo.",
      );
      return;
    }
    goTo(gesCreatedForPgrDestination({ id, pgrId }));
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      onChange={reportDirty}
      className="flex flex-col gap-4"
    >
      <FormError message={formError} fields={errors} focusOnError pending={pending} />

      <FormSection title="Identificação">
        <SelectField
          label="Empresa"
          name="companyId"
          value={companyId}
          onChange={selectCompany}
          options={companies.map((c) => ({ value: c.id, label: c.razaoSocial }))}
          error={errors.companyId}
        />
        <Combobox
          label="Unidade de obra"
          name="workUnitId"
          value={workUnitId}
          onChange={setWorkUnitId}
          search={(query) => searchWorkUnitOptionsAction({ ...query, companyId })}
          contextKey={`${companyId}:${reloadKey}`}
          disabled={!companyId}
          disabledReason="Escolha a empresa primeiro."
          emptyMessage="Esta empresa ainda não tem unidade de obra."
          error={errors.workUnitId}
        />
        {loadFailed ? (
          <div
            role="alert"
            className="rounded-field flex flex-wrap items-center gap-3 border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-900 sm:col-span-full"
          >
            <span>Não foi possível carregar as unidades de obra desta empresa.</span>
            <Button
              label="Tentar novamente"
              variant="secondary"
              onClick={() => setReloadKey((k) => k + 1)}
            />
          </div>
        ) : null}
        {noWorkUnits ? (
          // Quem enxerga a empresa no seletor pode cadastrar unidade nela: o colaborador
          // restrito a uma obra sempre vê essa obra, então nunca cai neste aviso.
          <p className="rounded-field border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 text-[13px] text-amber-800 sm:col-span-full">
            Esta empresa ainda não tem unidade de obra, e todo GES pertence a uma.{" "}
            <Link
              href={newWorkUnitHref({ companyId, ges, pgrId, returnTo, onboarding })}
              className="font-semibold underline"
            >
              Cadastrar unidade de obra
            </Link>
          </p>
        ) : null}
        <TextField
          label="Nome do GES"
          name="name"
          defaultValue={ges?.name}
          error={errors.name}
          isFullWidth
        />
        {exposedWorkers !== undefined ? (
          <div className="sm:col-span-full">
            <TextField
              label="Nº de trabalhadores expostos"
              name="_exposedWorkers"
              value={String(exposedWorkers)}
              readOnly
              isMono
              describedBy={exposedHintId}
            />
            {exposedComputed === undefined ? (
              <p id={exposedHintId} className="text-text-subtle mt-1 text-xs">
                Soma das funções vinculadas a este GES. Para mudar, altere a quantidade em{" "}
                <a href="#funcoes" className="font-semibold underline">
                  Funções vinculadas
                </a>{" "}
                ou ajuste em{" "}
                <a href="#expostos" className="font-semibold underline">
                  Número de expostos
                </a>
                .
              </p>
            ) : (
              <p id={exposedHintId} className="text-text-subtle mt-1 text-xs">
                Número informado no ajuste (a soma das funções dá {exposedComputed}). Para
                mudar, use{" "}
                <a href="#expostos" className="font-semibold underline">
                  Número de expostos
                </a>
                .
              </p>
            )}
          </div>
        ) : null}
      </FormSection>

      <FormSection title="Caracterização do ambiente">
        <div className="flex flex-col gap-1 sm:col-span-full">
          <FieldHint>{GES_FIELD_HINTS.processDescription}</FieldHint>
          <FieldHint>{GES_FIELD_HINTS.environment}</FieldHint>
        </div>
        <div>
          <TextField
            label="Pé-direito"
            name="ceilingHeight"
            defaultValue={formatDecimalInput(ges?.ceilingHeight)}
            error={errors.ceilingHeight}
          />
          <p className="text-text-subtle mt-1 text-xs">
            Utilize ponto ou vírgula para separar decimais: 2.50 ou 2,50. Deixe em branco
            se não for aplicável.
          </p>
        </div>
        <div>
          <SelectField
            label="Cobertura"
            name="roof"
            defaultValue={ges?.roof ?? ""}
            options={ROOF_OPTIONS}
            emptyLabel="— não informado —"
            error={errors.roof}
          />
          <p className="text-text-subtle mt-1 text-xs">
            Indica se o ambiente tem estrutura/telhado sobre a área de trabalho —
            relevante para avaliar exposição a agentes ambientais (chuva, sol,
            ventilação).
          </p>
        </div>
        {ENV_FIELDS.map((field) => (
          <TextField
            key={field.name}
            label={field.label}
            name={field.name}
            defaultValue={(ges?.[field.name] as string | null | undefined) ?? ""}
            error={errors[field.name]}
          />
        ))}
      </FormSection>

      <FieldError message={errors._} />
      <FormActions>
        {blockedReason ? (
          <p id={blockedReasonId} className="text-text-muted text-[13px]">
            {blockedReason}
          </p>
        ) : null}
        <SubmitButton
          pending={pending}
          label={submitLabel(ges, createdId)}
          blockedBy={blockedReason ? blockedReasonId : undefined}
        />
      </FormActions>
    </form>
  );
}

/** Obrigatórios ("*" e `aria-required`) derivados do schema do formulário (F8 · P10). */
function submitLabel(ges: Ges | undefined, createdId: string | null): string {
  if (ges) return "Salvar alterações";
  return createdId ? "Vincular ao PGR" : "Criar GES";
}

export function GesForm(props: Parameters<typeof GesFormFields>[0]) {
  return (
    <RequiredFields schema={gesInputSchema}>
      <GesFormFields {...props} />
    </RequiredFields>
  );
}
