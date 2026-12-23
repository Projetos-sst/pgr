import { z } from "zod";

const MEASUREMENT_PATTERN = /^\d+([.,]\d+)?$/;
const MONEY_THOUSANDS_PATTERN = /^[1-9]\d{0,2}(\.\d{3})+(,\d{1,2})?$/;
const MONEY_PLAIN_PATTERN = /^\d+([.,]\d{1,2})?$/;

export type DecimalNormalizer = (value: string) => string | undefined;

export const normalizeMeasurementDecimal: DecimalNormalizer = (value) =>
  MEASUREMENT_PATTERN.test(value) ? value.replace(",", ".") : undefined;

export const normalizeMoneyDecimal: DecimalNormalizer = (value) => {
  if (MONEY_THOUSANDS_PATTERN.test(value)) {
    return value.replaceAll(".", "").replace(",", ".");
  }
  return MONEY_PLAIN_PATTERN.test(value) ? value.replace(",", ".") : undefined;
};

export function optionalDecimalField(normalize: DecimalNormalizer, message: string) {
  return z
    .string()
    .trim()
    .transform((value, ctx) => {
      if (value === "") return undefined;
      const normalized = normalize(value);
      if (normalized === undefined) {
        ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      }
      return normalized;
    })
    .optional();
}

export function formatDecimalInput(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  return value.replace(".", ",");
}
