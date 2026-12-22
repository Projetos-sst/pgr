import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { getPgrDocxExtras } from "@/shared/db/repositories/pgr-docx-extras";
import {
  exposedByGesForPgrTx,
  freezeExposedSnapshotsIfIssuedTx,
  releaseExposedSnapshotsIfNotIssuedTx,
} from "@/shared/db/repositories/pgr-ges-exposed-snapshots";
import { createRequest, signManually } from "@/shared/db/repositories/signature-requests";
import { withOrg } from "@/shared/db/with-org";
import {
  clearGesExposedWorkersAction,
  setGesExposedWorkersAction,
} from "@/shared/server/actions/pgr/ges";
import { publishPgrAction } from "@/shared/server/actions/pgr/pgr";

import { adminClient, appRuntimeClient, applyMigrations, withOrgTx } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = jest.mocked(requireOfficeStaff);
const REASON = "Turnos alternados e terceiros";

(shouldRun ? describe : describe.skip)("Snapshot do número de expostos", () => {
  let admin: ReturnType<typeof postgres>;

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

  const snapshotRows = () =>
    admin<{ computed: number; informed: number | null; effective: number }[]>`
      select computed, informed, effective from public.pgr_ges_exposed_snapshots
       where pgr_id = ${PGR_IDS.pgrA} and ges_id = ${PGR_IDS.gesA}`;

  const liveExposed = () =>
    withOrg("org_a", (tx) => exposedByGesForPgrTx(tx, "org_a", PGR_IDS.pgrA));

  const freeze = () =>
    withOrg("org_a", (tx) =>
      freezeExposedSnapshotsIfIssuedTx(tx, "org_a", PGR_IDS.pgrA),
    );

  const release = () =>
    withOrg("org_a", (tx) =>
      releaseExposedSnapshotsIfNotIssuedTx(tx, "org_a", PGR_IDS.pgrA),
    );

  const changeStaffing = (count: number) =>
    admin`update public.ges_job_roles set worker_count = ${count} where id = ${PGR_IDS.gesJobRoleA}`;

  const markPublished = () =>
    admin`update public.pgr set published_at = now() where id = ${PGR_IDS.pgrA}`;

  const markUnpublished = () =>
    admin`update public.pgr set published_at = null where id = ${PGR_IDS.pgrA}`;

  it("PGR editável não grava snapshot e segue o efetivo ao vivo", async () => {
    await freeze();
    expect(await snapshotRows()).toHaveLength(0);
    expect((await liveExposed()).get(PGR_IDS.gesA)).toBe(3);

    await changeStaffing(8);
    expect((await liveExposed()).get(PGR_IDS.gesA)).toBe(8);

    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 20, reason: REASON });
    expect((await liveExposed()).get(PGR_IDS.gesA)).toBe(20);
  });

  it("publicar grava o snapshot e mudar quadro ou ajuste depois não muda o número", async () => {
    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 12, reason: REASON });

    const published = await publishPgrAction(PGR_IDS.pgrA);
    expect(published.ok).toBe(true);

    expect(await snapshotRows()).toEqual([{ computed: 3, informed: 12, effective: 12 }]);

    await changeStaffing(9);
    await clearGesExposedWorkersAction(PGR_IDS.gesA);
    expect((await liveExposed()).get(PGR_IDS.gesA)).toBe(12);
  });

  it("congelar de novo não reescreve o número (idempotente)", async () => {
    await markPublished();
    await freeze();
    await changeStaffing(9);

    await freeze();

    expect(await snapshotRows()).toEqual([{ computed: 3, informed: null, effective: 3 }]);
  });

  it("PGR emitido antes desta mudança, sem snapshot, usa o calculado ao vivo", async () => {
    await markPublished();

    expect((await liveExposed()).get(PGR_IDS.gesA)).toBe(3);
    expect(await snapshotRows()).toHaveLength(0);
  });

  it("emitir, cancelar, mudar o quadro e reemitir grava o número novo", async () => {
    await markPublished();
    await freeze();
    expect(await snapshotRows()).toEqual([{ computed: 3, informed: null, effective: 3 }]);

    await markUnpublished();
    await release();
    expect(await snapshotRows()).toHaveLength(0);

    await changeStaffing(8);
    await markPublished();
    await freeze();

    expect(await snapshotRows()).toEqual([{ computed: 8, informed: null, effective: 8 }]);
    expect((await liveExposed()).get(PGR_IDS.gesA)).toBe(8);
  });

  it("liberar não apaga o snapshot enquanto o PGR continua emitido", async () => {
    await markPublished();
    await freeze();

    await release();

    expect(await snapshotRows()).toHaveLength(1);
  });

  it("emitir, mudar e reaprovar (novo freeze) não muda o número", async () => {
    await markPublished();
    await freeze();
    await changeStaffing(9);

    await freeze();
    await freeze();

    expect((await liveExposed()).get(PGR_IDS.gesA)).toBe(3);
  });

  it("PGR cancelado volta a ler o ao vivo mesmo com snapshot remanescente", async () => {
    await markPublished();
    await freeze();
    await markUnpublished();
    await changeStaffing(8);

    expect((await liveExposed()).get(PGR_IDS.gesA)).toBe(8);
  });

  it("o DOCX de PGR emitido regenera com o mesmo número depois do ajuste mudar", async () => {
    await markPublished();
    await freeze();
    const first = await getPgrDocxExtras("org_a", PGR_IDS.pgrA);

    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 50, reason: REASON });
    const second = await getPgrDocxExtras("org_a", PGR_IDS.pgrA);

    expect(first?.ges[PGR_IDS.gesA].exposedEffective).toBe(3);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));

    await changeStaffing(9);
    const third = await getPgrDocxExtras("org_a", PGR_IDS.pgrA);
    expect(third?.ges[PGR_IDS.gesA].exposedEffective).toBe(3);
  });

  it("assinar o PGR (captura manual) grava o snapshot", async () => {
    const { id } = await createRequest("org_a", {
      targetType: "pgr",
      targetId: PGR_IDS.pgrA,
      tokenHash: "hash-sintetico-expostos",
      payload: {},
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    expect(await snapshotRows()).toHaveLength(0);

    const signed = await signManually("org_a", { requestId: id, signerName: "Fulano Fictício" });

    expect(signed).toBe(true);
    expect(await snapshotRows()).toEqual([{ computed: 3, informed: null, effective: 3 }]);
  });

  it("DOCX de PGR editável usa o efetivo ao vivo", async () => {
    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 50, reason: REASON });

    const extras = await getPgrDocxExtras("org_a", PGR_IDS.pgrA);

    expect(extras?.ges[PGR_IDS.gesA].exposedEffective).toBe(50);
  });

  describe("isolamento da tabela", () => {
    async function seedSnapshots() {
      await admin`
        insert into public.pgr_ges_exposed_snapshots (org_id, pgr_id, ges_id, computed, effective)
        values ('org_a', ${PGR_IDS.pgrA}, ${PGR_IDS.gesA}, 3, 3),
               ('org_b', ${PGR_IDS.pgrB}, ${PGR_IDS.gesB}, 7, 7)`;
    }

    it("cada escritório lê só os próprios snapshots", async () => {
      await seedSnapshots();
      const runtime = appRuntimeClient();

      const seenByA = await withOrgTx(
        runtime,
        "org_a",
        (tx) => tx<{ org_id: string }[]>`select org_id from public.pgr_ges_exposed_snapshots`,
      );
      const withoutTenant = await runtime<
        { org_id: string }[]
      >`select org_id from public.pgr_ges_exposed_snapshots`;
      await runtime.end({ timeout: 5 });

      expect(seenByA.map((r) => r.org_id)).toEqual(["org_a"]);
      expect(withoutTenant).toHaveLength(0);
    });

    it("não grava nem apaga snapshot de outro escritório", async () => {
      await seedSnapshots();
      const runtime = appRuntimeClient();

      const insertOther = withOrgTx(
        runtime,
        "org_a",
        (tx) => tx`
          insert into public.pgr_ges_exposed_snapshots (org_id, pgr_id, ges_id, computed, effective)
          values ('org_b', ${PGR_IDS.pgrB}, ${PGR_IDS.gesB}, 1, 1)`,
      );
      await expect(insertOther).rejects.toBeDefined();
      await withOrgTx(
        runtime,
        "org_a",
        (tx) => tx`delete from public.pgr_ges_exposed_snapshots where org_id = 'org_b'`,
      );
      await runtime.end({ timeout: 5 });

      const [row] = await admin<{ n: number }[]>`
        select count(*)::int as n from public.pgr_ges_exposed_snapshots where org_id = 'org_b'`;
      expect(row.n).toBe(1);
    });

    it("o banco recusa snapshot duplicado do mesmo GES no mesmo PGR", async () => {
      await seedSnapshots();

      const duplicate = admin`
        insert into public.pgr_ges_exposed_snapshots (org_id, pgr_id, ges_id, computed, effective)
        values ('org_a', ${PGR_IDS.pgrA}, ${PGR_IDS.gesA}, 1, 1)`;

      await expect(duplicate).rejects.toMatchObject({ code: "23505" });
    });

    it("apagar o PGR apaga os snapshots; GES com snapshot não é apagado de fato", async () => {
      await seedSnapshots();

      const hardDeleteGes = admin`delete from public.ges where id = ${PGR_IDS.gesA}`;
      await expect(hardDeleteGes).rejects.toMatchObject({ code: "23503" });

      await admin`delete from public.pgr where id = ${PGR_IDS.pgrA}`;
      const rows = await snapshotRows();
      expect(rows).toHaveLength(0);
    });
  });
});
