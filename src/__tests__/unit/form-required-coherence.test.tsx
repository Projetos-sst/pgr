/**
 * F8 · P10 (§6, "Obrigatório × opcional"; G-20, G-39): nos formulários da Trilha e no
 * plano de ação, o "*" e o `aria-required` de cada campo saem do schema zod que valida
 * o envio. Para todo controle nomeado que é campo do schema: obrigatório na tela ⇔
 * obrigatório no schema. E nada de "(opcional)" solto nem "*" escrito no rótulo.
 */
// Primeiro import: as fábricas de `jest.mock` abaixo usam `mockActionModule`.
import { actionMock, mockActionModule, resetActionMocks } from "./_helpers/action-mocks";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import type { z } from "zod";

import { ActionPlanForm } from "@/app/(protected)/action-plans/_components/action-plan-form";
import { CompanyForm } from "@/app/(protected)/companies/_components/company-form";
import { EmployeeForm } from "@/app/(protected)/employees/_components/employee-form";
import { EpiCatalogForm } from "@/app/(protected)/epi-catalog/_components/epi-catalog-form";
import { GesForm } from "@/app/(protected)/ges/_components/ges-form";
import { PgrForm } from "@/app/(protected)/pgr/_components/pgr-form";
import { RiskForm } from "@/app/(protected)/risks/_components/risk-form";
import { ServiceOrderForm } from "@/app/(protected)/service-orders/_components/service-order-form";
import { WorkUnitForm } from "@/app/(protected)/work-units/_components/work-unit-form";
import { requiredFieldsOf } from "@/app/(protected)/_ui/required-fields";
import { companyInputSchema } from "@/shared/domains/pgr/companies";
import { employeeInputSchema } from "@/shared/domains/pgr/employees";
import { epiCatalogInputSchema } from "@/shared/domains/pgr/epi-catalog";
import { gesInputSchema } from "@/shared/domains/pgr/ges";
import { pgrCreateSchema } from "@/shared/domains/pgr/pgr";
import { riskInputSchema } from "@/shared/domains/pgr/risk";
import { workUnitInputSchema } from "@/shared/domains/pgr/work-units";
import { actionPlanCreateSchema } from "@/shared/domains/safety/action-plan";
import { serviceOrderCreateSchema } from "@/shared/domains/safety/service-order";

jest.mock("@/shared/server/actions/medicine/assignment-changes", () => ({
  // F6a: o formulário de funcionário mostra a prévia da troca de lotação (merge Medicina × F8).
  previewAssignmentRiskChangeAction: jest.fn(async () => ({
    ok: false,
    error: { code: "INTERNAL", message: "falha" },
  })),
}));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/shared/server/actions/pgr/ai-risk-suggestion", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/categories", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/companies", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/employees", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/epi-catalog", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/ges", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/pgr", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/risks", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/work-units", () => mockActionModule());
jest.mock("@/shared/server/actions/platform/notifications", () => mockActionModule());
jest.mock("@/shared/server/actions/safety/accidents", () => mockActionModule());
jest.mock("@/shared/server/actions/safety/action-plans", () => mockActionModule());
jest.mock("@/shared/server/actions/safety/ai-service-order-instructions", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/safety/service-orders", () => mockActionModule());

const COMPANY = {
  id: "c0000000-0000-4000-8000-000000000001",
  razaoSocial: "Construtora Fictícia Ltda",
  zipCode: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
};

type AnySchema = z.ZodType & { shape?: Record<string, unknown> };

const FORMS: [string, () => ReactElement, AnySchema][] = [
  ["Empresa", () => <CompanyForm />, companyInputSchema as AnySchema],
  [
    "Unidade de obra",
    () => <WorkUnitForm companies={[COMPANY]} />,
    workUnitInputSchema as AnySchema,
  ],
  [
    "Funcionário",
    () => <EmployeeForm companies={[COMPANY]} />,
    employeeInputSchema as AnySchema,
  ],
  ["GES", () => <GesForm companies={[COMPANY]} />, gesInputSchema as AnySchema],
  ["Risco (G-39)", () => <RiskForm companies={[]} />, riskInputSchema as AnySchema],
  ["PGR", () => <PgrForm companies={[COMPANY]} />, pgrCreateSchema as AnySchema],
  ["Catálogo de EPI", () => <EpiCatalogForm />, epiCatalogInputSchema as AnySchema],
  ["Ordem de Serviço", () => <ServiceOrderForm />, serviceOrderCreateSchema as AnySchema],
  [
    "Plano de ação (G-20)",
    () => (
      <ActionPlanForm
        initial={{
          type: null,
          what: "",
          why: "",
          who: "",
          where: "",
          when: null,
          how: "",
          howMuch: null,
          priority: null,
        }}
      />
    ),
    actionPlanCreateSchema as AnySchema,
  ],
];

beforeEach(() => {
  resetActionMocks();
  window.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
  // F8 · P11: unidade de obra e GES vêm da busca do seletor (Combobox).
  const empty = { ok: true, data: { items: [], hasMore: false } };
  actionMock(
    "@/shared/server/actions/pgr/work-units",
    "searchWorkUnitOptionsAction",
  ).mockResolvedValue(empty);
  actionMock(
    "@/shared/server/actions/pgr/ges",
    "searchGesOptionsAction",
  ).mockResolvedValue(empty);
});

function schemaKeys(schema: AnySchema): string[] {
  return Object.keys(schema.shape ?? {});
}

/**
 * Nome do campo de um controle. O Combobox (F8 · P11) envia pelo `<input type="hidden">`;
 * o campo visível (`role="combobox"`) tem `id` = `name` e é ele que leva o "*".
 */
function fieldName(el: HTMLElement): string | null {
  return (
    el.getAttribute("name") ?? (el.getAttribute("role") === "combobox" ? el.id : null)
  );
}

function labelText(el: HTMLElement): string {
  const labels = (el as HTMLInputElement).labels;
  return (labels?.[0] ?? el.closest("label"))?.textContent ?? "";
}

describe.each(FORMS)(
  "%s: obrigatórios na tela = obrigatórios no schema",
  (_name, ui, schema) => {
    it("cada controle do schema marca aria-required só se o schema exige", () => {
      const { container } = render(ui());
      const required = requiredFieldsOf(schema);
      const keys = new Set(schemaKeys(schema));
      const controls = Array.from(
        container.querySelectorAll<HTMLElement>(
          'input[name], select[name], textarea[name], input[role="combobox"]',
        ),
      ).filter(
        (el) =>
          keys.has(fieldName(el) ?? "") &&
          !["hidden", "file", "checkbox", "radio"].includes(
            el.getAttribute("type") ?? "",
          ),
      );
      expect(controls.length).toBeGreaterThan(0);

      const mismatches = controls
        .map((el) => {
          const name = fieldName(el)!;
          const ui = el.getAttribute("aria-required") === "true";
          return { name, ui, schema: required.has(name) };
        })
        .filter((c) => c.ui !== c.schema);
      expect(mismatches).toEqual([]);

      // Todo obrigatório do schema que tem controle na tela aparece com "*".
      const shown = new Set(controls.map((el) => fieldName(el)!));
      for (const name of required) {
        if (!shown.has(name)) continue;
        const el = controls.find((c) => fieldName(c) === name)!;
        expect(labelText(el)).toMatch(/\*/);
      }
    });

    it("sem '(opcional)' solto e sem '*' escrito à mão no rótulo", () => {
      const { container } = render(ui());
      expect(container.textContent).not.toMatch(/\(opcional\)/i);
      expect(container.textContent).not.toMatch(/\*\s*\*/);
    });
  },
);

it("G-39: no risco, Empresa (filtro do GES) não é obrigatória; o GES é", () => {
  const { container } = render(<RiskForm companies={[]} />);
  expect(container.querySelector('select[name="companyId"]')).not.toHaveAttribute(
    "aria-required",
  );
  // F8 · P11: o GES virou Combobox (campo visível com id = name).
  expect(container.querySelector('input[role="combobox"]#gesId')).toHaveAttribute(
    "aria-required",
    "true",
  );
});

it("G-20: o plano de ação marca os 5 campos do 5W2H e a origem", () => {
  const { container } = render(FORMS.at(-1)![1]());
  for (const name of ["what", "why", "who", "where", "how", "originType", "originId"]) {
    // O Combobox da origem (F8 · P11) leva o "*" no campo visível (id = name).
    const control = container.querySelector(
      `[name="${name}"]:not([type="hidden"]), input[role="combobox"]#${name}`,
    );
    expect(control).toHaveAttribute("aria-required", "true");
  }
});

describe("G-20: erro por campo no plano de ação", () => {
  it("sem origem: erro no campo Origem e resumo com foco e link para ele", async () => {
    const { container } = render(FORMS.at(-1)![1]());

    await act(async () => {
      fireEvent.submit(container.querySelector("form")!);
    });

    // Com `focusOnError` o resumo anuncia pelo foco, sem `role="alert"` (um anúncio só).
    const link = screen.getByRole("link", { name: "Selecione a origem do plano." });
    const summary = link.closest("[tabindex]");
    await waitFor(() => expect(summary).toHaveFocus());
    fireEvent.click(link);
    // O link leva ao campo visível do Combobox de origem (F8 · P11).
    expect(container.querySelector('input[role="combobox"]#originId')).toHaveFocus();
  });

  it("erros do servidor aparecem embaixo de cada campo do 5W2H", async () => {
    actionMock(
      "@/shared/server/actions/safety/action-plans",
      "updateActionPlanAction",
    ).mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Dados inválidos.",
        fields: { what: "O quê é obrigatório", who: "Quem é obrigatório" },
      },
    });
    const { container } = render(
      <ActionPlanForm
        id="p1"
        initial={{
          type: null,
          what: "",
          why: "x",
          who: "",
          where: "x",
          when: null,
          how: "x",
          howMuch: null,
          priority: null,
        }}
      />,
    );

    await act(async () => {
      fireEvent.submit(container.querySelector("form")!);
    });

    const what = screen.getByRole("textbox", { name: /O quê/ });
    expect(what).toHaveAttribute("aria-invalid", "true");
    expect(within(what.closest("label")!).getByText("O quê é obrigatório")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quem é obrigatório" })).toBeTruthy();
  });
});
