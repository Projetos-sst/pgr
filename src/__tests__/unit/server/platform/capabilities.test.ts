/**
 * §10 — contagem de leituras do escopo pelo helper de capacidades efetivas.
 *
 * Fora de Server Components o `React.cache` é só repasse; aqui ele é trocado por um memo com
 * a MESMA semântica (chave = argumentos primitivos, vida = request), zerado por `newRequest()`.
 * Isso prova que o helper memoiza pela chave org + usuário e que o owner não lê nada.
 */
type Memo = Map<string, unknown>;
type MemoGlobal = typeof globalThis & { __capabilityMemos?: Memo[] };

jest.mock("react", () => ({
  ...jest.requireActual("react"),
  cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
    const memo: Memo = new Map();
    const g = globalThis as MemoGlobal;
    (g.__capabilityMemos ??= []).push(memo);
    return (...args: A): R => {
      const key = JSON.stringify(args);
      if (!memo.has(key)) memo.set(key, fn(...args));
      return memo.get(key) as R;
    };
  },
}));
jest.mock("@/shared/server/actions/platform/access-scopes", () => ({
  listAccessScopesAction: jest.fn(),
}));

import {
  CREATE_COMPANY,
  CREATE_RECORD,
  createInArea,
} from "@/shared/domains/platform/capabilities";
import { listAccessScopesAction } from "@/shared/server/actions/platform/access-scopes";
import {
  canPerform,
  loadEffectiveCapabilities,
} from "@/shared/server/platform/capabilities";

const scopeReads = jest.mocked(listAccessScopesAction);
const SAFETY = createInArea("safety");
const HEALTH = createInArea("health");

const owner = { tenantId: "org_a", userId: "user_owner", role: "owner" };
const collaborator = { tenantId: "org_a", userId: "user_collab", role: "collaborator" };

function newRequest(): void {
  for (const memo of (globalThis as MemoGlobal).__capabilityMemos ?? []) memo.clear();
}

const scopeView = (area: "safety" | "health") => ({
  id: `s_${area}`,
  userId: collaborator.userId,
  companyId: "c1",
  companyName: "Empresa",
  workUnitId: null,
  workUnitName: null,
  area,
  grantedBy: owner.userId,
  grantedAt: new Date(0),
});

beforeEach(() => {
  newRequest();
  scopeReads.mockReset();
  scopeReads.mockResolvedValue({ ok: true, data: [scopeView("health")] });
});

describe("loadEffectiveCapabilities — leituras do escopo", () => {
  it("owner: 0 leituras, por mais CTAs que a tela tenha", async () => {
    const caps = await loadEffectiveCapabilities(owner, [CREATE_COMPANY, SAFETY, HEALTH]);
    await canPerform(owner, CREATE_COMPANY);
    await canPerform(owner, SAFETY);
    expect(caps.can(SAFETY)).toBe(true);
    expect(scopeReads).not.toHaveBeenCalled();
  });

  it("colaborador: 1 leitura por request, com vários CTAs e várias chamadas", async () => {
    const caps = await loadEffectiveCapabilities(collaborator, [
      CREATE_COMPANY,
      SAFETY,
      HEALTH,
    ]);
    const [company, pgr, exam] = await Promise.all([
      canPerform(collaborator, CREATE_COMPANY),
      canPerform(collaborator, SAFETY),
      canPerform(collaborator, HEALTH),
    ]);
    expect(scopeReads).toHaveBeenCalledTimes(1);
    expect(scopeReads).toHaveBeenCalledWith(collaborator.userId);
    expect([company, pgr, exam]).toEqual([false, false, true]);
    expect(caps.areas).toEqual(["health"]);
  });

  it("colaborador pedindo só cadastro do escritório: 0 leituras", async () => {
    expect(await canPerform(collaborator, CREATE_RECORD)).toBe(true);
    expect(scopeReads).not.toHaveBeenCalled();
  });

  it("sem cache entre tenants/usuários nem entre requests", async () => {
    await canPerform(collaborator, SAFETY);
    await canPerform({ ...collaborator, tenantId: "org_b" }, SAFETY);
    await canPerform({ ...collaborator, userId: "user_other" }, SAFETY);
    expect(scopeReads).toHaveBeenCalledTimes(3);
    newRequest();
    await canPerform(collaborator, SAFETY);
    expect(scopeReads).toHaveBeenCalledTimes(4);
  });

  it("leitura com falha: bloqueia as ações não confirmadas", async () => {
    scopeReads.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "x" },
    });
    const caps = await loadEffectiveCapabilities(collaborator, [CREATE_COMPANY, HEALTH]);
    expect(caps.can(CREATE_COMPANY)).toBe(false);
    expect(caps.can(HEALTH)).toBe(false);
    expect(caps.can(CREATE_RECORD)).toBe(true);
  });

  it("ação não pedida e dependente do escopo responde false (não confirmada)", async () => {
    const caps = await loadEffectiveCapabilities(collaborator, [CREATE_RECORD]);
    expect(scopeReads).not.toHaveBeenCalled();
    expect(caps.can(HEALTH)).toBe(false);
  });
});
