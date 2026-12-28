/**
 * Cadastro de clínicas (questionário do médico, P2): validação do formulário (nome obrigatório,
 * CNPJ opcional e válido, e-mail, UF) e rótulos. Dados fictícios.
 */
import {
  CLINIC_STATUS_LABELS,
  clinicInputSchema,
  clinicLocation,
} from "@/shared/domains/medicine/clinics";

describe("clinicInputSchema", () => {
  it("só o nome é obrigatório; vazios viram ausentes e o status padrão é ativa", () => {
    expect(
      clinicInputSchema.parse({
        name: " Clínica Fictícia ",
        cnpj: "",
        email: "",
        state: "",
      }),
    ).toEqual({ name: "Clínica Fictícia", status: "active" });
    expect(clinicInputSchema.safeParse({ name: "  " }).success).toBe(false);
  });

  it("CNPJ é normalizado e conferido pelo dígito verificador", () => {
    expect(
      clinicInputSchema.parse({ name: "Clínica", cnpj: "11.222.333/0001-81" }).cnpj,
    ).toBe("11222333000181");
    const bad = clinicInputSchema.safeParse({
      name: "Clínica",
      cnpj: "11.222.333/0001-82",
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].path).toEqual(["cnpj"]);
  });

  it("e-mail e UF validados; UF em maiúsculas", () => {
    expect(clinicInputSchema.safeParse({ name: "C", email: "x@" }).success).toBe(false);
    expect(clinicInputSchema.parse({ name: "C", state: "ma" }).state).toBe("MA");
    expect(clinicInputSchema.safeParse({ name: "C", state: "Maranhão" }).success).toBe(
      false,
    );
    expect(clinicInputSchema.safeParse({ name: "C", status: "closed" }).success).toBe(
      false,
    );
  });

  it("rótulos e local", () => {
    expect(CLINIC_STATUS_LABELS.inactive).toBe("Inativa");
    expect(clinicLocation({ city: "São Luís", state: "MA" })).toBe("São Luís/MA");
    expect(clinicLocation({ city: null, state: null })).toBe("—");
  });
});
