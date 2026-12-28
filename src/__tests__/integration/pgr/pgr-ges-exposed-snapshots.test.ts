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
import { getPgrGenerationSnapshot } from "@/shared/db/repositories/pgr-generation-snapshot";
import { exposedByGesForPgrTx } from "@/shared/db/repositories/pgr-ges-exposed-snapshots";
import { pgrSnapshotHash } from "@/shared/server/pgr/pgr-readiness-core";
import { createRequest, signManually } from "@/shared/db/repositories/signature-requests";
import { withOrg } from "@/shared/db/with-org";
import {
  clearGesExposedWorkersAction,
  setGesExposedWorkersAction,
} from "@/shared/server/actions/pgr/ges";
import { publishPgrAction } from "@/shared/server/actions/pgr/pgr";

import {
  adminClient,
  appRuntimeClient,
  applyMigrations,
  withOrgTx,
} from "../_helpers/db";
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

  const liveExposed = async () =>
    (await withOrg("org_a", (tx) => exposedByGesForPgrTx(tx, "org_a", PGR_IDS.pgrA))).get(
      PGR_IDS.gesA,
    )?.effective;

  const changeStaffing = (count: number) =>
    admin`update public.ges_job_roles set worker_count = ${count} where id = ${PGR_IDS.gesJobRoleA}`;

  let requestSeq = 0;
  const requestSignature = async () => {
    requestSeq += 1;
    const { id } = await createRequest("org_a", {
      targetType: "pgr",
      targetId: PGR_IDS.pgrA,
      tokenHash: `hash-sintetico-expostos-${requestSeq}`,
      payload: {},
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return id;
  };
  const sign = async () => {
    const signed = await signManually("org_a", {
      requestId: await requestSignature(),
      signerName: "Assinante Fictício",
    });
    expect(signed).toBe(true);
  };

  const sourceHash = async () => {
    const snapshot = await getPgrGenerationSnapshot("org_a", PGR_IDS.pgrA);
    expect(snapshot).not.toBeNull();
    return snapshot ? pgrSnapshotHash(snapshot) : "";
  };

  it("PGR editável não grava snapshot e segue o efetivo ao vivo", async () => {
    await requestSignature();
    expect(await snapshotRows()).toHaveLength(0);
    expect(await liveExposed()).toBe(3);

    await changeStaffing(8);
    expect(await liveExposed()).toBe(8);

    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 20, reason: REASON });
    expect(await liveExposed()).toBe(20);
  });

  it("assinar grava o número e mudar quadro ou ajuste depois não muda", async () => {
    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 12, reason: REASON });

    await sign();

    expect(await snapshotRows()).toEqual([{ computed: 3, informed: 12, effective: 12 }]);
    await changeStaffing(9);
    await clearGesExposedWorkersAction(PGR_IDS.gesA);
    expect(await liveExposed()).toBe(12);
  });

  it("publicar depois de assinar mantém o número gravado na assinatura", async () => {
    await sign();
    await changeStaffing(9);

    const published = await publishPgrAction(PGR_IDS.pgrA);

    expect(published.ok).toBe(true);
    expect(await snapshotRows()).toEqual([{ computed: 3, informed: null, effective: 3 }]);
    expect(await liveExposed()).toBe(3);
  });

  it("nova solicitação de assinatura libera o número e a nova assinatura grava o quadro novo", async () => {
    await sign();
    await requestSignature();
    expect(await snapshotRows()).toHaveLength(0);

    await changeStaffing(8);
    expect(await liveExposed()).toBe(8);
    await sign();

    expect(await snapshotRows()).toEqual([{ computed: 8, informed: null, effective: 8 }]);
  });

  it("PGR emitido antes desta mudança, sem snapshot, usa o calculado ao vivo", async () => {
    await admin`update public.pgr set published_at = now() where id = ${PGR_IDS.pgrA}`;
    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 40, reason: REASON });

    expect(await liveExposed()).toBe(3);
    expect(await snapshotRows()).toHaveLength(0);
  });

  it("sem ajuste o DOCX e o hash de aprovação ficam como antes, inclusive depois de assinar", async () => {
    const before = await sourceHash();
    const extras = await getPgrDocxExtras("org_a", PGR_IDS.pgrA);
    expect(
      Object.keys(extras?.ges[PGR_IDS.gesA] ?? {}).filter((key) =>
        key.startsWith("exposed"),
      ),
    ).toEqual([]);

    await sign();

    expect(await sourceHash()).toBe(before);
  });

  it("com ajuste, assinar não muda o hash de aprovação que o revisor viu", async () => {
    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 12, reason: REASON });
    const before = await sourceHash();

    await sign();

    expect(await sourceHash()).toBe(before);
  });

  it("o DOCX de PGR emitido mantém o número gravado depois do ajuste e do quadro mudarem", async () => {
    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 12, reason: REASON });
    await sign();
    const first = await getPgrDocxExtras("org_a", PGR_IDS.pgrA);

    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 50, reason: REASON });
    await changeStaffing(9);
    const second = await getPgrDocxExtras("org_a", PGR_IDS.pgrA);

    expect(first?.ges[PGR_IDS.gesA].exposed).toEqual({ computed: 3, effective: 12 });
    expect(second?.ges[PGR_IDS.gesA].exposed).toEqual({ computed: 3, effective: 12 });
  });

  it("DOCX de PGR editável usa o efetivo ao vivo", async () => {
    await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 50, reason: REASON });

    const extras = await getPgrDocxExtras("org_a", PGR_IDS.pgrA);

    expect(extras?.ges[PGR_IDS.gesA].exposed).toEqual({ computed: 3, effective: 50 });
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
        (tx) =>
          tx<{ org_id: string }[]>`select org_id from public.pgr_ges_exposed_snapshots`,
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
