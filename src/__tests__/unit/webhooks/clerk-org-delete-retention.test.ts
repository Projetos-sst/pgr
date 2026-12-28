/** @jest-environment node */
/**
 * NOB-110 (F2a, A-02, D2.9): `organization.deleted` do Clerk com registro de saúde sob guarda. O
 * banco recusa (gatilho `orgs_health_records_guard`, 23503 com a dica `orgs_health_records_retained`,
 * como o PostgREST devolve). O webhook registra `org.delete_blocked_retention` sem dado clínico e
 * responde 200 (`retained`): o Clerk não reenvia sem fim e nada é apagado. Em `8d6d0c42` o erro do
 * banco virava 500 (reenvio) ou, sem a trava, a exclusão passava e levava o prontuário.
 */
import { NextRequest } from "next/server";

jest.mock("@clerk/nextjs/webhooks", () => ({ verifyWebhook: jest.fn() }));
jest.mock("@/shared/db/repositories/users", () => ({
  deleteUser: jest.fn(),
  replaceUser: jest.fn(),
  upsertUser: jest.fn(),
}));
jest.mock("@/shared/db/repositories/orgs", () => ({
  deleteOrg: jest.fn(),
  replaceOrg: jest.fn(),
  upsertOrg: jest.fn(),
}));
jest.mock("@/shared/db/repositories/org-memberships", () => ({
  upsertOrgMembership: jest.fn(),
  deleteOrgMembership: jest.fn(),
}));
jest.mock("@/shared/tenant/provision-personal-tenant", () => ({
  provisionPersonalTenant: jest.fn(),
}));

import { verifyWebhook } from "@clerk/nextjs/webhooks";
import { POST } from "@/app/api/webhooks/clerk/route";
import * as orgsRepo from "@/shared/db/repositories/orgs";

const req = () =>
  new NextRequest("http://localhost/api/webhooks/clerk", { method: "POST", body: "{}" });

/** Erro como o PostgREST devolve a exceção do gatilho (sem o nome da constraint). */
const retainedError = Object.assign(
  new Error(
    "O escritório tem registros de saúde sob guarda (NR-7 7.6.1.1): não é excluído.",
  ),
  {
    code: "23503",
    details: null,
    hint: "orgs_health_records_retained",
  },
);

describe("webhook do Clerk: escritório com prontuário sob guarda", () => {
  let log: jest.SpyInstance;
  let err: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    log = jest.spyOn(console, "log").mockImplementation(() => undefined);
    err = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    log.mockRestore();
    err.mockRestore();
  });

  it("organization.deleted recusado pelo banco → 200 'retained' e log sem dado clínico", async () => {
    (verifyWebhook as jest.Mock).mockResolvedValueOnce({
      type: "organization.deleted",
      data: { id: "org_a", deleted: true },
    });
    (orgsRepo.deleteOrg as jest.Mock).mockRejectedValueOnce(retainedError);

    const res = await POST(req());

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("retained");
    const lines = [...log.mock.calls, ...err.mock.calls].map((c) => String(c[0]));
    const blocked = lines.find((l) => l.includes("org.delete_blocked_retention"));
    expect(blocked).toBeDefined();
    expect(JSON.parse(blocked!)).toEqual({
      level: "error",
      operation: "org.delete_blocked_retention",
      phase: "rejected",
      org_id: "org_a",
      reason: "health_records_retained",
    });
  });

  it("outro erro do banco continua 500 (o Clerk reenvia)", async () => {
    (verifyWebhook as jest.Mock).mockResolvedValueOnce({
      type: "organization.deleted",
      data: { id: "org_a", deleted: true },
    });
    (orgsRepo.deleteOrg as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error("connection reset"), { code: "08006" }),
    );

    const res = await POST(req());

    expect(res.status).toBe(500);
  });

  it("escritório sem registro de saúde: exclusão normal → 200 'ok'", async () => {
    (verifyWebhook as jest.Mock).mockResolvedValueOnce({
      type: "organization.deleted",
      data: { id: "org_b", deleted: true },
    });
    (orgsRepo.deleteOrg as jest.Mock).mockResolvedValueOnce(undefined);

    const res = await POST(req());

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });
});
