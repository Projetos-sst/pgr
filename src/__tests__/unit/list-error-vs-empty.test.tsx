/**
 * F8 · P10 (§6, "Erro de leitura"): nas listas fora da Medicina, a falha de leitura
 * nunca vira "nenhum registro" (nem "tudo em dia", G-26). Para cada página tocada:
 * com a Action principal falhando, aparece o `ListErrorState` (role="alert", "Tentar
 * novamente") e nenhuma mensagem de vazio; com a Action devolvendo vazio, aparece o
 * `EmptyState` (com o CTA quando quem vê pode criar) e nenhum alerta.
 *
 * As Actions são mockadas por módulo com um Proxy: qualquer função exportada vira um
 * `jest.fn` que, sem configuração, devolve falha — cada caso configura só o que a
 * página precisa ler com sucesso.
 */
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

import TrainingCatalogPage from "@/app/(protected)/training-catalog/page";
import TrainingCompliancePage from "@/app/(protected)/training-compliance/page";
import TrainingExpiryPage from "@/app/(protected)/training-expiry/page";

const FAIL = { ok: false, error: { code: "INTERNAL", message: "falha" } } as const;

function mockActionModule(): Record<string, unknown> {
  const registry = ((globalThis as Record<string, unknown>).__p10ActionMocks ??=
    []) as jest.Mock[];
  const target: Record<string | symbol, unknown> = { __esModule: true };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      if (typeof prop === "symbol" || prop === "then") return undefined;
      const fn = jest.fn();
      registry.push(fn);
      obj[prop] = fn;
      return fn;
    },
  }) as Record<string, unknown>;
}

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(async () => ({
    orgId: "org_a",
    userId: "user_a",
    role: "owner",
    plan: "pro",
  })),
}));
jest.mock("@/shared/server/actions/pgr/training-catalog", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/training-records", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/job-role-required-trainings", () =>
  mockActionModule(),
);
jest.mock("@/shared/server/actions/pgr/employees", () => mockActionModule());

type Mocked = Record<string, jest.Mock>;
const actions = (path: string) => jest.requireMock(path) as Mocked;

const PAGED_EMPTY = { ok: true, data: { rows: [], total: 0 } } as const;
const LIST_EMPTY = { ok: true, data: [] } as const;

type Case = {
  name: string;
  render: () => Promise<ReactNode>;
  /** Action principal: falha no caso de erro, devolve `empty` no caso vazio. */
  target: [module: string, fn: string];
  empty: unknown;
  /** Leituras secundárias que a página precisa com sucesso nos dois casos. */
  ok?: [module: string, fn: string, value: unknown][];
  errorTitle: RegExp;
  emptyText: RegExp;
  cta?: { name: string; href: string };
};

const sp = <T extends object>(value: T = {} as T) => Promise.resolve(value);

const CASES: Case[] = [
  {
    name: "Conformidade de treinamentos (G-26)",
    render: () => TrainingCompliancePage(),
    target: [
      "@/shared/server/actions/pgr/job-role-required-trainings",
      "listNonComplianceAction",
    ],
    empty: LIST_EMPTY,
    errorTitle: /Não foi possível verificar a conformidade/,
    emptyText: /todos os obrigatórios estão em dia/,
  },
  {
    name: "Vencimento de treinamentos (G-26)",
    render: () => TrainingExpiryPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/training-records", "listTrainingExpiryAction"],
    empty: LIST_EMPTY,
    ok: [
      [
        "@/shared/server/actions/pgr/training-records",
        "getTrainingDueSummaryAction",
        { ok: true, data: { expired: 0, dueSoon: 0 } },
      ],
      ["@/shared/server/actions/pgr/employees", "listEmployeesAction", PAGED_EMPTY],
    ],
    errorTitle: /Não foi possível carregar os vencimentos/,
    emptyText: /tudo em dia por aqui/,
  },
  {
    name: "Catálogo de treinamentos",
    render: () => TrainingCatalogPage({ searchParams: sp() }),
    target: ["@/shared/server/actions/pgr/training-catalog", "listTrainingCatalogAction"],
    empty: PAGED_EMPTY,
    ok: [
      [
        "@/shared/server/actions/pgr/training-catalog",
        "listTrainingNormsAction",
        LIST_EMPTY,
      ],
    ],
    errorTitle: /Não foi possível carregar o catálogo de treinamentos/,
    emptyText: /Nenhum treinamento cadastrado/,
    cta: { name: "Novo Treinamento", href: "/training-catalog/new" },
  },
];

function resetActions() {
  const registry = ((globalThis as Record<string, unknown>).__p10ActionMocks ??
    []) as jest.Mock[];
  for (const fn of registry) {
    fn.mockReset();
    fn.mockResolvedValue(FAIL);
  }
}

function arrange(c: Case, mode: "error" | "empty") {
  resetActions();
  for (const [module, fn, value] of c.ok ?? []) {
    actions(module)[fn]!.mockResolvedValue(value);
  }
  const [module, fn] = c.target;
  actions(module)[fn]!.mockResolvedValue(mode === "error" ? FAIL : c.empty);
}

describe.each(CASES.map((c) => [c.name, c] as const))("%s — erro ≠ vazio", (_name, c) => {
  it("falha de leitura: alerta com 'Tentar novamente', nunca o vazio", async () => {
    arrange(c, "error");
    render(await c.render());

    const alerts = screen.getAllByRole("alert");
    const main = alerts.find((a) => c.errorTitle.test(a.textContent ?? ""));
    expect(main).toBeDefined();
    expect(main).toHaveTextContent("Tentar novamente");
    expect(screen.queryByText(c.emptyText)).toBeNull();
    expect(
      screen.queryByRole("heading", { level: 3, name: "Nenhum registro encontrado" }),
    ).toBeNull();
  });

  it("leitura vazia: estado vazio, sem alerta de falha", async () => {
    arrange(c, "empty");
    render(await c.render());

    expect(screen.getByText(c.emptyText)).toBeInTheDocument();
    expect(screen.queryByText(c.errorTitle)).toBeNull();
    if (c.cta) {
      const links = screen.getAllByRole("link", { name: c.cta.name });
      expect(links.some((l) => l.getAttribute("href") === c.cta!.href)).toBe(true);
    }
  });
});
