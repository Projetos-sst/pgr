import { z } from "zod";

export type ExposedWorkersRow = { gesId: string; total: number | null };

export function resolveExposedTotal(row: { total: number | null } | undefined): number {
  return row?.total ?? 0;
}

export function buildExposedWorkersMap(
  rows: ExposedWorkersRow[],
): Record<string, number> {
  return Object.fromEntries(rows.map((r) => [r.gesId, r.total ?? 0]));
}

export type EffectiveExposed = {
  computed: number;
  informed: number | null;
  effective: number;
  adjusted: boolean;
};

export function resolveEffectiveExposed(input: {
  computed: number;
  informed: number | null;
}): EffectiveExposed {
  return {
    computed: input.computed,
    informed: input.informed,
    effective: input.informed ?? input.computed,
    adjusted: input.informed !== null,
  };
}

export const GES_EXPOSED_REASON_MIN_LENGTH = 10;

export const gesExposedWorkersInputSchema = z.object({
  informed: z.coerce
    .number({ error: "Número de expostos é obrigatório" })
    .int({ error: "Número de expostos deve ser um inteiro" })
    .positive({ error: "Número de expostos deve ser maior que zero" }),
  reason: z
    .string({ error: "Justificativa é obrigatória" })
    .trim()
    .min(GES_EXPOSED_REASON_MIN_LENGTH, {
      error: `Justificativa deve ter ao menos ${GES_EXPOSED_REASON_MIN_LENGTH} caracteres`,
    }),
});

export type GesExposedWorkersInput = z.input<typeof gesExposedWorkersInputSchema>;
export type GesExposedWorkersValues = z.output<typeof gesExposedWorkersInputSchema>;

export type GesExposedWorkersDto = EffectiveExposed & {
  reason: string | null;
  informedBy: string | null;
  informedAt: Date | null;
};

export function toGesExposedWorkersDto(input: {
  computed: number;
  informed: number | null;
  reason: string | null;
  informedBy: string | null;
  informedAt: Date | null;
}): GesExposedWorkersDto {
  return {
    ...resolveEffectiveExposed({ computed: input.computed, informed: input.informed }),
    reason: input.reason,
    informedBy: input.informedBy,
    informedAt: input.informedAt,
  };
}
