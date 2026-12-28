/**
 * Integração do módulo eSocial SST (Fase 10) contra Postgres efêmero. Cobre
 * geração/persistência de eventos, fontes (funcionário/risco) escopadas ao
 * tenant, envio em lote (só pending), consulta de retorno e isolamento.
 *
 * Revisão F9 (P0): não há transmissão real. O lote e o retorno só funcionam com a simulação
 * local ligada EXPLICITAMENTE (`ESOCIAL_TRANSMISSION=simulation`, `APP_ENV=test`) e saem
 * rotulados; sem ela, recusa `ESOCIAL_NOT_CONTRACTED` (REST 409) sem mudar o banco.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

import { NextRequest } from "next/server";

import { POST as BATCH_POST } from "@/app/api/v1/esocial-batches/route";
import { POST as RETURN_POST } from "@/app/api/v1/esocial-batches/[id]/return/route";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/esocial-events";
import { generateEsocialXmlReport } from "@/shared/server/esocial/esocial-events-core";
import { buildEsocialXml } from "@/shared/domains/esocial/builders";
import {
  ESOCIAL_NOT_CONTRACTED_MESSAGE,
  ESOCIAL_SIMULATION_RESPONSE,
} from "@/shared/domains/esocial/transmission";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const EMPLOYEE_A = "11111111-1111-1111-1111-1111111111a4";
const EMPLOYEE_B = "22222222-2222-2222-2222-2222222222b4";
const RISK_A = "11111111-1111-1111-1111-1111111111d1";
/** O lote recebe o contexto da sessão (NOB-110, C-08: a regra do S-2220 usa ator e tenant). */
const ctxA: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};

async function seedEvent(status: "pending" | "draft" = "pending"): Promise<string> {
  const payload = buildEsocialXml("S-2210", {
    cpf: "12345678901",
    dataAcidente: "2026-02-01",
    descricao: "Teste",
  });
  const { id } = await repo.createEvent("org_a", { eventType: "S-2210", payload });
  if (status === "draft") {
    // createEvent nasce pending; nada a fazer para pending
  }
  return id;
}

const simulationOn = () => {
  process.env.ESOCIAL_TRANSMISSION = "simulation";
  process.env.APP_ENV = "test";
};
const simulationOff = () => {
  delete process.env.ESOCIAL_TRANSMISSION;
};
const restReq = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/api/v1/esocial-batches", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": "org_a",
      "x-dev-user": "owner",
      "x-dev-role": "owner",
    },
  });

(shouldRun ? describe : describe.skip)("eSocial — eventos e lote", () => {
  let admin: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.DEV_API_AUTH_BYPASS = "true";
    simulationOn();
  });

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    // dá código eSocial ao risco A (o seed não preenche)
    await admin.unsafe(
      `update public.risks set noxious_agent_code = '01.01.001', measurement_unit = 'db_a' where id = '${RISK_A}'`,
    );
  });

  afterAll(async () => {
    process.env = originalEnv;
    await admin.end();
  });

  it("cria evento (pending), lê e isola cross-tenant", async () => {
    const id = await seedEvent();
    const ev = await repo.getEvent("org_a", id);
    expect(ev!.status).toBe("pending");
    expect(ev!.payload).toContain("ambientePadrao");
    expect(await repo.getEvent("org_b", id)).toBeNull();
  });

  it("fontes funcionário/risco escopadas ao tenant (cross-tenant → null)", async () => {
    expect(await repo.getEmployeeSource("org_a", EMPLOYEE_A)).not.toBeNull();
    expect(await repo.getEmployeeSource("org_a", EMPLOYEE_B)).toBeNull();

    const risk = await repo.getRiskSource("org_a", RISK_A);
    expect(risk!.noxiousAgentCode).toBe("01.01.001");
    expect(await repo.getRiskSource("org_b", RISK_A)).toBeNull();

    // gera S-2240 a partir do risco + funcionário (como a Server Action faz)
    const xml = buildEsocialXml("S-2240", {
      cpf: (await repo.getEmployeeSource("org_a", EMPLOYEE_A))!.cpf,
      dataInicio: "2026-01-10",
      codigoAgenteNocivo: risk!.noxiousAgentCode!,
      unidadeMedida: risk!.measurementUnit ?? undefined,
    });
    expect(xml).toContain("<codAgNoc>01.01.001</codAgNoc>");
  });

  it("envia lote (só pending) e consulta retorno", async () => {
    const a = await seedEvent();
    const b = await seedEvent();

    const result = await repo.sendBatch(ctxA, [a, b]);
    expect(result!.count).toBe(2);
    // Simulação local, ligada explicitamente: protocolo rotulado.
    expect(result!.protocolNumber).toMatch(/^SIMULADO-/);
    const evA = await repo.getEvent("org_a", a);
    expect(evA!.status).toBe("sent");
    expect(evA!.batchId).toBe(result!.batchId);

    // reenviar os mesmos (agora sent) → nenhum elegível
    expect(await repo.sendBatch(ctxA, [a, b])).toBeNull();

    // consulta retorno → aceitos
    const ret = await repo.queryBatchReturn("org_a", result!.batchId);
    expect(ret!.updated).toBe(2);
    const accepted = await repo.getEvent("org_a", a);
    expect(accepted!.status).toBe("accepted");
    // Rotulado: nada foi transmitido nem aceito pelo governo.
    expect(accepted!.governmentResponse).toBe(ESOCIAL_SIMULATION_RESPONSE);
    const [batch] =
      await admin`select raw_response from esocial_batches where id = ${result!.batchId}`;
    expect(batch.raw_response).toContain(ESOCIAL_SIMULATION_RESPONSE);
  });

  it("revisão F12R: lista, relatório PDF e XML rotulam o status pelo protocolo (sem migration)", async () => {
    // Simulação: lote SIMULADO- aceito.
    const sim = await seedEvent();
    const sent = await repo.sendBatch(ctxA, [sim]);
    await repo.queryBatchReturn("org_a", sent!.batchId);
    // Fluxo falso antigo: lote PROT- com evento "accepted" já gravado no banco.
    const legacy = await seedEvent();
    const [oldBatch] = await admin`
      insert into esocial_batches (org_id, protocol_number, status, sent_at)
      values ('org_a', 'PROT-0123456789abcdef', 'processed', now()) returning id`;
    await admin`
      update esocial_events set status = 'accepted', batch_id = ${oldBatch.id},
        government_response = 'Evento aceito pelo eSocial.'
      where id = ${legacy}`;

    const list = await repo.listEvents("org_a", {});
    const label = (id: string) => list.rows.find((r) => r.id === id)!.statusLabel;
    expect(label(sim)).toBe("Simulação");
    expect(label(legacy)).toBe("Registro anterior: não houve transmissão");

    const forPdf = (await repo.listEsocialEventsForReport("org_a")).filter((e) =>
      [sim, legacy].includes(e.id),
    );
    expect(forPdf.map((e) => e.statusLabel).sort()).toEqual([
      "Registro anterior: não houve transmissão",
      "Simulação",
    ]);

    const detail = await repo.getEvent("org_a", legacy);
    expect(detail!.protocolNumber).toBe("PROT-0123456789abcdef");

    const dashboard = await repo.getEsocialDashboard("org_a");
    expect(dashboard.conformityPercent).toBeNull();
    expect(dashboard.recent.map((e) => e.statusTone)).not.toContain("green");

    const xml = await generateEsocialXmlReport(ctxA);
    expect(xml).toContain("<!-- S-2210 · Simulação -->");
    expect(xml).toContain("<!-- S-2210 · Registro anterior: não houve transmissão -->");
    expect(xml).not.toMatch(/· (accepted|sent)\b/);
  });

  it("sem configuração: envio e retorno recusados (app e REST 409) e o banco não muda", async () => {
    const queued = await seedEvent();
    const sentEarlier = await seedEvent();
    const earlier = await repo.sendBatch(ctxA, [sentEarlier]);
    simulationOff();
    const snapshot = async () => ({
      events:
        await admin`select id, status, batch_id, government_response from esocial_events where org_id = 'org_a' order by id`,
      batches:
        await admin`select id, status, protocol_number, raw_response from esocial_batches where org_id = 'org_a' order by id`,
    });
    const before = await snapshot();
    await expect(repo.sendBatch(ctxA, [queued])).rejects.toMatchObject({
      code: "ESOCIAL_NOT_CONTRACTED",
      message: ESOCIAL_NOT_CONTRACTED_MESSAGE,
    });
    await expect(repo.queryBatchReturn("org_a", earlier!.batchId)).rejects.toMatchObject({
      code: "ESOCIAL_NOT_CONTRACTED",
    });
    const send = await BATCH_POST(restReq("POST", { eventIds: [queued] }));
    expect(send.status).toBe(409);
    expect(await send.json()).toMatchObject({
      error: { code: "ESOCIAL_NOT_CONTRACTED", message: ESOCIAL_NOT_CONTRACTED_MESSAGE },
    });
    const ret = await RETURN_POST(restReq("POST"), {
      params: Promise.resolve({ id: earlier!.batchId }),
    });
    expect(ret.status).toBe(409);
    expect(await snapshot()).toEqual(before);
    expect((await repo.getEvent("org_a", queued))!.status).toBe("pending");
    expect((await repo.getEvent("org_a", sentEarlier))!.status).toBe("sent");
  });

  it("simulação só em ambiente local ou de teste: em produção, recusa e nada muda", async () => {
    const queued = await seedEvent();
    for (const appEnv of ["production", "homolog", ""]) {
      process.env.APP_ENV = appEnv;
      await expect(repo.sendBatch(ctxA, [queued])).rejects.toMatchObject({
        code: "ESOCIAL_NOT_CONTRACTED",
      });
    }
    process.env.APP_ENV = "test";
    process.env.VERCEL = "1";
    try {
      await expect(repo.sendBatch(ctxA, [queued])).rejects.toMatchObject({
        code: "ESOCIAL_NOT_CONTRACTED",
      });
    } finally {
      delete process.env.VERCEL;
    }
    expect((await repo.getEvent("org_a", queued))!.status).toBe("pending");
  });

  it("sendBatch ignora ids de outro tenant", async () => {
    const mine = await seedEvent();
    const otherPayload = buildEsocialXml("S-2210", {
      cpf: "99999999999",
      dataAcidente: "2026-02-01",
      descricao: "B",
    });
    const other = await repo.createEvent("org_b", {
      eventType: "S-2210",
      payload: otherPayload,
    });
    // org_a tenta enviar incluindo o evento de org_b → só o próprio entra
    const result = await repo.sendBatch(ctxA, [mine, other.id]);
    expect(result!.count).toBe(1);
    // o evento de org_b permanece pending
    expect((await repo.getEvent("org_b", other.id))!.status).toBe("pending");
  });

  it("lista filtra por status", async () => {
    const accepted = await repo.listEvents("org_a", { status: "accepted" });
    expect(accepted.rows.every((r) => r.status === "accepted")).toBe(true);
    const pending = await repo.listEvents("org_a", { status: "pending" });
    expect(pending.rows.every((r) => r.status === "pending")).toBe(true);
  });
});
