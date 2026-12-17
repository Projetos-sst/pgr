"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ChangeEvent, type FormEvent } from "react";

import {
  createCompanyAction,
  updateCompanyAction,
  uploadCompanyLogoAction,
} from "@/shared/server/actions/pgr/companies";
import type { CompanyCreateInput, Company } from "@/shared/domains/pgr/companies";
import {
  COMPANY_MODULES,
  COMPANY_MODULE_LABELS,
  type CompanyModule,
} from "@/shared/domains/platform/company-modules";
import {
  maskCnpjInput,
  COMPANY_STATUSES,
  COMPANY_STATUS_LABELS,
} from "@/shared/domains/pgr/companies";
import {
  CAEPF_CHECK_DIGIT_NOT_VERIFIED,
  COMPANY_REGISTRATION_TYPES,
  COMPANY_REGISTRATION_TYPE_OPTION_LABELS,
  EMPLOYER_CPF_HINT,
  type CompanyRegistrationType,
} from "@/shared/domains/pgr/company-registration";
import { useCnpjLookup } from "@/shared/integrations/client/use-cnpj-lookup";
import { companyInputSchema } from "@/shared/domains/pgr/companies";

import {
  CancelLink,
  FieldError,
  FormActions,
  FormError,
  FormSection,
  RequiredFields,
  SelectField,
  SubmitButton,
  TextField,
} from "../../_ui/form";
import { AddressFields, type AddressValue } from "../../_ui/address-fields";
import { companyAfterSave } from "../../_ui/after-save";

const RISK_GRADE_OPTIONS = [1, 2, 3, 4].map((n) => ({
  value: String(n),
  label: `Grau ${n}`,
}));

const REGISTRATION_TYPE_OPTIONS = COMPANY_REGISTRATION_TYPES.map((t) => ({
  value: t,
  label: COMPANY_REGISTRATION_TYPE_OPTION_LABELS[t],
}));

const STATUS_OPTIONS = COMPANY_STATUSES.map((s) => ({
  value: s,
  label: COMPANY_STATUS_LABELS[s],
}));

// Códigos mais comuns de classificação tributária do eSocial (S-1000 `classTrib`).
// Texto livre com sugestões — não bloqueia outros códigos.
const TAX_CLASSIFICATION_SUGGESTIONS = [
  "00",
  "01",
  "02",
  "03",
  "04",
  "06",
  "07",
  "08",
  "09",
  "10",
  "11",
  "60",
  "70",
  "80",
  "99",
] as const;

// Campos preenchidos pela consulta de CNPJ — controlados para permitir o autofill.
type CnpjFields = {
  cnpj: string;
  razaoSocial: string;
  nomeFantasia: string;
  cnae: string;
  mainActivity: string;
};

function cnpjFieldsFrom(company?: Company): CnpjFields {
  return {
    cnpj: company?.cnpj ?? "",
    razaoSocial: company?.razaoSocial ?? "",
    nomeFantasia: company?.nomeFantasia ?? "",
    cnae: company?.cnae ?? "",
    mainActivity: company?.mainActivity ?? "",
  };
}

function addressFrom(company?: Company): AddressValue {
  return {
    zipCode: company?.zipCode ?? "",
    street: company?.street ?? "",
    number: company?.number ?? "",
    complement: company?.complement ?? "",
    district: company?.district ?? "",
    city: company?.city ?? "",
    state: company?.state ?? "",
  };
}

function CompanyFormFields({
  company,
  logoUrl = null,
  onboarding = false,
  returnTo = null,
  canEnableModules = false,
}: {
  company?: Company;
  /** Só o owner habilita serviços no cadastro (regra da 0078; o servidor confere de novo). */
  canEnableModules?: boolean;
  /** URL assinada do logo já persistido (calculada no server, ver edit/page.tsx). */
  logoUrl?: string | null;
  /** Veio da Trilha de Sucesso (`?onboarding=1`): o destino depois de salvar a mantém. */
  onboarding?: boolean;
  /** Destino depois de salvar a edição (já validado por `safeReturnTo` na página). */
  returnTo?: string | null;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [fields, setFields] = useState<CnpjFields>(cnpjFieldsFrom(company));
  const [address, setAddress] = useState<AddressValue>(addressFrom(company));
  // NOB-110 (F6c1): inscrição da alínea a do ASO (CNPJ ou CAEPF), escolhida no cadastro.
  const [registrationType, setRegistrationType] = useState<CompanyRegistrationType>(
    company?.registrationType === "caepf" ? "caepf" : "cnpj",
  );
  const [logoPath, setLogoPath] = useState(company?.logoPath ?? "");
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(logoUrl);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [initialModules, setInitialModules] = useState<CompanyModule[]>([]);

  async function handleLogoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    // Permite reenviar o mesmo arquivo depois de um erro.
    event.target.value = "";
    if (!file) return;

    setLogoError(null);
    setLogoUploading(true);
    const formData = new FormData();
    formData.append("file", file);
    try {
      const result = await uploadCompanyLogoAction(formData);
      if (result.ok) {
        setLogoPath(result.data.storagePath);
        setLogoPreviewUrl(result.data.url);
      } else {
        setLogoError(result.error.message);
      }
    } catch {
      setLogoError("Falha ao enviar a imagem. Tente novamente.");
    } finally {
      setLogoUploading(false);
    }
  }

  const cnpjLookup = useCnpjLookup((found) => {
    setFields((prev) => ({
      ...prev,
      razaoSocial: found.razaoSocial || prev.razaoSocial,
      nomeFantasia: found.nomeFantasia || prev.nomeFantasia,
      cnae: found.cnae || prev.cnae,
      mainActivity: found.mainActivity || prev.mainActivity,
    }));
    setAddress((prev) => ({
      zipCode: found.address.zipCode || prev.zipCode,
      street: found.address.street || prev.street,
      number: found.address.number || prev.number,
      complement: found.address.complement || prev.complement,
      district: found.address.district || prev.district,
      city: found.address.city || prev.city,
      state: found.address.state || prev.state,
    }));
  });

  function setField(key: keyof CnpjFields) {
    return (value: string) => setFields((prev) => ({ ...prev, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const value = (key: string) => String(fd.get(key) ?? "");
    const input: CompanyCreateInput = {
      cnpj: fields.cnpj,
      registrationType,
      caepf: value("caepf"),
      employerCpf: registrationType === "caepf" ? value("employerCpf") : "",
      razaoSocial: fields.razaoSocial,
      nomeFantasia: fields.nomeFantasia,
      phone: value("phone"),
      email: value("email"),
      cnae: fields.cnae,
      mainActivity: fields.mainActivity,
      riskGrade: value("riskGrade"),
      status: value("status") as CompanyCreateInput["status"],
      taxClassification: value("taxClassification"),
      logoPath,
      website: value("website"),
      ...address,
      ...(!company && canEnableModules
        ? { initialModules, moduleReason: value("moduleReason") }
        : {}),
    };

    startTransition(async () => {
      const result = company
        ? await updateCompanyAction(company.id, input)
        : await createCompanyAction(input);
      if (result.ok) {
        router.push(
          companyAfterSave({
            mode: company ? "update" : "create",
            id: result.data.id,
            onboarding,
            returnTo,
          }),
        );
        router.refresh();
        return;
      }
      setErrors(result.error.fields ?? {});
      setFormError(result.error.fields ? null : result.error.message);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <FormError message={formError} fields={errors} focusOnError pending={pending} />

      <FormSection title="Identificação">
        <TextField
          label="Razão social"
          name="razaoSocial"
          isFullWidth
          value={fields.razaoSocial}
          onChange={setField("razaoSocial")}
          error={errors.razaoSocial}
        />
        <div>
          <TextField
            label="CNPJ"
            name="cnpj"
            isMono
            placeholder="00.000.000/0000-00"
            value={fields.cnpj}
            onChange={(value) => setField("cnpj")(maskCnpjInput(value))}
            onBlur={() => cnpjLookup.lookup(fields.cnpj)}
            error={errors.cnpj}
          />
          <CnpjStatus status={cnpjLookup.status} />
        </div>
        <SelectField
          label="Inscrição no ASO (NR-7 7.5.19.1 a)"
          name="registrationType"
          value={registrationType}
          onChange={(value) => setRegistrationType(value === "caepf" ? "caepf" : "cnpj")}
          options={REGISTRATION_TYPE_OPTIONS}
          error={errors.registrationType}
        />
        <div>
          <TextField
            label="CAEPF"
            name="caepf"
            isMono
            required={registrationType === "caepf"}
            placeholder="14 dígitos"
            defaultValue={company?.caepf}
            error={errors.caepf}
          />
          <span className="text-text-subtle mt-1 block text-xs">
            {CAEPF_CHECK_DIGIT_NOT_VERIFIED}
          </span>
        </div>
        {registrationType === "caepf" ? (
          <div>
            <TextField
              label="CPF do empregador"
              name="employerCpf"
              isMono
              placeholder="000.000.000-00"
              defaultValue={company?.employerCpf}
              error={errors.employerCpf}
            />
            <span className="text-text-subtle mt-1 block text-xs">
              {EMPLOYER_CPF_HINT}
            </span>
          </div>
        ) : null}
        <TextField
          label="Nome fantasia"
          name="nomeFantasia"
          value={fields.nomeFantasia}
          onChange={setField("nomeFantasia")}
          error={errors.nomeFantasia}
        />
        <SelectField
          label="Grau de Risco (NR-04)"
          name="riskGrade"
          defaultValue={company?.riskGrade != null ? String(company.riskGrade) : ""}
          options={RISK_GRADE_OPTIONS}
          error={errors.riskGrade}
        />
        <SelectField
          label="Situação"
          name="status"
          defaultValue={company?.status ?? "active"}
          options={STATUS_OPTIONS}
          error={errors.status}
        />
        <TextField
          label="CNAE"
          name="cnae"
          value={fields.cnae}
          onChange={setField("cnae")}
          error={errors.cnae}
        />
        <TextField
          label="Atividade principal"
          name="mainActivity"
          isFullWidth
          value={fields.mainActivity}
          onChange={setField("mainActivity")}
          error={errors.mainActivity}
        />
      </FormSection>

      <FormSection title="Contato & marca">
        <TextField
          label="Telefone"
          name="phone"
          defaultValue={company?.phone}
          error={errors.phone}
        />
        <TextField
          label="E-mail"
          name="email"
          type="email"
          defaultValue={company?.email}
          error={errors.email}
        />
        <TextField
          label="Site / portal"
          name="website"
          type="url"
          placeholder="https://www.empresa.com.br"
          defaultValue={company?.website}
          error={errors.website}
        />
        <div className="block sm:col-span-full">
          <span className="text-text-muted mb-1.5 block text-xs font-semibold">
            Logo da empresa
          </span>
          {logoPreviewUrl ? (
            <img
              src={logoPreviewUrl}
              alt="Logo da empresa"
              className="glass-panel rounded-card mb-2 h-24 w-24 object-contain p-2"
            />
          ) : null}
          <input
            type="file"
            name="logoFile"
            accept="image/png,image/jpeg"
            onChange={handleLogoChange}
            disabled={logoUploading}
            className="glass-input text-text rounded-card file:rounded-card file:bg-primary/10 file:text-primary hover:file:bg-primary/20 cursor-pointer px-3.5 py-2.5 text-sm outline-none file:mr-4 file:border-0 file:px-3 file:py-1 file:text-xs file:font-semibold disabled:cursor-not-allowed disabled:opacity-60"
          />
          <span className="text-text-subtle mt-1 block text-xs">
            PNG ou JPG — até 5 MB.
          </span>
          {logoUploading ? (
            <span className="text-text-subtle mt-1 block text-xs">Enviando…</span>
          ) : null}
          <FieldError message={logoError ?? errors.logoPath} />
        </div>
      </FormSection>

      <FormSection title="eSocial">
        <TextField
          label="Classificação tributária (S-1000)"
          name="taxClassification"
          isMono
          placeholder="Ex.: 01"
          suggestions={TAX_CLASSIFICATION_SUGGESTIONS}
          defaultValue={company?.taxClassification}
          error={errors.taxClassification}
        />
        <div className="block">
          <span className="text-text-muted mb-1.5 block text-xs font-semibold">
            Certificado digital A1 (.pfx)
          </span>
          <span className="glass-input rounded-field text-text-subtle flex h-[46px] items-center px-3.5 text-[13px]">
            Em breve — envio seguro do certificado
          </span>
        </div>
      </FormSection>

      <AddressFields value={address} onChange={setAddress} errors={errors} />

      {company ? null : (
        <FormSection title="Serviços contratados">
          {canEnableModules ? (
            <>
              {COMPANY_MODULES.map((module) => (
                <label key={module} className="text-text flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={initialModules.includes(module)}
                    onChange={(event) =>
                      setInitialModules((previous) =>
                        event.target.checked
                          ? [...previous, module]
                          : previous.filter((value) => value !== module),
                      )
                    }
                  />
                  {COMPANY_MODULE_LABELS[module]}
                </label>
              ))}
              <TextField
                label="Referência da contratação ou motivo"
                name="moduleReason"
                isFullWidth
                required={initialModules.length > 0}
                error={errors.moduleReason}
              />
              <FieldError message={errors.initialModules} />
              <p className="text-text-muted text-xs sm:col-span-full">
                Marque só os serviços contratados. Sem seleção, a empresa fica sem
                serviços até o administrador habilitar. A seleção não gera cobrança.
              </p>
            </>
          ) : (
            <p className="text-text-muted text-sm sm:col-span-full">
              O administrador habilita os serviços contratados depois do cadastro.
            </p>
          )}
        </FormSection>
      )}

      <FieldError message={errors._} />

      <FormActions>
        <CancelLink href="/companies" />
        <SubmitButton
          pending={pending}
          label={company ? "Salvar alterações" : "Criar empresa"}
        />
      </FormActions>
    </form>
  );
}

function CnpjStatus({
  status,
}: {
  status: "idle" | "loading" | "success" | "error" | "invalid";
}) {
  if (status === "loading") {
    return <span className="text-text-subtle mt-1 block text-xs">Buscando…</span>;
  }
  if (status === "error") {
    return (
      <span className="mt-1 block text-xs text-amber-600">
        CNPJ não encontrado. Preencha manualmente.
      </span>
    );
  }
  if (status === "invalid") {
    return (
      <span className="mt-1 block text-xs text-amber-600">
        CNPJ inválido — confira os dígitos.
      </span>
    );
  }
  return null;
}

/** Obrigatórios ("*" e `aria-required`) derivados do schema do formulário (F8 · P10). */
export function CompanyForm(props: Parameters<typeof CompanyFormFields>[0]) {
  return (
    <RequiredFields schema={companyInputSchema}>
      <CompanyFormFields {...props} />
    </RequiredFields>
  );
}
