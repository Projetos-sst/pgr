"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
} from "react";

import {
  createEmployeeAction,
  updateEmployeeAction,
  listGesFunctionsAction,
  uploadEmployeePhotoAction,
} from "@/shared/server/actions/pgr/employees";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";
import type { EmployeeInput, Employee } from "@/shared/domains/pgr/employees";
import { maskCpfInput } from "@/shared/domains/pgr/employees";
import type { JobRoleOption } from "@/shared/domains/pgr/ges";
import type { CompanyOption } from "@/shared/domains/pgr/companies";
import { employeeInputSchema } from "@/shared/domains/pgr/employees";

import {
  CancelLink,
  FieldError,
  FormActions,
  FormError,
  FormSection,
  FormSteps,
  RequiredFields,
  SelectField,
  StepBackButton,
  StepNextButton,
  SubmitButton,
  TextField,
  type FormStep,
} from "../../_ui/form";
import { stepsWithError } from "../../_ui/form-steps";
import { Combobox } from "../../_ui/combobox";
import { AddressFields, type AddressValue } from "../../_ui/address-fields";
import { AssignmentChangeFields } from "./assignment-change-fields";
import { employeeAfterSave } from "../../_ui/after-save";

function addressFrom(source?: Employee | null): AddressValue {
  return {
    zipCode: source?.zipCode ?? "",
    street: source?.street ?? "",
    number: source?.number ?? "",
    complement: source?.complement ?? "",
    district: source?.district ?? "",
    city: source?.city ?? "",
    state: source?.state ?? "",
  };
}

const SEX_OPTIONS = [
  { value: "male", label: "Masculino" },
  { value: "female", label: "Feminino" },
  { value: "not_informed", label: "Não informado" },
];
const MARITAL_OPTIONS = [
  { value: "single", label: "Solteiro(a)" },
  { value: "married", label: "Casado(a)" },
  { value: "divorced", label: "Divorciado(a)" },
  { value: "widowed", label: "Viúvo(a)" },
  { value: "stable_union", label: "União estável" },
];
const STATUS_OPTIONS = [
  { value: "active", label: "Ativo" },
  { value: "on_leave", label: "Afastado" },
  { value: "dismissed", label: "Desligado" },
];

const STEPS: FormStep[] = [
  { title: "Dados pessoais", hint: "Nome, CPF e contato" },
  { title: "Vínculo & função", hint: "Empresa, GES e função" },
  { title: "Documentos & crachá", hint: "RG, crachá e foto" },
  { title: "Endereço", hint: "CEP e logradouro" },
];

/** Campos de cada etapa — usado para abrir a etapa do primeiro erro do servidor. */
const STEP_FIELDS: readonly (readonly string[])[] = [
  ["fullName", "cpf", "birthDate", "phone", "email", "sex", "maritalStatus"],
  [
    "companyId",
    "gesId",
    "jobRoleId",
    "registration",
    "admissionDate",
    "dismissalDate",
    "status",
    "assignmentEffectiveOn",
  ],
  ["rg", "badgeNumber", "badgeValidUntil", "bloodType", "photoPath"],
  ["zipCode", "street", "number", "complement", "district", "city", "state"],
];

function EmployeeFormFields({
  companies,
  employee,
  photoUrl = null,
  initialCompanyId,
  onboarding = false,
}: {
  companies: CompanyOption[];
  employee?: Employee;
  /** URL assinada da foto já persistida (calculada no server, ver edit/page.tsx). */
  photoUrl?: string | null;
  /** Empresa pré-selecionada num cadastro novo (já conferida contra a lista da sessão). */
  initialCompanyId?: string;
  /** Veio da Trilha de Sucesso (`?onboarding=1`): depois de salvar, volta para a Trilha. */
  onboarding?: boolean;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [companyId, setCompanyId] = useState(
    employee?.companyId ?? initialCompanyId ?? "",
  );
  const [cpf, setCpf] = useState(employee?.cpf ?? "");
  const [gesId, setGesId] = useState(employee?.gesId ?? "");
  const [jobRoleId, setJobRoleId] = useState(employee?.jobRoleId ?? "");
  const [functionOptions, setFunctionOptions] = useState<JobRoleOption[]>([]);
  // Só afirma "sem GES"/"sem funções" depois de uma leitura bem-sucedida (erro ≠ vazio).
  const [emptyGesFor, setEmptyGesFor] = useState<string | null>(null);
  const [functionsLoadedFor, setFunctionsLoadedFor] = useState<string | null>(null);
  const [functionsFailedFor, setFunctionsFailedFor] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [address, setAddress] = useState<AddressValue>(addressFrom(employee));
  const [step, setStep] = useState(0);

  // Foto (issue #16) — mesmo padrão do logo de empresa (issue #4): sobe ao
  // Storage assim que o arquivo é escolhido, não no submit do form.
  const [photoPath, setPhotoPath] = useState(employee?.photoPath ?? "");
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(photoUrl);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  async function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    // Permite reenviar o mesmo arquivo depois de um erro.
    event.target.value = "";
    if (!file) return;

    setPhotoError(null);
    setPhotoUploading(true);
    const formData = new FormData();
    formData.append("file", file);
    try {
      const result = await uploadEmployeePhotoAction(formData);
      if (result.ok) {
        setPhotoPath(result.data.storagePath);
        setPhotoPreviewUrl(result.data.url);
      } else {
        setPhotoError(result.error.message);
      }
    } catch {
      setPhotoError("Falha ao enviar a imagem. Tente novamente.");
    } finally {
      setPhotoUploading(false);
    }
  }

  const isLastStep = step === STEPS.length - 1;

  function goToStep(next: number) {
    setStep(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // G-13: a empresa tem algum GES? Basta a primeira página da busca do seletor (F8 · P11);
  // as opções em si vêm do próprio Combobox, com busca no servidor (G-14, sem teto de 100).
  useEffect(() => {
    if (!companyId) return;
    let active = true;
    (async () => {
      const result = await searchGesOptionsAction({ companyId, purpose: "assignment" });
      if (!active) return;
      setEmptyGesFor(result.ok && result.data.items.length === 0 ? companyId : null);
    })();
    return () => {
      active = false;
    };
  }, [companyId, reloadKey]);

  useEffect(() => {
    if (!gesId) return;
    let active = true;
    (async () => {
      const result = await listGesFunctionsAction(gesId);
      if (!active) return;
      setFunctionOptions(result.ok ? result.data : []);
      setFunctionsLoadedFor(result.ok ? gesId : null);
      setFunctionsFailedFor(result.ok ? null : gesId);
    })();
    return () => {
      active = false;
    };
  }, [gesId, reloadKey]);

  const companyWithoutGes = companyId !== "" && emptyGesFor === companyId;
  const gesWithoutFunctions =
    gesId !== "" && functionsLoadedFor === gesId && functionOptions.length === 0;
  const functionsFailed = gesId !== "" && functionsFailedFor === gesId;

  function selectCompany(value: string) {
    setCompanyId(value);
    setGesId("");
    setJobRoleId("");
    setEmptyGesFor(null);
    setFunctionOptions([]);
  }

  const assignmentChanged =
    !!employee &&
    (companyId !== employee.companyId ||
      gesId !== (employee.gesId ?? "") ||
      jobRoleId !== (employee.jobRoleId ?? ""));

  function selectGes(value: string) {
    setGesId(value);
    setJobRoleId("");
    setFunctionOptions([]);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Enter em um campo submete o form nativo — nas etapas iniciais isso avança.
    if (!isLastStep) {
      goToStep(step + 1);
      return;
    }
    const fd = new FormData(event.currentTarget);
    const value = (key: string) => String(fd.get(key) ?? "");
    const input: EmployeeInput = {
      companyId,
      gesId,
      jobRoleId,
      fullName: value("fullName"),
      cpf,
      birthDate: value("birthDate"),
      sex: value("sex"),
      maritalStatus: value("maritalStatus"),
      status: value("status"),
      phone: value("phone"),
      email: value("email"),
      rg: value("rg"),
      badgeNumber: value("badgeNumber"),
      badgeValidUntil: value("badgeValidUntil"),
      registration: value("registration"),
      bloodType: value("bloodType"),
      admissionDate: value("admissionDate"),
      dismissalDate: value("dismissalDate"),
      ...address,
      photoPath,
    };

    startTransition(async () => {
      const result = employee
        ? await updateEmployeeAction(employee.id, {
            ...input,
            // NOB-110 (F6a): data da troca de lotação (vazia = hoje no servidor).
            assignmentEffectiveOn: assignmentChanged
              ? value("assignmentEffectiveOn")
              : undefined,
          })
        : await createEmployeeAction(input);
      if (result.ok) {
        router.push(
          employeeAfterSave({
            mode: employee ? "update" : "create",
            id: result.data.id,
            onboarding,
          }),
        );
        router.refresh();
        return;
      }
      const fields = result.error.fields ?? {};
      setErrors(fields);
      setFormError(result.error.fields ? null : result.error.message);
      const [firstInvalid] = stepsWithError(STEP_FIELDS, fields);
      if (firstInvalid !== undefined) goToStep(firstInvalid);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <FormSteps
        steps={STEPS}
        current={step}
        onSelect={goToStep}
        invalidSteps={stepsWithError(STEP_FIELDS, errors)}
      />

      <FormError message={formError} fields={errors} focusOnError pending={pending} />

      <FormSection title="Dados pessoais" hidden={step !== 0}>
        <TextField
          label="Nome completo"
          name="fullName"
          isFullWidth
          placeholder="Ex.: João Ferreira da Silva"
          defaultValue={employee?.fullName}
          error={errors.fullName}
        />
        <TextField
          label="CPF"
          name="cpf"
          isMono
          placeholder="000.000.000-00"
          value={cpf}
          onChange={(value) => setCpf(maskCpfInput(value))}
          error={errors.cpf}
        />
        <TextField
          label="Data de nascimento"
          name="birthDate"
          type="date"
          defaultValue={employee?.birthDate}
        />
        <TextField
          label="Telefone"
          name="phone"
          placeholder="(00) 00000-0000"
          defaultValue={employee?.phone}
        />
        <TextField
          label="E-mail"
          name="email"
          type="email"
          placeholder="nome@empresa.com"
          defaultValue={employee?.email}
        />
        <SelectField
          label="Sexo"
          name="sex"
          defaultValue={employee?.sex}
          options={SEX_OPTIONS}
          emptyLabel="— não informado —"
        />
        <SelectField
          label="Estado civil"
          name="maritalStatus"
          defaultValue={employee?.maritalStatus}
          options={MARITAL_OPTIONS}
          emptyLabel="— não informado —"
        />
      </FormSection>

      <FormSection title="Vínculo & função" hidden={step !== 1}>
        <SelectField
          label="Empresa"
          name="companyId"
          value={companyId}
          onChange={selectCompany}
          options={companies.map((c) => ({ value: c.id, label: c.razaoSocial }))}
          error={errors.companyId}
        />
        <Combobox
          label="GES"
          name="gesId"
          value={gesId}
          onChange={selectGes}
          search={(query) =>
            searchGesOptionsAction({ ...query, companyId, purpose: "assignment" })
          }
          contextKey={`${companyId}:${reloadKey}`}
          disabled={!companyId}
          disabledReason="Escolha a empresa primeiro."
          placeholder="— sem GES — (digite para buscar)"
          emptyMessage="Esta empresa ainda não tem GES."
          error={errors.gesId}
        />
        <SelectField
          label="Função (do GES)"
          name="jobRoleId"
          value={jobRoleId}
          onChange={setJobRoleId}
          options={functionOptions.map((f) => ({ value: f.jobRoleId, label: f.title }))}
          emptyLabel={
            functionsFailed
              ? "Funções não carregadas"
              : gesWithoutFunctions
                ? "GES sem funções"
                : "— sem função —"
          }
          error={errors.jobRoleId}
        />
        {employee && assignmentChanged && (
          <AssignmentChangeFields
            employeeId={employee.id}
            sameCompany={companyId === employee.companyId}
            gesId={gesId}
            jobRoleId={jobRoleId}
            error={errors.assignmentEffectiveOn}
          />
        )}
        {functionsFailed ? (
          <p
            role="alert"
            className="rounded-field border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-900 sm:col-span-full"
          >
            Não foi possível carregar as funções deste GES. Isso não significa que ele não
            tenha funções.{" "}
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="font-semibold underline"
            >
              Tentar novamente
            </button>
          </p>
        ) : null}
        {companyWithoutGes || gesWithoutFunctions ? (
          // G-13: seletor vazio explica e oferece o cadastro. Abre em outra aba para não
          // perder o que já foi digitado aqui; "Atualizar" relê GES e funções.
          <p className="rounded-field border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 text-[13px] text-amber-800 sm:col-span-full">
            {companyWithoutGes
              ? "Esta empresa ainda não tem GES. O funcionário pode ser salvo sem GES e vinculado depois."
              : "Este GES ainda não tem funções vinculadas. O funcionário pode ser salvo sem função e vinculado depois."}{" "}
            <Link
              href={
                companyWithoutGes
                  ? `/ges/new?companyId=${encodeURIComponent(companyId)}`
                  : `/ges/${encodeURIComponent(gesId)}/edit#funcoes`
              }
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold underline"
            >
              {companyWithoutGes ? "Cadastrar GES" : "Vincular funções ao GES"}
              <span className="sr-only"> (abre em nova aba)</span>
            </Link>{" "}
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="font-semibold underline"
            >
              Atualizar
            </button>
          </p>
        ) : null}
        <TextField
          label="Matrícula"
          name="registration"
          isMono
          placeholder="Ex.: 004821"
          defaultValue={employee?.registration}
        />
        <TextField
          label="Data de admissão"
          name="admissionDate"
          type="date"
          defaultValue={employee?.admissionDate}
        />
        <TextField
          label="Data de desligamento"
          name="dismissalDate"
          type="date"
          defaultValue={employee?.dismissalDate}
        />
        <SelectField
          label="Situação"
          name="status"
          defaultValue={employee?.status ?? "active"}
          options={STATUS_OPTIONS}
          error={errors.status}
        />
      </FormSection>

      <FormSection title="Documentos & crachá" columns={3} hidden={step !== 2}>
        <TextField label="RG" name="rg" isMono defaultValue={employee?.rg} />
        <TextField
          label="Crachá"
          name="badgeNumber"
          isMono
          defaultValue={employee?.badgeNumber}
        />
        <TextField
          label="Validade do crachá"
          name="badgeValidUntil"
          type="date"
          defaultValue={employee?.badgeValidUntil}
        />
        <TextField
          label="Tipo sanguíneo"
          name="bloodType"
          placeholder="Ex.: O+"
          defaultValue={employee?.bloodType}
        />
        <div className="block sm:col-span-full">
          <span className="text-text-muted mb-1.5 block text-xs font-semibold">
            Foto do funcionário
          </span>
          {photoPreviewUrl ? (
            <img
              src={photoPreviewUrl}
              alt="Foto do funcionário"
              className="glass-panel rounded-card mb-2 h-24 w-24 object-cover p-1"
            />
          ) : null}
          <input
            type="file"
            name="photoFile"
            accept="image/png,image/jpeg"
            onChange={handlePhotoChange}
            disabled={photoUploading}
            className="glass-input text-text rounded-card file:rounded-card file:bg-primary/10 file:text-primary hover:file:bg-primary/20 cursor-pointer px-3.5 py-2.5 text-sm outline-none file:mr-4 file:border-0 file:px-3 file:py-1 file:text-xs file:font-semibold disabled:cursor-not-allowed disabled:opacity-60"
          />
          <span className="text-text-subtle mt-1 block text-xs">
            PNG ou JPG — até 5 MB.
          </span>
          {photoUploading ? (
            <span className="text-text-subtle mt-1 block text-xs">Enviando…</span>
          ) : null}
          <FieldError message={photoError ?? errors.photoPath} />
        </div>
      </FormSection>

      <AddressFields
        value={address}
        onChange={setAddress}
        errors={errors}
        hidden={step !== 3}
      />

      <FieldError message={errors._} />
      <FormActions>
        {step === 0 ? (
          <CancelLink href={employee ? `/employees/${employee.id}` : "/employees"} />
        ) : (
          <StepBackButton onClick={() => goToStep(step - 1)} />
        )}
        {isLastStep ? (
          <SubmitButton
            pending={pending}
            label={employee ? "Salvar alterações" : "Salvar funcionário"}
          />
        ) : (
          <StepNextButton onClick={() => goToStep(step + 1)} />
        )}
      </FormActions>
    </form>
  );
}

/** Obrigatórios ("*" e `aria-required`) derivados do schema do formulário (F8 · P10). */
export function EmployeeForm(props: Parameters<typeof EmployeeFormFields>[0]) {
  return (
    <RequiredFields schema={employeeInputSchema}>
      <EmployeeFormFields {...props} />
    </RequiredFields>
  );
}
