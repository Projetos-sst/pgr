import { z } from "zod";

import { normalizeCnpj } from "./cnpj";
import {
  COMPANY_REGISTRATION_TYPES,
  isCaepfFormat,
  normalizeCaepf,
} from "./company-registration";
import { isValidCpf } from "./cpf";

import { cnpjSchema, riskGradeSchema } from "./validation";
import { optionalString, optionalUrl, requiredString } from "./form-fields";
import { companyModuleSchema } from "../platform/company-modules";

export type { Company } from "@/shared/db/schema";
export type { CompanyOption } from "@/shared/db/repositories/companies";

export const COMPANY_STATUSES = ["active", "pending", "inactive"] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export const companyStatusSchema = z.enum(COMPANY_STATUSES, {
  error: "Situação inválida",
});

/** Rótulos pt-BR da situação cadastral (enum em inglês no banco → UI pt-BR). */
export const COMPANY_STATUS_LABELS: Record<CompanyStatus, string> = {
  active: "Ativa",
  pending: "Pendente",
  inactive: "Inativa",
};

/** Tom do badge por situação (verde/âmbar/cinza), fiel ao mockup #188. */
export const COMPANY_STATUS_TONE: Record<CompanyStatus, "green" | "amber" | "neutral"> = {
  active: "green",
  pending: "amber",
  inactive: "neutral",
};

const cnpjOptional = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  cnpjSchema.optional(),
);

const riskGradeInput = z.coerce
  .number({ error: "Grau de risco é obrigatório (1 a 4)" })
  .pipe(riskGradeSchema);

const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/** NOB-110 (F6c1): CAEPF só com o formato (14 dígitos); o DV fica a conferir (D2.1). */
const caepfOptional = z.preprocess(
  blankToUndefined,
  z
    .string({ error: "CAEPF inválido" })
    .transform(normalizeCaepf)
    .refine(isCaepfFormat, { message: "CAEPF deve ter 14 dígitos" })
    .optional(),
);

/** CPF do empregador pessoa física (D2.2), com DV de CPF. */
const employerCpfOptional = z.preprocess(
  blankToUndefined,
  z
    .string({ error: "CPF do empregador inválido" })
    .transform((value) => value.replace(/\D/g, ""))
    .refine(isValidCpf, { message: "CPF do empregador inválido (dígito verificador)" })
    .optional(),
);

export const companyInputSchema = z
  .object({
    cnpj: cnpjOptional,
    /**
     * NOB-110 (F6c1): documento da alínea a do ASO (CNPJ ou CAEPF). Ausente: na criação = CNPJ; na
     * edição, a inscrição atual (tipo, CAEPF e CPF do empregador) fica como está — clientes que só
     * mandam o CNPJ não rebaixam a empresa com CAEPF.
     */
    registrationType: z
      .enum(COMPANY_REGISTRATION_TYPES, {
        error: "Tipo de inscrição inválido (CNPJ ou CAEPF)",
      })
      .optional(),
    caepf: caepfOptional,
    employerCpf: employerCpfOptional,
    razaoSocial: requiredString("Razão social é obrigatória"),
    nomeFantasia: optionalString,
    phone: optionalString,
    email: optionalString,
    cnae: optionalString,
    mainActivity: optionalString,
    riskGrade: riskGradeInput,
    logoPath: optionalString,
    website: optionalUrl,
    status: companyStatusSchema.default("active"),
    taxClassification: optionalString,
    zipCode: optionalString,
    street: optionalString,
    number: optionalString,
    complement: optionalString,
    district: optionalString,
    city: optionalString,
    state: optionalString,
  })
  .superRefine((value, ctx) => {
    // CAEPF ou CPF do empregador sem o tipo: recusa (nunca ignorados em silêncio).
    if (value.registrationType === undefined && (value.caepf || value.employerCpf))
      ctx.addIssue({
        code: "custom",
        path: ["registrationType"],
        message: "Informe o tipo de inscrição (CNPJ ou CAEPF) junto com o CAEPF.",
      });
    if (value.registrationType === "caepf" && !value.caepf)
      ctx.addIssue({
        code: "custom",
        path: ["caepf"],
        message: "Informe o CAEPF (inscrição escolhida para o ASO).",
      });
    // Minimização: o CPF do empregador só existe com CAEPF (S-2220 do empregador pessoa física).
    if (value.registrationType === "cnpj" && value.employerCpf)
      ctx.addIssue({
        code: "custom",
        path: ["employerCpf"],
        message: "O CPF do empregador só é informado com a inscrição por CAEPF.",
      });
  });

export type CompanyInput = z.input<typeof companyInputSchema>;
export type CompanyValues = z.output<typeof companyInputSchema>;

/**
 * Serviços escolhidos no cadastro (SEG-05; reextração da #137). Opcionais: sem seleção, a empresa
 * nasce sem módulos, como antes. Com seleção, o motivo (referência da contratação) é obrigatório,
 * igual à troca de serviço depois do cadastro. Só o owner habilita (regra da 0078, no core e no
 * banco). Só o cadastro aceita estes campos; a edição continua com `companyInputSchema`.
 */
export const companyInitialModulesSchema = z
  .object({
    initialModules: z
      .array(companyModuleSchema)
      .max(2)
      .default([])
      .refine(
        (modules) => new Set(modules).size === modules.length,
        "Selecione cada serviço uma vez só.",
      ),
    moduleReason: z.string().trim().max(500, "Use até 500 caracteres.").default(""),
  })
  .superRefine((value, ctx) => {
    if (value.initialModules.length && !value.moduleReason)
      ctx.addIssue({
        code: "custom",
        path: ["moduleReason"],
        message: "Informe a referência da contratação ou o motivo da habilitação.",
      });
  });

export const companyCreateSchema = companyInputSchema.and(companyInitialModulesSchema);
export type CompanyCreateInput = z.input<typeof companyCreateSchema>;
export type CompanyCreateValues = z.output<typeof companyCreateSchema>;

export type CompanyListItem = {
  pgrEnabled: boolean;
  medicineEnabled: boolean;
  id: string;
  razaoSocial: string;
  cnpj: string | null;
  /** NOB-110 (F6c1): inscrição escolhida para o ASO e o CAEPF, quando houver. */
  registrationType: "cnpj" | "caepf";
  caepf: string | null;
  city: string | null;
  state: string | null;
  status: CompanyStatus;
  /** Contagens derivadas na leitura (sem coluna) — colunas Funcion./GES do #188. */
  employeeCount: number;
  gesCount: number;
};

/** Formata CNPJ (14 caracteres) para exibição: 00.000.000/0000-00. */
export function formatCnpj(cnpj: string | null): string {
  if (!cnpj) return "—";
  const d = normalizeCnpj(cnpj);
  if (d.length !== 14) return cnpj;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/**
 * Aplica máscara de digitação progressiva ao CNPJ.
 * Preserva letras e números, trunca para 14 caracteres máximo,
 * e aplica a máscara 00.000.000/0000-00 conforme a quantidade de dígitos.
 * Funciona com qualquer quantidade de dígitos de 0 a 14 (idempotente).
 */
export function maskCnpjInput(value: string): string {
  // Preserva letras do CNPJ alfanumérico e remove caracteres de edição.
  const digits = normalizeCnpj(value).replace(/[^A-Z0-9]/g, "");

  // Trunca para máximo 14 dígitos
  if (digits.length === 0) return "";
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  if (digits.length <= 8)
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5)}`;
  if (digits.length <= 12) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  }
  // 13 ou 14 dígitos
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}
