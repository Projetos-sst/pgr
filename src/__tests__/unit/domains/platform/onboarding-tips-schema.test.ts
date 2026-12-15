/**
 * Coerência dica × formulário (F8 · P1, U-04): toda dica da Trilha de Sucesso que
 * afirma que um campo é obrigatório ou opcional declara o campo, e aqui a afirmação é
 * conferida contra o schema zod que valida o formulário de destino. Se o schema mudar
 * (ou alguém escrever uma dica nova sem declarar o campo), este teste falha.
 */
import type { z } from "zod";

import {
  ONBOARDING_STEP_DEFS,
  ONBOARDING_STEPS,
  type OnboardingFieldRef,
  type OnboardingForm,
} from "@/shared/domains/platform/onboarding";
import { companyModuleChangeSchema } from "@/shared/domains/platform/company-modules";
import { companyInputSchema } from "@/shared/domains/pgr/companies";
import { employeeInputSchema } from "@/shared/domains/pgr/employees";
import { epiCatalogInputSchema } from "@/shared/domains/pgr/epi-catalog";
import { gesInputSchema } from "@/shared/domains/pgr/ges";
import { pgrCreateSchema } from "@/shared/domains/pgr/pgr";
import { riskInputSchema } from "@/shared/domains/pgr/risk";
import { workUnitInputSchema } from "@/shared/domains/pgr/work-units";
import { serviceOrderCreateSchema } from "@/shared/domains/safety/service-order";

type AnyObjectSchema = z.ZodObject<z.ZodRawShape>;

const SCHEMAS: Record<OnboardingForm, AnyObjectSchema> = {
  companies: companyInputSchema as unknown as AnyObjectSchema,
  companyModules: companyModuleChangeSchema as unknown as AnyObjectSchema,
  workUnits: workUnitInputSchema as unknown as AnyObjectSchema,
  employees: employeeInputSchema as unknown as AnyObjectSchema,
  ges: gesInputSchema as unknown as AnyObjectSchema,
  risks: riskInputSchema as unknown as AnyObjectSchema,
  pgr: pgrCreateSchema as unknown as AnyObjectSchema,
  epiCatalog: epiCatalogInputSchema as unknown as AnyObjectSchema,
  serviceOrders: serviceOrderCreateSchema as unknown as AnyObjectSchema,
};

function splitRef(ref: OnboardingFieldRef): { form: OnboardingForm; field: string } {
  const [form, field] = ref.split(".") as [OnboardingForm, string];
  return { form, field };
}

function issuePaths(schema: AnyObjectSchema, input: Record<string, unknown>): string[] {
  const result = schema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.map((issue) => String(issue.path[0] ?? ""));
}

const claims = ONBOARDING_STEP_DEFS.flatMap((step) =>
  step.tips.flatMap((tip) => [
    ...(tip.requires ?? []).map((ref) => ({ step, tip, ref, kind: "requires" as const })),
    ...(tip.optional ?? []).map((ref) => ({ step, tip, ref, kind: "optional" as const })),
  ]),
);

describe("Trilha de Sucesso — dicas coerentes com os schemas zod", () => {
  it("há afirmações para conferir (o teste não passa vazio)", () => {
    expect(claims.filter((c) => c.kind === "requires").length).toBeGreaterThan(10);
    expect(claims.filter((c) => c.kind === "optional").length).toBeGreaterThan(3);
  });

  it.each(claims.map((c) => [c.ref, c.kind, c] as const))(
    "%s (%s): campo pertence ao formulário do passo e existe no schema",
    (_ref, _kind, { step, ref }) => {
      const { form, field } = splitRef(ref);
      expect(form).toBe(step.form);
      expect(Object.keys(SCHEMAS[form].shape)).toContain(field);
    },
  );

  it.each(claims.filter((c) => c.kind === "requires").map((c) => [c.ref, c] as const))(
    "%s: a dica diz obrigatório e o schema rejeita o campo ausente",
    (_ref, { ref }) => {
      const { form, field } = splitRef(ref);
      expect(issuePaths(SCHEMAS[form], {})).toContain(field);
    },
  );

  it.each(claims.filter((c) => c.kind === "optional").map((c) => [c.ref, c] as const))(
    "%s: a dica diz opcional e o schema aceita o campo ausente ou vazio",
    (_ref, { ref }) => {
      const { form, field } = splitRef(ref);
      expect(issuePaths(SCHEMAS[form], {})).not.toContain(field);
      expect(issuePaths(SCHEMAS[form], { [field]: "" })).not.toContain(field);
    },
  );

  it("toda dica que fala de obrigatoriedade declara os campos", () => {
    const undeclared = ONBOARDING_STEP_DEFS.flatMap((step) =>
      step.tips.filter(
        (tip) =>
          (/obrigat[óo]ri/i.test(tip.text) && !tip.requires?.length) ||
          (/opciona(l|is)/i.test(tip.text) && !tip.optional?.length),
      ),
    ).map((tip) => tip.text);
    expect(undeclared).toEqual([]);
  });

  it.each(ONBOARDING_STEP_DEFS.map((step) => [step.form, step] as const))(
    "%s: todo campo que o schema exige aparece no `requires` de alguma dica do passo",
    (form, step) => {
      // Derivado do schema (não de uma lista fixa): um campo obrigatório novo no
      // formulário faz este teste falhar até a dica do passo citá-lo (regressão de
      // U-04, em que CPF e Grau de Risco eram obrigatórios e a dica dizia o contrário).
      const requiredBySchema = [...new Set(issuePaths(SCHEMAS[form], {}))].sort();
      const declared = new Set(
        step.tips.flatMap((tip) => tip.requires ?? []).map((ref) => splitRef(ref).field),
      );
      expect(requiredBySchema.length).toBeGreaterThan(0);
      expect(requiredBySchema.filter((field) => !declared.has(field))).toEqual([]);
    },
  );

  it("a forma pública continua a mesma: dicas como texto, na mesma ordem", () => {
    expect(ONBOARDING_STEPS.map((s) => s.key)).toEqual(
      ONBOARDING_STEP_DEFS.map((s) => s.key),
    );
    for (const [i, step] of ONBOARDING_STEPS.entries()) {
      expect(step.tips).toEqual(ONBOARDING_STEP_DEFS[i]!.tips.map((t) => t.text));
      expect(Object.keys(step)).toEqual([
        "key",
        "group",
        "title",
        "description",
        "tips",
        "href",
      ]);
    }
  });

  it("nenhuma dica repete as afirmações erradas de antes (U-04)", () => {
    const all = ONBOARDING_STEPS.flatMap((s) => s.tips).join("\n");
    expect(all).not.toMatch(/CPF e dados pessoais podem ser completados depois/);
    expect(all).not.toMatch(/único campo obrigatório além do CNPJ/);
    expect(all).not.toMatch(/reúne automaticamente os GES/);
    expect(all).not.toMatch(/crie a unidade de obra direto no formulário/);
  });
});
