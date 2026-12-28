/**
 * F6b (NOB-110, lacuna 3): termo de transferência de prontuários (NR-7 7.6.1.2) contra Postgres
 * efêmero. A troca do coordenador cria o termo na mesma transação; falha do termo desfaz a troca
 * (R9); encerramento sem sucessor; só o sucessor aceita (app e banco); lista nominal só do owner e
 * dos médicos (D3.4); só inclusão; termo manual de designação antiga; guarda da empresa; cliente
 * 403; outro tenant 404; pendência. Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
// Com GOTENBERG_URL (local, via itest-wt.sh) o mock repassa ao Gotenberg real; sem ele (job de
// integração do CI, que não sobe o conversor) devolve um PDF fictício. Nos dois casos o teste lê o
// HTML enviado, então as checagens de conteúdo e de sigilo rodam sempre; o 503 com o conversor
// fora do ar também (a URL inválida é setada no próprio teste e vai ao caminho real).
jest.mock("@/shared/integrations/pdf/gotenberg", () => {
  const actual = jest.requireActual("@/shared/integrations/pdf/gotenberg");
  return {
    ...actual,
    htmlToPdf: jest.fn((...args: unknown[]) =>
      process.env.GOTENBERG_URL
        ? actual.htmlToPdf(...args)
        : Promise.resolve(Buffer.from("%PDF-1.7 fictício (sem conversor no ambiente)")),
    ),
  };
});
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import { deleteCompany } from "@/shared/db/repositories/companies";
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import * as coordinatorsRepo from "@/shared/db/repositories/pcmso-coordinators";
import {
  getPendingItemGroups as getPendingItems,
  readPending,
} from "@/shared/db/repositories/pending-items";
import type { PendingProviderKey } from "@/shared/domains/platform/pending-providers";

/** M4: o provedor da página de Pendências conta o MESMO que o grupo legado (paridade). */
const providerCounts = (key: PendingProviderKey) =>
  readPending("org_a", "", (r) => r.counts(key));
import {
  closeCoordinator,
  designateCoordinator,
} from "@/shared/server/medicine/pcmso-coordinator-core";
import {
  getCustodyTransfer,
  listAssignmentsWithoutTransfer,
  listCompanyCustodyTransfers,
  openManualCustodyTransfer,
  recordCustodyTransferEvent,
} from "@/shared/server/medicine/custody-transfer-core";
import {
  GET as LIST,
  POST as OPEN,
} from "@/app/api/v1/companies/[id]/custody-transfers/route";
import { GET as GET_ONE } from "@/app/api/v1/custody-transfers/[id]/route";
import { POST as EVENT } from "@/app/api/v1/custody-transfers/[id]/events/route";
import { GET as PDF } from "@/app/api/v1/custody-transfers/[id]/pdf/route";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import { renderCustodyTransferPdf } from "@/shared/server/medicine/custody-transfer-core";
import { adminClient, applyMigrations } from "../_helpers/db";
import { MEDICINE_IDS as M, seedMedicine } from "../_helpers/medicine-seed";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";
import { linkByInvitation } from "../_helpers/professional-link";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const staff: TenantContext = { ...owner, userId: "staff", role: "collaborator" };
const previous: TenantContext = { ...owner, userId: "prev-doc", role: "collaborator" };
const successor: TenantContext = { ...owner, userId: "next-doc", role: "collaborator" };
const other: TenantContext = { ...owner, userId: "other-doc", role: "collaborator" };
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const PREVIOUS = "aaaaaaaa-0000-4000-8000-0000000000c1";
const SUCCESSOR = "aaaaaaaa-0000-4000-8000-0000000000c2";
const OTHER = "aaaaaaaa-0000-4000-8000-0000000000c3";
const OLD_FROM = "aaaaaaaa-0000-4000-8000-0000000000d1";
const OLD_TO = "aaaaaaaa-0000-4000-8000-0000000000d2";

const req = (ctx: TenantContext, method = "GET", payload?: unknown) =>
  new NextRequest("http://localhost/api/v1/x", {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

(enabled ? describe : describe.skip)(
  "F6b — transferência de prontuários (NOB-110)",
  () => {
    let admin: ReturnType<typeof postgres>;
    let runtime: ReturnType<typeof postgres>;
    const originalEnv = { ...process.env };
    const today = todayInSaoPaulo();

    beforeAll(async () => {
      admin = adminClient();
      await admin`set client_min_messages = warning`;
      await applyMigrations(admin);
      runtime = (await import("postgres")).default(
        process.env.INTEGRATION_APP_RUNTIME_URL!,
        {
          max: 1,
          prepare: false,
        },
      );
    });
    afterAll(async () => {
      process.env = originalEnv;
      await runtime?.end({ timeout: 5 });
      await admin?.end({ timeout: 5 });
    });
    beforeEach(async () => {
      jest.clearAllMocks();
      await seedPgrBase(admin);
      await seedMedicine(admin);
      await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('prev-doc','p@example.test'),('next-doc','n@example.test'),('other-doc','x@example.test'),('client','cl@example.test'),('owner-b','ob@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','prev-doc','collaborator'),('org_a','next-doc','collaborator'),('org_a','other-doc','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
      (${PREVIOUS}, 'org_a', 'Dra. Anterior Fictícia', '93001', 'physician', 'SP', '931', 'internal', 'active'),
      (${SUCCESSOR}, 'org_a', 'Dr. Sucessor Fictício', '93002', 'physician', 'SP', '932', 'internal', 'active'),
      (${OTHER}, 'org_a', 'Dr. Outro Fictício', '93003', 'physician', 'SP', '933', 'internal', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${PREVIOUS}, '2026-01-01', 'owner')`;
      for (const [medico, user] of [
        [PREVIOUS, "prev-doc"],
        [SUCCESSOR, "next-doc"],
        [OTHER, "other-doc"],
      ])
        await linkByInvitation(owner, medico, {
          userId: user,
          reason: "Vínculo fictício.",
        });
      await createHealthExam("org_a", {
        employeeId: I.employeeA,
        doctorId: PREVIOUS,
        examType: "periodic",
        performedAt: "2026-06-01",
        aptitude: "fit",
        clinicalExamModality: "in_person",
      } as never);
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });

    const asRuntime = <T>(
      actor: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true)`;
        await tx`select set_config('app.current_actor', ${actor}, true)`;
        return fn(tx);
      }) as Promise<T>;

    const switchToSuccessor = (extra: Record<string, unknown> = {}) =>
      designateCoordinator(owner, I.companyA, {
        medicoId: SUCCESSOR,
        startsOn: today,
        physicalArchiveNote: "Fichas em papel no arquivo da clínica, 1 caixa.",
        ...extra,
      });

    it("a troca do coordenador cria o termo na mesma transação; falha do termo desfaz a troca", async () => {
      // R9: o termo inválido no banco (CPF no acervo, fora do zod) faz a troca inteira falhar.
      await expect(
        coordinatorsRepo.designateCoordinator(owner, I.companyA, {
          medicoId: SUCCESSOR,
          startsOn: today,
          physicalArchiveNote: "Fichas de 123.456.789-09",
        } as never),
      ).rejects.toMatchObject({ cause: { code: "23514" } });
      const [{ open }] =
        await admin`select count(*)::int as open from pcmso_coordinator_assignments where company_id = ${I.companyA} and ends_on is null and medico_id = ${PREVIOUS}`;
      expect(open).toBe(1);
      expect(await listCompanyCustodyTransfers(owner, I.companyA)).toEqual([]);

      const created = await switchToSuccessor();
      const [term] = await listCompanyCustodyTransfers(staff, I.companyA);
      expect(term).toMatchObject({
        fromMedicoName: "Dra. Anterior Fictícia",
        toMedicoName: "Dr. Sucessor Fictício",
        transferOn: created.startsOn,
        // O seed já traz 2 exames do trabalhador nesta empresa, mais o deste teste.
        counts: { employees: 1, exams: 3 },
        status: "pending_acceptance",
        physicalArchiveNote: "Fichas em papel no arquivo da clínica, 1 caixa.",
        items: null,
        availableEvents: [],
      });
      expect(term.inventorySha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it("só o sucessor aceita (app e banco); lista nominal só do owner e dos médicos", async () => {
      await switchToSuccessor();
      const [{ id }] = await listCompanyCustodyTransfers(owner, I.companyA);
      // Colaborador: contagens, sem lista; o banco também esconde a lista.
      expect((await getCustodyTransfer(staff, id)).items).toBeNull();
      const [{ n }] = await asRuntime(
        "staff",
        (tx) => tx`select count(*)::int as n from medical_record_custody_transfer_items`,
      );
      expect(n).toBe(0);
      for (const ctx of [owner, previous, successor])
        expect((await getCustodyTransfer(ctx, id)).items).toEqual([
          { employeeId: I.employeeA, employeeName: "Func A", examCount: 3 },
        ]);
      expect((await getCustodyTransfer(successor, id)).availableEvents).toEqual([
        "accepted",
        "accepted_with_reservations",
        "not_received",
      ]);
      expect((await getCustodyTransfer(owner, id)).availableEvents).toEqual([
        "cancelled",
      ]);
      for (const ctx of [other, staff, previous, owner])
        await expect(
          recordCustodyTransferEvent(ctx, id, { kind: "accepted" }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        asRuntime(
          "other-doc",
          (tx) => tx`insert into medical_record_custody_transfer_events
          (org_id, company_id, transfer_id, kind, medico_id, actor_user_id)
          values ('org_a', ${I.companyA}, ${id}, 'accepted', ${SUCCESSOR}, 'other-doc')`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      // Não recebido, depois aceito; aceito é final.
      const notReceived = await recordCustodyTransferEvent(successor, id, {
        kind: "not_received",
        note: "Faltam as fichas em papel de 2025.",
      });
      expect(notReceived.status).toBe("not_received");
      const res = await EVENT(req(successor, "POST", { kind: "accepted" }), params(id));
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ status: "accepted", availableEvents: [] });
      await expect(
        recordCustodyTransferEvent(successor, id, {
          kind: "accepted_with_reservations",
          note: "Segunda tentativa fictícia.",
        }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(
        asRuntime(
          "next-doc",
          (tx) => tx`insert into medical_record_custody_transfer_events
          (org_id, company_id, transfer_id, kind, note, medico_id, actor_user_id)
          values ('org_a', ${I.companyA}, ${id}, 'not_received', 'Depois do aceite, fictício.', ${SUCCESSOR}, 'next-doc')`,
        ),
      ).rejects.toMatchObject({ code: "23514" });
    });

    it("encerramento sem sucessor: termo aguardando a guarda; owner declara", async () => {
      const [open] = await coordinatorsRepo.listCoordinatorAssignments(owner, I.companyA);
      await closeCoordinator(owner, open.id, {
        endsOn: today,
        endReason: "Contrato do médico encerrado.",
      });
      const [term] = await listCompanyCustodyTransfers(owner, I.companyA);
      expect(term).toMatchObject({
        toMedicoName: null,
        transferOn: today,
        status: "pending_custody",
        availableEvents: ["custody_by_organization", "cancelled"],
      });
      await expect(
        recordCustodyTransferEvent(owner, term.id, { kind: "custody_by_organization" }),
      ).rejects.toMatchObject({ issues: expect.any(Array) });
      await expect(
        recordCustodyTransferEvent(staff, term.id, {
          kind: "custody_by_organization",
          note: "Arquivo do RH, sala 2.",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      const done = await recordCustodyTransferEvent(owner, term.id, {
        kind: "custody_by_organization",
        note: "Arquivo do RH, sala 2, sob a gerente fictícia.",
      });
      expect(done.status).toBe("custody_by_organization");
    });

    it("termo manual de designação antiga; um termo por designação", async () => {
      await admin`insert into pcmso_coordinator_assignments (id, org_id, company_id, medico_id, starts_on, ends_on, end_reason, created_by, ended_by) values
      (${OLD_FROM}, 'org_a', ${M.companyA2}, ${PREVIOUS}, '2025-01-01', '2025-06-30', 'Troca antiga fictícia.', 'owner', 'owner'),
      (${OLD_TO}, 'org_a', ${M.companyA2}, ${SUCCESSOR}, '2025-07-01', null, null, 'owner', null)`;
      expect(await listAssignmentsWithoutTransfer(owner, M.companyA2)).toEqual([
        expect.objectContaining({ id: OLD_FROM, endsOn: "2025-06-30" }),
      ]);
      await expect(
        openManualCustodyTransfer(staff, M.companyA2, { fromAssignmentId: OLD_FROM }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        openManualCustodyTransfer(owner, M.companyA2, { fromAssignmentId: OLD_TO }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      const res = await OPEN(
        req(owner, "POST", { fromAssignmentId: OLD_FROM }),
        params(M.companyA2),
      );
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        toMedicoName: "Dr. Sucessor Fictício",
        transferOn: "2025-07-01",
        status: "pending_acceptance",
      });
      const again = await OPEN(
        req(owner, "POST", { fromAssignmentId: OLD_FROM }),
        params(M.companyA2),
      );
      expect(again.status).toBe(409);
      expect(await listAssignmentsWithoutTransfer(owner, M.companyA2)).toEqual([]);
    });

    it("só inclusão; guarda da empresa; cliente 403; outro tenant 404; pendência", async () => {
      await switchToSuccessor();
      const [{ id }] = await listCompanyCustodyTransfers(owner, I.companyA);
      for (const stmt of [
        (tx: postgres.TransactionSql) =>
          tx`update medical_record_custody_transfers set custodian_note = 'x' where id = ${id}`,
        (tx: postgres.TransactionSql) =>
          tx`delete from medical_record_custody_transfers where id = ${id}`,
        (tx: postgres.TransactionSql) =>
          tx`delete from medical_record_custody_transfer_items where transfer_id = ${id}`,
      ])
        await expect(asRuntime("owner", stmt)).rejects.toMatchObject({ code: "42501" });
      await expect(deleteCompany("org_a", I.companyA)).rejects.toMatchObject({
        code: "IN_USE",
      });
      expect((await LIST(req(client), params(I.companyA))).status).toBe(403);
      expect((await GET_ONE(req(ownerB), params(id))).status).toBe(404);
      const pending = await getPendingItems("org_a");
      expect(pending.custodyTransfersPendingTotal).toBe(1);
      expect(await providerCounts("custody_transfers_pending")).toMatchObject({
        ok: true,
        value: { count: 1, overdue: 0, focus: I.companyA },
      });
      expect(pending.custodyTransfersPending[0]).toMatchObject({
        href: `/custody-transfers/${id}`,
      });
      // Sem Medicina na empresa: o termo some da leitura e a lista é recusada.
      await admin`update company_modules set enabled = false where company_id = ${I.companyA} and module = 'medicine'`;
      await expect(listCompanyCustodyTransfers(owner, I.companyA)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect((await getPendingItems("org_a")).custodyTransfersPendingTotal).toBe(0);
      expect(await providerCounts("custody_transfers_pending")).toEqual({
        ok: true,
        value: { count: 0, overdue: 0 },
      });
    });

    // Revisão independente (P1): encerramento antes da nova designação liga o sucessor ao termo.
    const addDays = (iso: string, n: number) => {
      const d = new Date(`${iso}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    const closeOpen = async (endsOn: string) => {
      const [open] = await coordinatorsRepo.listCoordinatorAssignments(owner, I.companyA);
      await closeCoordinator(owner, open.id, {
        endsOn,
        endReason: "Contrato do médico encerrado.",
      });
    };
    const expectLinkedAndAccepted = async () => {
      const terms = await listCompanyCustodyTransfers(owner, I.companyA);
      expect(terms).toHaveLength(1);
      expect(terms[0]).toMatchObject({
        toMedicoName: "Dr. Sucessor Fictício",
        status: "pending_acceptance",
      });
      expect(
        (await getCustodyTransfer(successor, terms[0].id)).availableEvents,
      ).toContain("accepted");
      // O sucessor ligado depois também vê a lista nominal (RLS).
      expect((await getCustodyTransfer(successor, terms[0].id)).items).not.toBeNull();
      const [{ n }] = await asRuntime(
        "next-doc",
        (tx) => tx`select count(*)::int as n from medical_record_custody_transfer_items`,
      );
      expect(n).toBe(1);
      expect(
        (await recordCustodyTransferEvent(successor, terms[0].id, { kind: "accepted" }))
          .status,
      ).toBe("accepted");
    };

    it("encerrar hoje e designar no dia seguinte liga o sucessor", async () => {
      await closeOpen(today);
      await designateCoordinator(owner, I.companyA, {
        medicoId: SUCCESSOR,
        startsOn: addDays(today, 1),
      });
      await expectLinkedAndAccepted();
    });

    it("encerramento com data futura e depois a designação liga o sucessor", async () => {
      await closeOpen(addDays(today, 10));
      await designateCoordinator(owner, I.companyA, {
        medicoId: SUCCESSOR,
        startsOn: addDays(today, 11),
      });
      await expectLinkedAndAccepted();
    });

    it("encerrar e designar no mesmo dia liga o sucessor; outro médico não aceita", async () => {
      await closeOpen(addDays(today, -1));
      await designateCoordinator(owner, I.companyA, {
        medicoId: SUCCESSOR,
        startsOn: today,
      });
      const [term] = await listCompanyCustodyTransfers(owner, I.companyA);
      await expect(
        asRuntime(
          "other-doc",
          (tx) => tx`insert into medical_record_custody_transfer_events
          (org_id, company_id, transfer_id, kind, medico_id, actor_user_id)
          values ('org_a', ${I.companyA}, ${term.id}, 'accepted', ${OTHER}, 'other-doc')`,
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await expectLinkedAndAccepted();
    });

    it("guarda pela organização já registrada: a designação não mexe; o termo manual liga o sucessor", async () => {
      await closeOpen(today);
      const [term] = await listCompanyCustodyTransfers(owner, I.companyA);
      await recordCustodyTransferEvent(owner, term.id, {
        kind: "custody_by_organization",
        note: "Arquivo do RH, sala 2, sob a gerente fictícia.",
      });
      const next = await designateCoordinator(owner, I.companyA, {
        medicoId: SUCCESSOR,
        startsOn: addDays(today, 1),
      });
      expect((await getCustodyTransfer(owner, term.id)).status).toBe(
        "custody_by_organization",
      );
      const [closed] = (
        await coordinatorsRepo.listCoordinatorAssignments(owner, I.companyA)
      ).filter((a) => a.id !== next.id);
      const linked = await openManualCustodyTransfer(owner, I.companyA, {
        fromAssignmentId: closed.id,
      });
      expect(linked).toMatchObject({
        id: term.id,
        toMedicoName: "Dr. Sucessor Fictício",
        status: "pending_acceptance",
      });
    });

    // Revisão independente (P2): o inventário conta pela empresa do exame, não pela atual.
    it("trabalhador transferido para empresa só PGR continua no inventário", async () => {
      await admin`update employees set company_id = ${M.companyA3} where id = ${I.employeeA}`;
      await switchToSuccessor();
      const [term] = await listCompanyCustodyTransfers(owner, I.companyA);
      expect(term.counts).toEqual({ employees: 1, exams: 3 });
      // A função de inventário só responde ao owner, no tenant da sessão.
      await expect(
        asRuntime(
          "staff",
          (tx) => tx`select * from custody_transfer_inventory('org_a', ${I.companyA})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        asRuntime(
          "owner",
          (tx) => tx`select * from custody_transfer_inventory('org_b', ${I.companyA})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("PDF do termo (§13, resíduo 8): partes, data, contagens e situação; sem lista nominal, nota ou dado clínico", async () => {
      const originalGotenberg = process.env.GOTENBERG_URL;
      await switchToSuccessor();
      const [{ id }] = await listCompanyCustodyTransfers(owner, I.companyA);
      await recordCustodyTransferEvent(successor, id, {
        kind: "accepted_with_reservations",
        note: "Faltou a ficha em papel de Func A (fictício).",
      });
      const spy = jest.mocked(htmlToPdf);
      spy.mockClear();
      try {
        // Mesmo acesso da tela: colaborador com Medicina (sem a lista nominal) gera o PDF.
        const { fileName, pdf } = await renderCustodyTransferPdf(staff, id);
        expect(fileName).toBe(
          `termo-transferencia-prontuarios-${today}-${id.slice(0, 8)}.pdf`,
        );
        expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
        const html = String(spy.mock.calls[0][0]);
        for (const shown of [
          "Termo de transferência de prontuários",
          "Dra. Anterior Fictícia",
          "Dr. Sucessor Fictício",
          "Fichas em papel no arquivo da clínica, 1 caixa.",
          "1 trabalhador(es) · 3 exame(s)",
          "Aceito com ressalvas",
        ])
          expect(html).toContain(shown);
        // Nem para o owner (que vê a lista na tela): sem nome de trabalhador, sem a nota do evento.
        spy.mockClear();
        await renderCustodyTransferPdf(owner, id);
        const ownerHtml = String(spy.mock.calls[0][0]);
        for (const hidden of ["Func A", I.employeeA, "Faltou a ficha"])
          expect(ownerHtml).not.toContain(hidden);

        const ok = await PDF(req(staff), params(id));
        expect(ok.status).toBe(200);
        expect(ok.headers.get("content-type")).toBe("application/pdf");
        expect(ok.headers.get("content-disposition")).toContain(
          "termo-transferencia-prontuarios-",
        );
        expect(ok.headers.get("cache-control")).toBe("no-store");
        expect(
          Buffer.from(await ok.arrayBuffer())
            .subarray(0, 4)
            .toString(),
        ).toBe("%PDF");
        expect((await PDF(req(client), params(id))).status).toBe(403);
        expect((await PDF(req(ownerB), params(id))).status).toBe(404);
        expect((await PDF(req(staff), params("nao-e-uuid"))).status).toBe(422);
        process.env.GOTENBERG_URL = "http://127.0.0.1:9";
        expect((await PDF(req(staff), params(id))).status).toBe(503);
      } finally {
        process.env.GOTENBERG_URL = originalGotenberg;
      }
    });

    it("PDF do termo (revisão F6, P3): Medicina desligada e colaborador sem acesso à empresa → 404", async () => {
      await switchToSuccessor();
      const [{ id }] = await listCompanyCustodyTransfers(owner, I.companyA);
      // Colaborador com escopo de saúde só em outra empresa do escritório.
      const OTHER_COMPANY = "33333333-3333-4333-8333-3333333333f1";
      await admin`insert into companies (id, org_id, cnpj, razao_social) values (${OTHER_COMPANY}, 'org_a', '33444555000181', 'Outra Fictícia Ltda')`;
      await admin`insert into company_modules (org_id, company_id, module, enabled) values ('org_a', ${OTHER_COMPANY}, 'medicine', true)`;
      await admin`insert into users (id, email) values ('scoped', 'sc@example.test')`;
      await admin`insert into org_memberships (org_id, user_id, role) values ('org_a', 'scoped', 'collaborator')`;
      await admin`insert into member_access_scopes (org_id, user_id, company_id, area, granted_by)
        values ('org_a', 'scoped', ${OTHER_COMPANY}, 'health', 'owner')`;
      const scoped: TenantContext = { ...owner, userId: "scoped", role: "collaborator" };
      expect((await PDF(req(scoped), params(id))).status).toBe(404);
      expect(jest.mocked(htmlToPdf)).not.toHaveBeenCalled();
      // Sem Medicina na empresa: nem o owner gera o PDF.
      await admin`update company_modules set enabled = false where company_id = ${I.companyA} and module = 'medicine'`;
      expect((await PDF(req(owner), params(id))).status).toBe(404);
      expect((await PDF(req(staff), params(id))).status).toBe(404);
      expect(jest.mocked(htmlToPdf)).not.toHaveBeenCalled();
    });
  },
);
