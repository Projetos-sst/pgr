/**
 * Mock genérico de módulo de Server Actions para testes de render de página (F8 · P10).
 * Uso: `jest.mock("<módulo>", () => require("./_helpers/action-mocks").mockActionModule())`.
 * Qualquer função exportada vira um `jest.fn` criado sob demanda que, sem configuração,
 * devolve falha — cada teste configura só o que a página precisa ler com sucesso.
 */
export const ACTION_FAIL = {
  ok: false,
  error: { code: "INTERNAL", message: "falha" },
} as const;

function registry(): jest.Mock[] {
  const g = globalThis as Record<string, unknown>;
  g.__p10ActionMocks ??= [];
  return g.__p10ActionMocks as jest.Mock[];
}

export function mockActionModule(): Record<string, unknown> {
  const target: Record<string | symbol, unknown> = { __esModule: true };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      if (typeof prop === "symbol" || prop === "then") return undefined;
      const fn = jest.fn(async () => ACTION_FAIL);
      registry().push(fn);
      obj[prop] = fn;
      return fn;
    },
  });
}

/** Volta todas as Actions mockadas para "falha". */
export function resetActionMocks(): void {
  for (const fn of registry()) {
    fn.mockReset();
    fn.mockResolvedValue(ACTION_FAIL);
  }
}

export function actionMock(module: string, fn: string): jest.Mock {
  return (jest.requireMock(module) as Record<string, jest.Mock>)[fn]!;
}
