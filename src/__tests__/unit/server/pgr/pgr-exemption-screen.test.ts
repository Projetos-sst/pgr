/**
 * @jest-environment node
 */
import type { PgrExemptionEvent } from "@/shared/domains/pgr/pgr-exemption";

const listPgrExemptionEvents = jest.fn();
const memberNamesById = jest.fn();

jest.mock("server-only", () => ({}));
jest.mock("@/shared/db/repositories/pgr-exemption", () => ({
  listPgrExemptionEvents: (...a: unknown[]) => listPgrExemptionEvents(...a),
  companyRiskGradeForPgrExemption: jest.fn(async () => 2),
  listCompanyGesExposures: jest.fn(async () => []),
  assertPgrExemptionOwner: jest.fn(),
  insertPgrExemptionDeclaration: jest.fn(),
  insertPgrExemptionRevocation: jest.fn(),
  listLastPgrExemptionEvent: jest.fn(),
}));
jest.mock("@/shared/server/platform/member-names", () => ({
  REMOVED_MEMBER_LABEL: "usuário removido da equipe",
  memberNamesById: (...a: unknown[]) => memberNamesById(...a),
}));

import { getPgrExemptionScreen } from "@/shared/server/pgr/pgr-exemption-core";

const COMPANY = "11111111-1111-4111-8111-1111111111c1";
const ctx = {
  tenantId: "org_a",
  userId: "user_1",
  role: "owner" as const,
  plan: "free" as const,
};

const declared: PgrExemptionEvent = {
  id: "11111111-1111-4111-8111-1111111111e1",
  kind: "declared",
  companySize: "me",
  sizeEvidence: "Simples Nacional",
  digitalDeclarationOn: "2026-03-01",
  digitalDeclarationReference: null,
  riskGradeSnapshot: 2,
  reason: null,
  declaredBy: "user_1",
  declaredAt: "2026-03-02T12:00:00.000Z",
};

describe("tela da dispensa do PGR", () => {
  beforeEach(() => jest.clearAllMocks());

  it("sem histórico não consulta a equipe", async () => {
    listPgrExemptionEvents.mockResolvedValue([]);
    const screen = await getPgrExemptionScreen(ctx, COMPANY);
    expect(screen.history).toEqual([]);
    expect(memberNamesById).not.toHaveBeenCalled();
  });

  it("com histórico mostra o nome de quem registrou e marca quem saiu da equipe", async () => {
    listPgrExemptionEvents.mockResolvedValue([
      declared,
      { ...declared, id: "11111111-1111-4111-8111-1111111111e2", declaredBy: "user_2" },
    ]);
    memberNamesById.mockResolvedValue(new Map([["user_1", "Pessoa Fictícia"]]));
    const screen = await getPgrExemptionScreen(ctx, COMPANY);
    expect(screen.history.map((e) => e.declaredByName).sort()).toEqual([
      "Pessoa Fictícia",
      "usuário removido da equipe",
    ]);
  });
});
