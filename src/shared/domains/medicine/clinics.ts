import { z } from "zod";

import type { Clinic } from "@/shared/db/schema/clinics";

import { optionalString, requiredString } from "../pgr/form-fields";
import { cnpjSchema } from "../pgr/validation";

export type { Clinic };

/**
 * Clínicas/locais que executam os exames do PCMSO (questionário do médico, P2). Cadastro do
 * escritório; o plano de exames indica a clínica de cada exame. Sem portal de clínica (NOB-122).
 */
export const CLINIC_STATUSES = ["active", "inactive"] as const;
export type ClinicStatus = (typeof CLINIC_STATUSES)[number];
export const CLINIC_STATUS_LABELS: Record<ClinicStatus, string> = {
  active: "Ativa",
  inactive: "Inativa",
};

const cnpjOptional = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  cnpjSchema.optional(),
);

const emailOptional = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.email("E-mail inválido (ex.: contato@clinica.com.br)").optional(),
);

const stateOptional = z.preprocess(
  (value) =>
    typeof value === "string"
      ? value.trim() === ""
        ? undefined
        : value.trim().toUpperCase()
      : value,
  z
    .string()
    .regex(/^[A-Z]{2}$/, "UF com 2 letras (ex.: MA)")
    .optional(),
);

const limited = (max: number) =>
  optionalString.pipe(z.string().max(max, `Máximo de ${max} caracteres.`).optional());

export const clinicInputSchema = z.object({
  name: requiredString("Nome da clínica é obrigatório").pipe(
    z.string().max(200, "Máximo de 200 caracteres."),
  ),
  cnpj: cnpjOptional,
  zipCode: limited(20),
  street: limited(200),
  number: limited(20),
  complement: limited(200),
  district: limited(200),
  city: limited(200),
  state: stateOptional,
  phone: limited(40),
  email: emailOptional,
  contactName: limited(200),
  notes: limited(2000),
  status: z.enum(CLINIC_STATUSES, { error: "Status inválido" }).default("active"),
});

export type ClinicInput = z.input<typeof clinicInputSchema>;
export type ClinicValues = z.output<typeof clinicInputSchema>;

/** Opção (id + nome) para o select de clínica do plano de exames: só clínicas ativas. */
export type ClinicOption = Pick<Clinic, "id" | "name" | "city" | "state">;

export const CLINIC_CNPJ_TAKEN_MESSAGE =
  "Já existe uma clínica com este CNPJ neste escritório.";

export const CLINIC_IN_USE_MESSAGE =
  "Esta clínica está indicada em itens de plano de exames e não pode ser excluída. Inative o cadastro.";

/** "Cidade/UF" para listas; "—" quando não informado. */
export function clinicLocation(clinic: Pick<Clinic, "city" | "state">): string {
  const parts = [clinic.city?.trim(), clinic.state?.trim()].filter(Boolean);
  return parts.length ? parts.join("/") : "—";
}
