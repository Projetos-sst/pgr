import postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { listGes, searchGesOptions } from "@/shared/db/repositories/ges";
import { loadNominalScheduleSources } from "@/shared/db/repositories/nominal-schedule";
import { loadPcmsoStructureSources } from "@/shared/db/repositories/pcmso-structure";
import { buildSuggestedItems } from "@/shared/db/repositories/service-orders";
import { createGesVersionAction, deleteGesAction } from "@/shared/server/actions/pgr/ges";
import { addGesToPgrAction } from "@/shared/server/actions/pgr/pgr-ges";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

type Sql = ReturnType<typeof postgres>;

const mockedGate = jest.mocked(requireOfficeStaff);
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "u",
  role: "owner",
  plan: "free",
};
const NEW_PGR = "11111111-1111-1111-1111-11111111aa01";

(shouldRun ? describe : describe.skip)("Versão de GES substituída", () => {
  let admin: Sql;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
  });
  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await seedPgrBase(admin);
    mockedGate.mockReset();
    mockedGate.mockResolvedValue({
      userId: "u",
      tenantId: "org_a",
      plan: "free",
      role: "owner",
    });
  });

  async function publishOriginalPgr() {
    await admin`update public.pgr set published_at = now() where id = ${PGR_IDS.pgrA}`;
  }

  async function newVersion(): Promise<string> {
    const result = await createGesVersionAction(PGR_IDS.gesA);
    expect(result.ok).toBe(true);
    return result.ok ? result.data.id : "";
  }

  async function issueWithNewVersion(versionId: string) {
    await admin`
      insert into public.pgr (id, org_id, company_id, work_unit_id)
      values (${NEW_PGR}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA})`;
    await admin`
      insert into public.pgr_ges (org_id, pgr_id, ges_id) values ('org_a', ${NEW_PGR}, ${versionId})`;
    await admin`update public.pgr set published_at = now() where id = ${NEW_PGR}`;
  }

  async function optionIds(purpose: "assignment" | "pgr") {
    const page = await searchGesOptions("org_a", {
      q: "",
      companyId: PGR_IDS.companyA,
      purpose,
    });
    return page.items.map((item) => item.value);
  }

  async function exposureSnapshot() {
    const structure = await loadPcmsoStructureSources(owner, PGR_IDS.companyA);
    const schedule = await loadNominalScheduleSources(owner, PGR_IDS.companyA);
    const groupIds = new Set(structure.ges.map((g) => g.id));
    const groupNames = new Set(structure.ges.map((g) => g.name));
    return {
      groups: structure.ges.length,
      workers: (structure.employees ?? []).filter(
        (e) => e.gesName && groupNames.has(e.gesName),
      ).length,
      scheduledWorkers: schedule.employees.filter(
        (e) => e.gesId !== null && groupIds.has(e.gesId),
      ).length,
    };
  }

  it("duplo clique cria uma versão só e o segundo pedido recebe DUPLICATE", async () => {
    const [first, second] = await Promise.all([
      createGesVersionAction(PGR_IDS.gesA),
      createGesVersionAction(PGR_IDS.gesA),
    ]);

    const codes = [first, second].map((r) => (r.ok ? "ok" : r.error.code)).sort();
    expect(codes).toEqual(["DUPLICATE", "ok"]);
    const [row] = await admin<{ n: number }[]>`
      select count(*)::int as n from public.ges where previous_version_id = ${PGR_IDS.gesA}`;
    expect(row.n).toBe(1);
  });

  it("o banco recusa a segunda versão do mesmo GES mesmo em transações simultâneas", async () => {
    const other = adminClient();
    const insertVersion = (client: Sql) =>
      client.begin(async (tx) => {
        await tx`
          insert into public.ges (org_id, company_id, work_unit_id, name, previous_version_id, lineage_id, version_number)
          values ('org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, 'GES A', ${PGR_IDS.gesA}, ${PGR_IDS.gesA}, 2)`;
        await tx`select pg_sleep(0.3)`;
      });

    const results = await Promise.allSettled([
      insertVersion(admin),
      insertVersion(other),
    ]);
    await other.end({ timeout: 5 });

    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" ? rejected.reason : null).toMatchObject({
      code: "23505",
      constraint_name: "uq_ges_previous_version_live",
    });
  });

  it("o GES antigo aparece como versão anterior e sai das opções para vincular a PGR", async () => {
    const before = await listGes("org_a", {});
    const versionId = await newVersion();

    const list = await listGes("org_a", {});
    expect(list.totalWorkers).toBe(before.totalWorkers);
    const old = list.rows.find((row) => row.id === PGR_IDS.gesA);
    const current = list.rows.find((row) => row.id === versionId);
    expect(old?.isPreviousVersion).toBe(true);
    expect(current?.isPreviousVersion).toBe(false);
    expect(await optionIds("pgr")).toEqual([versionId]);

    const linked = await addGesToPgrAction(PGR_IDS.pgrA, { gesId: PGR_IDS.gesA });
    expect(linked.ok ? null : linked.error).toMatchObject({
      code: "VALIDATION",
      message: "Este GES tem uma versão nova. Vincule a versão nova ao PGR.",
    });
  });

  it("lotação oferece o GES vigente: o antigo enquanto a versão nova não é emitida, depois o novo", async () => {
    await publishOriginalPgr();
    const versionId = await newVersion();

    expect(await optionIds("assignment")).toEqual([PGR_IDS.gesA]);

    await issueWithNewVersion(versionId);

    expect(await optionIds("assignment")).toEqual([versionId]);
  });

  it("emitir a versão nova não perde trabalhador do PCMSO nem do cronograma de exames", async () => {
    await publishOriginalPgr();
    const before = await exposureSnapshot();
    const versionId = await newVersion();
    const whileDraft = await exposureSnapshot();
    await issueWithNewVersion(versionId);
    const after = await exposureSnapshot();

    expect(before).toEqual({ groups: 1, workers: 1, scheduledWorkers: 1 });
    expect(whileDraft).toEqual(before);
    expect(after).toEqual(before);
    const [employee] = await admin<{ ges_id: string }[]>`
      select ges_id from public.employees where id = ${PGR_IDS.employeeA}`;
    expect(employee.ges_id).toBe(PGR_IDS.gesA);
  });

  async function employeeGesId() {
    const [employee] = await admin<{ ges_id: string | null }[]>`
      select ges_id from public.employees where id = ${PGR_IDS.employeeA}`;
    return employee.ges_id;
  }

  it("excluir a versão anterior leva quem estava lotado nela para a versão nova", async () => {
    const versionId = await newVersion();

    const deleted = await deleteGesAction(PGR_IDS.gesA);

    expect(deleted.ok).toBe(true);
    expect(await employeeGesId()).toBe(versionId);
  });

  it("excluir a versão nova devolve à anterior quem foi lotado na nova", async () => {
    const versionId = await newVersion();
    await admin`update public.employees set ges_id = ${versionId} where id = ${PGR_IDS.employeeA}`;

    const deleted = await deleteGesAction(versionId);

    expect(deleted.ok).toBe(true);
    expect(await employeeGesId()).toBe(PGR_IDS.gesA);
  });

  it("versão nova emitida com outro nome: o cronograma mostra o nome do GES vigente", async () => {
    await publishOriginalPgr();
    const versionId = await newVersion();
    await admin`update public.ges set name = 'Nome da versão nova' where id = ${versionId}`;
    await issueWithNewVersion(versionId);

    const schedule = await loadNominalScheduleSources(owner, PGR_IDS.companyA);
    const employee = schedule.employees.find((e) => e.id === PGR_IDS.employeeA);

    expect(employee).toMatchObject({ gesId: versionId, gesName: "Nome da versão nova" });
  });

  it("ordem de serviço sugere os riscos do GES vigente para quem ficou na versão anterior", async () => {
    await publishOriginalPgr();
    const versionId = await newVersion();
    await issueWithNewVersion(versionId);
    const current = await admin<{ id: string }[]>`
      select id from public.risks where ges_id = ${versionId} and deleted_at is null`;

    const items = await buildSuggestedItems("org_a", PGR_IDS.employeeA);
    const riskIds = items.filter((i) => i.sourceType === "risk").map((i) => i.sourceId);

    expect(current.length).toBeGreaterThan(0);
    expect(riskIds.sort()).toEqual(current.map((r) => r.id).sort());
  });

  it("excluir a versão nova devolve ao antigo a condição de vigente e permite outra versão", async () => {
    const versionId = await newVersion();
    await admin`update public.ges set deleted_at = now() where id = ${versionId}`;

    const list = await listGes("org_a", {});
    expect(list.rows.find((row) => row.id === PGR_IDS.gesA)?.isPreviousVersion).toBe(
      false,
    );
    expect((await createGesVersionAction(PGR_IDS.gesA)).ok).toBe(true);
  });
});
