import {
  assessmentAfterSave,
  companyAfterSave,
  controlMeasureAfterSave,
  employeeAfterSave,
  gesAfterSave,
  gesCreatedForPgrDestination,
  jobRoleAfterSave,
  riskAfterSave,
  serviceOrderAfterSave,
  TRAIL_HOME,
  withOnboarding,
  workUnitAfterSave,
} from "../after-save";

const ID = "11111111-1111-4111-8111-111111111111";
const COMPANY = "22222222-2222-4222-8222-222222222222";

describe("withOnboarding", () => {
  it("sem a Trilha, não mexe no caminho", () => {
    expect(withOnboarding("/ges/x/edit#funcoes", false)).toBe("/ges/x/edit#funcoes");
  });
  it("acrescenta antes do # e respeita a query existente", () => {
    expect(withOnboarding("/a", true)).toBe("/a?onboarding=1");
    expect(withOnboarding("/a?b=1", true)).toBe("/a?b=1&onboarding=1");
    expect(withOnboarding("/a#x", true)).toBe("/a?onboarding=1#x");
    expect(withOnboarding("/a?b=1#x", true)).toBe("/a?b=1&onboarding=1#x");
  });
});

describe("destino por formulário — criação", () => {
  it("empresa → hub da empresa (P5); na Trilha, Serviços com onboarding=1", () => {
    expect(companyAfterSave({ mode: "create", id: ID })).toBe(`/companies/${ID}`);
    expect(companyAfterSave({ mode: "create", id: ID, onboarding: true })).toBe(
      `/companies/${ID}/services?onboarding=1`,
    );
  });

  it("unidade de obra → lista; na Trilha, Novo GES da mesma empresa", () => {
    expect(workUnitAfterSave({ mode: "create", companyId: COMPANY })).toBe("/work-units");
    expect(
      workUnitAfterSave({ mode: "create", companyId: COMPANY, onboarding: true }),
    ).toBe(`/ges/new?companyId=${COMPANY}&onboarding=1`);
  });

  it("unidade de obra pedida pelo GES → volta ao GES (returnTo vence a Trilha)", () => {
    const back = `/ges/new?companyId=${COMPANY}&onboarding=1`;
    expect(
      workUnitAfterSave({
        mode: "create",
        companyId: COMPANY,
        onboarding: true,
        returnTo: back,
      }),
    ).toBe(back);
  });

  it("unidade salva noutra empresa → o GES volta com a empresa salva, não a antiga", () => {
    const OTHER = "33333333-3333-4333-8333-333333333333";
    expect(
      workUnitAfterSave({
        mode: "create",
        companyId: OTHER,
        returnTo: `/ges/new?companyId=${COMPANY}&onboarding=1`,
      }),
    ).toBe(`/ges/new?companyId=${OTHER}&onboarding=1`);
    // Mesma empresa: o returnTo fica como veio.
    expect(
      workUnitAfterSave({
        mode: "create",
        companyId: COMPANY,
        returnTo: `/ges/new?companyId=${COMPANY}`,
      }),
    ).toBe(`/ges/new?companyId=${COMPANY}`);
  });

  it("GES → funções do GES; na Trilha, mantém onboarding=1 antes da âncora", () => {
    expect(gesAfterSave({ mode: "create", id: ID })).toBe(`/ges/${ID}/edit#funcoes`);
    expect(gesAfterSave({ mode: "create", id: ID, onboarding: true })).toBe(
      `/ges/${ID}/edit?onboarding=1#funcoes`,
    );
  });

  it("GES editado volta ao returnTo seguro; inseguro ou ausente cai em /ges", () => {
    const back = `/pgr/${ID}?tab=ges`;
    expect(gesAfterSave({ mode: "update", id: ID, returnTo: back })).toBe(back);
    expect(gesAfterSave({ mode: "update", id: ID, returnTo: "//evil.com" })).toBe("/ges");
    expect(gesAfterSave({ mode: "update", id: ID })).toBe("/ges");
  });

  it("GES criado a partir de um PGR abre a edição com returnTo codificado", () => {
    expect(gesCreatedForPgrDestination({ id: ID, pgrId: COMPANY })).toBe(
      `/ges/${ID}/edit?returnTo=${encodeURIComponent(`/pgr/${COMPANY}?tab=ges`)}`,
    );
  });

  it("função → volta às funções do GES (returnTo) ou à lista", () => {
    expect(jobRoleAfterSave({})).toBe("/job-roles");
    expect(jobRoleAfterSave({ returnTo: `/ges/${ID}/edit#funcoes` })).toBe(
      `/ges/${ID}/edit#funcoes`,
    );
  });

  it("funcionário, risco e OS → detalhe; na Trilha, a Trilha (próximo passo real)", () => {
    expect(employeeAfterSave({ mode: "create", id: ID })).toBe(`/employees/${ID}`);
    expect(riskAfterSave({ mode: "create", id: ID })).toBe(`/risks/${ID}`);
    expect(serviceOrderAfterSave({ mode: "create", id: ID })).toBe(
      `/service-orders/${ID}`,
    );
    for (const after of [employeeAfterSave, riskAfterSave, serviceOrderAfterSave]) {
      expect(after({ mode: "create", id: ID, onboarding: true })).toBe(TRAIL_HOME);
    }
  });

  it("medida → volta a quem pediu (o PGR) ou às medidas do risco", () => {
    expect(controlMeasureAfterSave({ riskId: ID })).toBe(`/risks/${ID}/control-measures`);
    expect(controlMeasureAfterSave({ riskId: ID, returnTo: `/pgr/${ID}` })).toBe(
      `/pgr/${ID}`,
    );
  });
});

describe("destino por formulário — edição nunca segue o fluxo de criação", () => {
  it("empresa, GES e unidade voltam para a lista, mesmo com onboarding", () => {
    expect(companyAfterSave({ mode: "update", id: ID, onboarding: true })).toBe(
      "/companies",
    );
    expect(gesAfterSave({ mode: "update", id: ID, onboarding: true })).toBe("/ges");
    expect(
      workUnitAfterSave({ mode: "update", companyId: COMPANY, onboarding: true }),
    ).toBe("/work-units");
  });

  it("funcionário, risco e OS voltam para o detalhe, nunca para a Trilha", () => {
    expect(employeeAfterSave({ mode: "update", id: ID, onboarding: true })).toBe(
      `/employees/${ID}`,
    );
    expect(riskAfterSave({ mode: "update", id: ID, onboarding: true })).toBe(
      `/risks/${ID}`,
    );
    expect(serviceOrderAfterSave({ mode: "update", id: ID, onboarding: true })).toBe(
      `/service-orders/${ID}`,
    );
  });
});

describe("returnTo inseguro cai no destino padrão", () => {
  it.each([
    "//evil.com",
    "https://evil.com",
    "/\\evil",
    "javascript:alert(1)",
    "/admin-global",
  ])("%s", (returnTo) => {
    expect(jobRoleAfterSave({ returnTo })).toBe("/job-roles");
    expect(controlMeasureAfterSave({ riskId: ID, returnTo })).toBe(
      `/risks/${ID}/control-measures`,
    );
    expect(workUnitAfterSave({ mode: "create", companyId: COMPANY, returnTo })).toBe(
      "/work-units",
    );
  });
});

describe("assessmentAfterSave", () => {
  it("usa o returnTo seguro e cai nas avaliações do risco", () => {
    const back = `/pgr/${ID}?tab=consolidated`;
    expect(assessmentAfterSave({ riskId: ID, returnTo: back })).toBe(back);
    expect(assessmentAfterSave({ riskId: ID, returnTo: "//evil" })).toBe(
      `/risks/${ID}/assessments`,
    );
    expect(assessmentAfterSave({ riskId: ID })).toBe(`/risks/${ID}/assessments`);
  });
});

describe("empresa editada a partir de uma pendência do PGR (revisão P2-3)", () => {
  it("returnTo seguro vence a lista; inseguro cai na lista", () => {
    const back = `/pgr/${ID}?tab=basic`;
    expect(companyAfterSave({ mode: "update", id: ID, returnTo: back })).toBe(back);
    expect(
      companyAfterSave({ mode: "update", id: ID, returnTo: "https://evil.example" }),
    ).toBe("/companies");
    expect(companyAfterSave({ mode: "update", id: ID, returnTo: "//evil" })).toBe(
      "/companies",
    );
  });
});
