import { z } from "zod";

import { optionalUuid } from "@/shared/domains/pgr/form-fields";
import { companyModuleSchema } from "@/shared/domains/platform/company-modules";

/**
 * Seletor com busca no servidor (F8 · P11, §6 e G-14/G-21/G-27). Contrato comum às Actions
 * `search*Options` e ao modo seletor das listagens REST (`GET /api/v1/<recurso>?q=`): no
 * máximo `SELECT_OPTIONS_LIMIT` opções por busca e `hasMore` quando há mais — o seletor
 * nunca corta em silêncio, ele pede para refinar a busca.
 */
export const SELECT_OPTIONS_LIMIT = 20;
export const SELECT_OPTIONS_QUERY_MAX = 100;

export type SelectOption = {
  value: string;
  label: string;
  /** Linha de apoio (matrícula, função, unidade). Nunca CPF nem dado clínico. */
  description?: string | null;
};

export type SelectOptionsPage = { items: SelectOption[]; hasMore: boolean };

/**
 * Busca comum: `q` (texto livre, vazio = primeiras opções) e `id` (resolve o rótulo de um
 * valor já escolhido — edição ou `?companyId=` — pelo mesmo caminho isolado da busca).
 */
const baseQuery = {
  q: z
    .string()
    .trim()
    .max(SELECT_OPTIONS_QUERY_MAX, "Busca muito longa.")
    .optional()
    .transform((value) => value ?? ""),
  id: optionalUuid,
};

/** Os filtros de contexto só restringem (somam `AND` ao tenant e ao escopo). */
/** Serviço da empresa (`pgr`|`medicine`): só restringe às empresas com o serviço ativo. */
const moduleFilter = z.preprocess(
  (value) => (value === "" ? undefined : value),
  companyModuleSchema.optional(),
);

export const companyOptionsQuerySchema = z.object({
  ...baseQuery,
  module: moduleFilter,
});
/** `module` como na listagem de funcionários sem `q` (mesmo `companyModuleScope`). */
export const employeeOptionsQuerySchema = z.object({
  ...baseQuery,
  module: moduleFilter,
  companyId: optionalUuid,
  gesId: optionalUuid,
});
export const gesOptionsQuerySchema = z.object({
  ...baseQuery,
  companyId: optionalUuid,
  workUnitId: optionalUuid,
  purpose: z.enum(["assignment", "pgr"]).optional(),
});
export const workUnitOptionsQuerySchema = z.object({
  ...baseQuery,
  companyId: optionalUuid,
});
export const riskOptionsQuerySchema = z.object({
  ...baseQuery,
  companyId: optionalUuid,
  workUnitId: optionalUuid,
  gesId: optionalUuid,
});
export const vehicleOptionsQuerySchema = z.object({
  ...baseQuery,
  companyId: optionalUuid,
});
/** §18: incidente como origem (plano de ação, auditoria de risco). Dado de saúde P0. */
export const incidentOptionsQuerySchema = z.object({
  ...baseQuery,
  companyId: optionalUuid,
});

/** O que o seletor envia (antes da validação): texto e, para resolver um rótulo, o id. */
export type OptionsSearchInput = { q?: string; id?: string };

export type CompanyOptionsInput = OptionsSearchInput & { module?: string };
export type EmployeeOptionsInput = OptionsSearchInput & {
  module?: string;
  companyId?: string;
  gesId?: string;
};
export type GesOptionsInput = OptionsSearchInput & {
  companyId?: string;
  workUnitId?: string;
  purpose?: "assignment" | "pgr";
};
export type WorkUnitOptionsInput = OptionsSearchInput & { companyId?: string };
export type RiskOptionsInput = OptionsSearchInput & {
  companyId?: string;
  workUnitId?: string;
  gesId?: string;
};
export type VehicleOptionsInput = OptionsSearchInput & { companyId?: string };
export type IncidentOptionsInput = OptionsSearchInput & { companyId?: string };

/** Já validado (o que o repositório recebe). */
export type CompanyOptionsQuery = z.output<typeof companyOptionsQuerySchema>;
export type EmployeeOptionsQuery = z.output<typeof employeeOptionsQuerySchema>;
export type GesOptionsQuery = z.output<typeof gesOptionsQuerySchema>;
export type WorkUnitOptionsQuery = z.output<typeof workUnitOptionsQuerySchema>;
export type RiskOptionsQuery = z.output<typeof riskOptionsQuerySchema>;
export type VehicleOptionsQuery = z.output<typeof vehicleOptionsQuerySchema>;
export type IncidentOptionsQuery = z.output<typeof incidentOptionsQuerySchema>;

/**
 * Escapa os curingas do `LIKE`/`ILIKE` (`%`, `_` e a própria barra, o escape padrão do
 * Postgres): o que o usuário digita é sempre texto literal, nunca padrão.
 */
export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Padrão "contém" para `ILIKE`, com o termo escapado. O valor vai como parâmetro. */
export function containsPattern(term: string): string {
  return `%${escapeLikePattern(term)}%`;
}

/**
 * Corta no limite e diz se havia mais. O repositório busca `limit + 1` linhas: a linha a
 * mais só serve para saber que existe continuação.
 */
export function toOptionsPage<T>(
  rows: readonly T[],
  toOption: (row: T) => SelectOption,
  limit = SELECT_OPTIONS_LIMIT,
): SelectOptionsPage {
  return { items: rows.slice(0, limit).map(toOption), hasMore: rows.length > limit };
}

/** Junta as partes não vazias da linha de apoio (`"Matrícula 12 · Pedreiro"`). */
export function joinDescription(
  ...parts: readonly (string | null | undefined)[]
): string | null {
  const text = parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" · ");
  return text === "" ? null : text;
}
