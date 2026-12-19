/**
 * F8 · P2 — modelo puro da Trilha de Sucesso (§3.3): os 7 estados, a ordem das regras,
 * quem pode agir como cada ator, o próximo passo e a conta do progresso. Fictício.
 */
import {
  TRAIL_WAITING_LABELS,
  canActAs,
  deriveTrail,
  nextTrailStep,
  summarizeTrail,
  type TrailActor,
  type TrailFacts,
  type TrailStepDef,
  type TrailStepView,
  type TrailViewer,
} from "@/shared/domains/platform/success-trail";

function def(overrides: Partial<TrailStepDef> & { key: string }): TrailStepDef {
  return {
    track: "office",
    group: "essential",
    title: overrides.key,
    actor: "office",
    facts: ["g"],
    dependsOn: [],
    href: (companyId) =>
      `/${overrides.key}?onboarding=1${companyId ? `&company=${companyId}` : ""}`,
    ctaLabel: "Abrir formulário",
    doneWhen: (f) => (f.counts[overrides.key] ?? 0) > 0,
    ...overrides,
  };
}

function facts(counts: Record<string, number> = {}, failed: string[] = []): TrailFacts {
  return { counts, failed };
}

const OWNER: TrailViewer = {
  role: "owner",
  areas: ["safety", "health"],
  isOwner: true,
  linkedMedicoId: null,
  coordinatorOf: [],
};
const COLLABORATOR: TrailViewer = { ...OWNER, role: "collaborator", isOwner: false };

function only(step: TrailStepDef, f: TrailFacts, viewer: TrailViewer = OWNER) {
  return deriveTrail([step], f, viewer)[0]!;
}

describe("deriveTrail — cada estado", () => {
  it("todo: o viewer pode agir, sem pendência → CTA com o href da etapa", () => {
    expect(only(def({ key: "a" }), facts())).toEqual({
      key: "a",
      status: "todo",
      actor: "office",
      cta: { href: "/a?onboarding=1", label: "Abrir formulário" },
    });
  });

  it("todo: o href recebe a empresa do recorte", () => {
    const [view] = deriveTrail([def({ key: "a" })], facts(), OWNER, "c1");
    expect(view!.cta?.href).toBe("/a?onboarding=1&company=c1");
  });

  it("done: fato persistido conclui, sem CTA", () => {
    expect(only(def({ key: "a" }), facts({ a: 1 }))).toMatchObject({
      status: "done",
      cta: null,
    });
  });

  it("blocked: dependência não concluída → blockedBy, sem CTA", () => {
    const views = deriveTrail(
      [def({ key: "a" }), def({ key: "b" }), def({ key: "c", dependsOn: ["a", "b"] })],
      facts({ b: 1 }),
      OWNER,
    );
    expect(views[2]).toMatchObject({ status: "blocked", blockedBy: ["a"], cta: null });
  });

  it("waiting: etapa de outro ator → 'Aguardando…', sem CTA", () => {
    expect(only(def({ key: "a", actor: "owner" }), facts(), COLLABORATOR)).toEqual({
      key: "a",
      status: "waiting",
      actor: "owner",
      waitingFor: "owner",
      reason: "Aguardando o administrador do escritório",
      cta: null,
    });
  });

  it("restricted: área do serviço fora do acesso do viewer, sem CTA", () => {
    const viewer = { ...COLLABORATOR, areas: ["health"] as const };
    expect(only(def({ key: "a", area: "safety" }), facts(), viewer)).toMatchObject({
      status: "restricted",
      cta: null,
    });
  });

  it("not_applicable: appliesWhen falso → motivo, sem CTA", () => {
    const step = def({
      key: "a",
      appliesWhen: (f) => !f.counts.declared,
      notApplicableReason: "Declaração de inexistência vigente.",
    });
    expect(only(step, facts({ declared: 1 }))).toMatchObject({
      status: "not_applicable",
      reason: "Declaração de inexistência vigente.",
      cta: null,
    });
  });

  it("error: o grupo de fatos da etapa falhou → erro, sem CTA (nunca pendente)", () => {
    expect(only(def({ key: "a" }), facts({}, ["g"]))).toMatchObject({
      status: "error",
      cta: null,
    });
  });

  it("o erro de um grupo não zera as etapas dos outros grupos", () => {
    const views = deriveTrail(
      [def({ key: "a", facts: ["g1"] }), def({ key: "b", facts: ["g2"] })],
      facts({ b: 1 }, ["g1"]),
      OWNER,
    );
    expect(views.map((v) => v.status)).toEqual(["error", "done"]);
  });

  it("etapa com área também depende do grupo 'access' (escopo do viewer)", () => {
    const views = deriveTrail(
      [def({ key: "a", area: "safety" }), def({ key: "b" })],
      facts({}, ["access"]),
      COLLABORATOR,
    );
    expect(views.map((v) => v.status)).toEqual(["error", "todo"]);
  });
});

describe("deriveTrail — ordem das regras", () => {
  it("1 antes de 2: grupo com falha é erro mesmo quando não se aplicaria", () => {
    const step = def({ key: "a", appliesWhen: () => false });
    expect(only(step, facts({}, ["g"])).status).toBe("error");
  });

  it("2 antes de 3: não se aplica mesmo com o fato presente", () => {
    const step = def({ key: "a", appliesWhen: () => false });
    expect(only(step, facts({ a: 1 })).status).toBe("not_applicable");
  });

  it("3 antes de 4: fato persistido conclui mesmo com dependência pendente", () => {
    const views = deriveTrail(
      [def({ key: "a" }), def({ key: "b", dependsOn: ["a"] })],
      facts({ b: 1 }),
      OWNER,
    );
    expect(views[1]!.status).toBe("done");
  });

  it("4 antes de 5: etapa do administrador com dependência pendente é bloqueada, não 'aguardando'", () => {
    const views = deriveTrail(
      [def({ key: "a" }), def({ key: "b", actor: "owner", dependsOn: ["a"] })],
      facts(),
      COLLABORATOR,
    );
    expect(views[1]).toMatchObject({ status: "blocked", blockedBy: ["a"] });
  });

  it("área antes da espera: etapa de outro ator fora da área fica fora do acesso", () => {
    const viewer = { ...COLLABORATOR, areas: ["health"] as const };
    const step = def({ key: "a", actor: "owner", area: "safety" });
    expect(only(step, facts(), viewer).status).toBe("restricted");
  });

  it("área antes de 'bloqueada': fora da área nunca aparece como bloqueada", () => {
    const viewer = { ...COLLABORATOR, areas: ["health"] as const };
    const views = deriveTrail(
      [def({ key: "a" }), def({ key: "b", area: "safety", dependsOn: ["a"] })],
      facts(),
      viewer,
    );
    expect(views[1]).toMatchObject({ status: "restricted", cta: null });
    expect(views[1]!.blockedBy).toBeUndefined();
  });

  it("área antes de 'concluída' e do erro do próprio grupo: fora da área nunca conta", () => {
    const viewer = { ...COLLABORATOR, areas: ["health"] as const };
    expect(only(def({ key: "a", area: "safety" }), facts({ a: 3 }), viewer).status).toBe(
      "restricted",
    );
    expect(only(def({ key: "a", area: "safety" }), facts({}, ["g"]), viewer).status).toBe(
      "restricted",
    );
  });

  it("6 antes de 7: fora da área nunca vira 'todo' com CTA", () => {
    const viewer = { ...OWNER, areas: [] as const };
    expect(only(def({ key: "a", area: "safety" }), facts(), viewer).cta).toBeNull();
  });

  it("dependência 'não se aplica' conta como concluída", () => {
    const views = deriveTrail(
      [def({ key: "a", appliesWhen: () => false }), def({ key: "b", dependsOn: ["a"] })],
      facts(),
      OWNER,
    );
    expect(views[1]!.status).toBe("todo");
  });

  it("dependência com erro: a etapa fica 'não verificada' (erro), não bloqueada", () => {
    const views = deriveTrail(
      [
        def({ key: "a", facts: ["g1"] }),
        def({ key: "b", facts: ["g2"], dependsOn: ["a"] }),
      ],
      facts({}, ["g1"]),
      OWNER,
    );
    expect(views[1]).toMatchObject({ status: "error", cta: null });
    expect(views[1]!.blockedBy).toBeUndefined();
    expect(nextTrailStep(views)).toBeNull();
  });

  it("requisito de fato não cumprido: bloqueada com o motivo e a etapa que resolve", () => {
    const views = deriveTrail(
      [
        def({ key: "a" }),
        def({
          key: "b",
          dependsOn: ["a"],
          requires: [
            {
              met: (f) => (f.counts.pgr ?? 0) > 0,
              blockedBy: "a",
              reason: "Precisa do PGR.",
            },
          ],
        }),
      ],
      facts({ a: 1 }),
      OWNER,
    );
    expect(views[1]).toMatchObject({
      status: "blocked",
      blockedBy: ["a"],
      reason: "Precisa do PGR.",
    });
    const met = deriveTrail(
      [
        def({ key: "a" }),
        def({
          key: "b",
          requires: [{ met: () => true, blockedBy: "a", reason: "x" }],
        }),
      ],
      facts({ a: 1 }),
      OWNER,
    );
    expect(met[1]!.status).toBe("todo");
  });
});

describe("canActAs", () => {
  const ACTORS: TrailActor[] = [
    "office",
    "owner",
    "coordinator",
    "examiner",
    "platform",
    "risk_authorizer",
    "linked_doctor",
    "reviewer",
  ];

  it("administrador: escritório e administrador; nunca a plataforma", () => {
    expect(ACTORS.filter((actor) => canActAs(OWNER, actor))).toEqual(["office", "owner"]);
  });

  it("colaborador: só escritório", () => {
    expect(ACTORS.filter((actor) => canActAs(COLLABORATOR, actor))).toEqual(["office"]);
  });

  it("cliente: nenhum ator", () => {
    const client = { ...COLLABORATOR, role: "client" as const };
    expect(ACTORS.filter((actor) => canActAs(client, actor))).toEqual([]);
  });

  it("coordenador só na empresa que coordena; médico vinculado só com vínculo", () => {
    const doctor = { ...COLLABORATOR, linkedMedicoId: "m1", coordinatorOf: ["c1"] };
    expect(canActAs(doctor, "coordinator", "c1")).toBe(true);
    expect(canActAs(doctor, "coordinator", "c2")).toBe(false);
    expect(canActAs(doctor, "coordinator")).toBe(false);
    expect(canActAs(doctor, "linked_doctor")).toBe(true);
    expect(canActAs(COLLABORATOR, "linked_doctor")).toBe(false);
  });

  it("P4: revisor só na empresa em que é o revisor designado do PGR", () => {
    const reviewer = { ...COLLABORATOR, reviewerOf: ["c1"] };
    expect(canActAs(reviewer, "reviewer", "c1")).toBe(true);
    expect(canActAs(reviewer, "reviewer", "c2")).toBe(false);
    expect(canActAs(reviewer, "reviewer")).toBe(false);
    expect(canActAs(OWNER, "reviewer", "c1")).toBe(false);
  });

  it("todo ator tem um rótulo de espera", () => {
    for (const actor of ACTORS)
      expect(TRAIL_WAITING_LABELS[actor]).toMatch(/^Aguardando /);
  });
});

describe("nextTrailStep", () => {
  const view = (key: string, status: TrailStepView["status"]): TrailStepView => ({
    key,
    status,
    actor: "office",
    cta: null,
  });

  it("primeiro 'todo' na ordem, mesmo depois de um 'aguardando'", () => {
    expect(
      nextTrailStep([view("a", "done"), view("b", "waiting"), view("c", "todo")])?.key,
    ).toBe("c");
  });

  it("sem 'todo': o primeiro 'aguardando'", () => {
    expect(nextTrailStep([view("a", "blocked"), view("b", "waiting")])?.key).toBe("b");
  });

  it("sem 'todo' nem 'aguardando': o primeiro bloqueado", () => {
    expect(nextTrailStep([view("a", "error"), view("b", "blocked")])?.key).toBe("b");
  });

  it("nada pendente nesses estados → null", () => {
    expect(nextTrailStep([view("a", "done"), view("b", "error")])).toBeNull();
  });
});

describe("summarizeTrail", () => {
  const view = (status: TrailStepView["status"]): TrailStepView => ({
    key: status,
    status,
    actor: "office",
    cta: null,
  });

  it("'não se aplica' e 'fora do acesso' saem da conta; 'erro' fica e não conclui", () => {
    expect(
      summarizeTrail([
        view("done"),
        view("not_applicable"),
        view("restricted"),
        view("error"),
        view("todo"),
      ]),
    ).toEqual({ completed: 1, total: 3, percent: 33, allDone: false });
  });

  it("todas concluídas (ou não aplicáveis) → 100% e allDone", () => {
    expect(summarizeTrail([view("done"), view("not_applicable")])).toEqual({
      completed: 1,
      total: 1,
      percent: 100,
      allDone: true,
    });
  });
});
