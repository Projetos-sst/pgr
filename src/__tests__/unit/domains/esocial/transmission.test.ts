/**
 * NOB-110 (revisão F9, P0): o eSocial não tem transmissão real (sem certificado nem webservice).
 * Sem configuração, envio e retorno ficam fechados; a simulação só liga com
 * `ESOCIAL_TRANSMISSION=simulation` em ambiente local ou de teste, pela mesma regra de
 * "impossível em produção" do bypass dev (NOB-162).
 */
import {
  ESOCIAL_NOT_CONTRACTED_MESSAGE,
  ESOCIAL_SIMULATION_PROTOCOL_PREFIX,
  ESOCIAL_SIMULATION_RESPONSE,
  esocialTransmissionStatusFor,
} from "@/shared/domains/esocial/transmission";

const local = { APP_ENV: "local", NODE_ENV: "development" };

describe("esocialTransmissionStatusFor", () => {
  it("sem configuração: não contratada", () => {
    expect(esocialTransmissionStatusFor({})).toBe("not_contracted");
    expect(esocialTransmissionStatusFor(local)).toBe("not_contracted");
    expect(
      esocialTransmissionStatusFor({ ...local, ESOCIAL_TRANSMISSION: "production" }),
    ).toBe("not_contracted");
    expect(
      esocialTransmissionStatusFor({ ...local, ESOCIAL_TRANSMISSION: "Simulation " }),
    ).toBe("not_contracted");
  });

  it("simulação só em ambiente local ou de teste", () => {
    for (const APP_ENV of ["local", "development", "test", "TEST"])
      expect(
        esocialTransmissionStatusFor({
          APP_ENV,
          NODE_ENV: "test",
          ESOCIAL_TRANSMISSION: "simulation",
        }),
      ).toBe("simulation");
  });

  it("impossível em produção, homologação ou plataforma hospedada", () => {
    const on = { ESOCIAL_TRANSMISSION: "simulation" };
    for (const env of [
      { ...on, APP_ENV: "production", NODE_ENV: "development" },
      { ...on, APP_ENV: "homolog", NODE_ENV: "development" },
      { ...on, APP_ENV: "sandbox", NODE_ENV: "development" },
      { ...on, NODE_ENV: "development" },
      { ...on, APP_ENV: "local", NODE_ENV: "production" },
      { ...on, APP_ENV: "local", NODE_ENV: "development", VERCEL: "1" },
      { ...on, APP_ENV: "test", NODE_ENV: "test", K_SERVICE: "api" },
    ])
      expect([env, esocialTransmissionStatusFor(env)]).toEqual([env, "not_contracted"]);
  });

  it("textos fixos: recusa honesta e simulação rotulada", () => {
    expect(ESOCIAL_NOT_CONTRACTED_MESSAGE).toBe(
      "A transmissão ao eSocial não está contratada; nada foi enviado.",
    );
    expect(ESOCIAL_SIMULATION_PROTOCOL_PREFIX).toBe("SIMULADO-");
    expect(ESOCIAL_SIMULATION_RESPONSE).toBe(
      "Simulação local: nenhum evento foi transmitido ao eSocial.",
    );
  });
});
