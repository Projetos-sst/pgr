/**
 * §16 F7 (Q-07 generalizado): corpo JSON malformado numa rota `restHandler` é erro do cliente
 * (`422 VALIDATION`, "Corpo JSON inválido."), nunca `500`. O Q-07 corrigiu só clínicas, médicos
 * e coordenadores com `readJsonBody`; as demais rotas ainda liam `req.json()` cru e o
 * `SyntaxError` virava "Erro inesperado". O `restHandler` passa a ler o corpo pelo mesmo
 * `readJsonBody`, então a correção vale para todas, sem tocar rota por rota.
 * A amostra cobre domínios diferentes; nenhuma chega ao banco (o corpo falha antes).
 */
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { POST as actionPlansPost } from "@/app/api/v1/action-plans/route";
import { POST as epiDeliveriesPost } from "@/app/api/v1/epi-deliveries/route";
import { POST as formControlsPost } from "@/app/api/v1/form-controls/route";
import { PUT as incidentPut } from "@/app/api/v1/incidents/[id]/route";
import { POST as incidentsPost } from "@/app/api/v1/incidents/route";
import { POST as riskAuditsPost } from "@/app/api/v1/risk-audits/route";
import { POST as workPermitsPost } from "@/app/api/v1/work-permits/route";

const ID = "00000000-0000-4000-8000-000000000001";

function broken(path: string, method = "POST") {
  return new NextRequest(`http://localhost/api/v1/${path}`, {
    method,
    body: "{ isto não é JSON",
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": "org_a",
      "x-dev-user": "malformed-json-owner",
      "x-dev-role": "owner",
    },
  });
}

describe("REST: JSON malformado → 422 em toda rota do restHandler", () => {
  const oldEnv = { ...process.env };
  beforeAll(() => {
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });
  afterAll(() => {
    process.env = oldEnv;
  });

  it.each([
    ["POST /incidents", () => incidentsPost(broken("incidents"))],
    [
      "PUT /incidents/{id}",
      () =>
        incidentPut(broken(`incidents/${ID}`, "PUT"), {
          params: Promise.resolve({ id: ID }),
        }),
    ],
    ["POST /action-plans", () => actionPlansPost(broken("action-plans"))],
    ["POST /risk-audits", () => riskAuditsPost(broken("risk-audits"))],
    ["POST /form-controls", () => formControlsPost(broken("form-controls"))],
    ["POST /epi-deliveries", () => epiDeliveriesPost(broken("epi-deliveries"))],
    ["POST /work-permits", () => workPermitsPost(broken("work-permits"))],
  ])("%s", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: { code: "VALIDATION", message: "Corpo JSON inválido." },
    });
  });

  it("JSON válido continua chegando ao handler (a validação do schema responde)", async () => {
    const res = await incidentsPost(
      new NextRequest("http://localhost/api/v1/incidents", {
        method: "POST",
        body: JSON.stringify({}),
        headers: {
          "content-type": "application/json",
          "x-dev-tenant": "org_a",
          "x-dev-user": "malformed-json-owner",
          "x-dev-role": "owner",
        },
      }),
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION");
    expect(body.error.message).not.toBe("Corpo JSON inválido.");
  });
});
