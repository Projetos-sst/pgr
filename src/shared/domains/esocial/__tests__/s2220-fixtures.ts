import type { S2220Source } from "../s2220";

/** Dados fictícios (CNPJ e CPF de exemplo, com dígitos verificadores válidos). */
export function s2220Source(overrides: Partial<S2220Source> = {}): S2220Source {
  return {
    environment: "homologation",
    employer: { cnpj: "11.222.333/0001-81" },
    employee: { cpf: "529.982.247-25", registration: "MAT-0001" },
    exam: { examType: "periodic", performedAt: "2026-12-02" },
    signedAso: {
      signedOn: "2026-12-03",
      conclusion: "fit",
      signerName: "Ana Exemplo Examinadora",
      signerRegistration: "123.456",
      signerUf: "SP",
    },
    procedures: [],
    coordinator: { kind: "none" },
    audiometryOrders: [],
    generatedAt: new Date("2026-12-10T13:30:00Z"),
    today: "2026-12-10",
    ...overrides,
  };
}

export const AUDIOMETRY_ID = "11111111-1111-4111-8111-111111111111";
export const OTHER_ID = "22222222-2222-4222-8222-222222222222";
export const GENERIC_ID = "33333333-3333-4333-8333-333333333333";
