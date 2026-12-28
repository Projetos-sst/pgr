/**
 * Recorte Escritório da Trilha (F8 · P2): a cadeia ganhou "Habilitar um serviço"
 * (administrador) e "Cadastrar uma unidade de obra", e cada passo tem estado, ator e
 * pré-requisitos reais. Fictício.
 */
import {
  ONBOARDING_STEPS,
  nextOnboardingStep,
  showOfficeTrailBadge,
} from "@/shared/domains/platform/onboarding";

import { ALL_ESSENTIALS, trailProgress } from "../../_helpers/onboarding-progress";

const ESSENTIAL_COUNT = ONBOARDING_STEPS.filter((s) => s.group === "essential").length;
const BONUS_COUNT = ONBOARDING_STEPS.filter((s) => s.group === "bonus").length;

function step(p: ReturnType<typeof trailProgress>, key: string) {
  return [...p.steps, ...p.bonusSteps].find((s) => s.key === key)!;
}

describe("passos do recorte Escritório", () => {
  it("cadeia essencial na ordem, com o serviço e a unidade de obra", () => {
    // F8 · P3 (D-3/U-13): GES antes do funcionário.
    expect(
      ONBOARDING_STEPS.filter((s) => s.group === "essential").map((s) => s.key),
    ).toEqual([
      "companies",
      "service_enabled",
      "workUnits",
      "ges",
      "employees",
      "risks",
      "pgrs",
    ]);
  });

  it("com a unidade de obra pronta, o próximo passo é o GES, não o funcionário", () => {
    const p = trailProgress({ companies: 1, enabledServices: 1, workUnits: 1 });
    expect(p.next).toBe("ges");
    // O funcionário continua sem depender do GES (D-3): é só a ordem sugerida.
    expect(step(p, "employees").status).toBe("todo");
  });
});

describe("deriveOnboardingProgress", () => {
  it("organização vazia → nada concluído (0%); só a empresa está a fazer", () => {
    const p = trailProgress();
    expect(p.completed).toBe(0);
    expect(p.total).toBe(ESSENTIAL_COUNT);
    expect(p.percent).toBe(0);
    expect(p.allDone).toBe(false);
    expect(p.steps.every((s) => !s.done)).toBe(true);
    expect(p.steps.filter((s) => s.status === "todo").map((s) => s.key)).toEqual([
      "companies",
    ]);
    expect(p.next).toBe("companies");
  });

  it("marca o passo como feito quando a contagem é > 0 (done ⇔ status done)", () => {
    const p = trailProgress({ companies: 2, workUnits: 1, ges: 1 });
    expect(step(p, "companies")).toMatchObject({ done: true, status: "done" });
    expect(step(p, "ges")).toMatchObject({ done: true, status: "done" });
    expect(step(p, "pgrs").done).toBe(false);
    expect(p.completed).toBe(3);
  });

  it("todos os essenciais > 0 → 100% e allDone, mesmo com bônus zerado", () => {
    const p = trailProgress(ALL_ESSENTIALS);
    expect(p.completed).toBe(ESSENTIAL_COUNT);
    expect(p.percent).toBe(100);
    expect(p.allDone).toBe(true);
    expect(p.next).toBeNull();
    expect(p.bonusSteps.every((s) => !s.done)).toBe(true);
  });

  it("bônus não entra no percent/allDone dos essenciais", () => {
    const p = trailProgress({ epiCatalogItems: 3, serviceOrders: 1 });
    expect(p.completed).toBe(0);
    expect(p.allDone).toBe(false);
    expect(p.bonusSteps.filter((s) => s.done)).toHaveLength(BONUS_COUNT);
  });

  it("pré-requisitos reais: GES depende da unidade; risco do GES e do serviço; PGR do serviço", () => {
    const p = trailProgress({ companies: 1 });
    expect(step(p, "workUnits").status).toBe("todo");
    expect(step(p, "employees").status).toBe("todo");
    expect(step(p, "ges")).toMatchObject({ status: "blocked", blockedBy: ["workUnits"] });
    expect(step(p, "risks")).toMatchObject({
      status: "blocked",
      blockedBy: ["ges", "service_enabled"],
    });
    expect(step(p, "pgrs")).toMatchObject({
      status: "blocked",
      blockedBy: ["service_enabled"],
    });
  });

  it("só o passo 'todo' tem CTA; o href antigo continua no payload", () => {
    const p = trailProgress({ companies: 1 });
    for (const s of [...p.steps, ...p.bonusSteps]) {
      expect(s.cta === null).toBe(s.status !== "todo");
      expect(s.href).toMatch(/onboarding=1/);
    }
  });
});

describe("serviço habilitado — CTA por papel", () => {
  it("administrador: 'Gerenciar serviços' leva à lista de empresas", () => {
    const p = trailProgress({ companies: 1 });
    expect(step(p, "service_enabled")).toMatchObject({
      status: "todo",
      actor: "owner",
      cta: { href: "/companies?onboarding=1", label: "Gerenciar serviços" },
    });
    expect(p.next).toBe("service_enabled");
  });

  it("colaborador: 'Aguardando o administrador do escritório', sem botão", () => {
    const p = trailProgress({ companies: 1 }, { role: "collaborator" });
    expect(step(p, "service_enabled")).toMatchObject({
      status: "waiting",
      waitingFor: "owner",
      reason: "Aguardando o administrador do escritório",
      cta: null,
    });
    expect(p.next).toBe("workUnits");
  });

  it("colaborador com o resto feito: o próximo passo é a espera pelo administrador", () => {
    const p = trailProgress(
      { companies: 1, workUnits: 1, employees: 1, ges: 1 },
      { role: "collaborator" },
    );
    const next = nextOnboardingStep(p);
    expect(next).toMatchObject({ key: "service_enabled", status: "waiting", cta: null });
  });

  it("empresa sem cadastro: o serviço fica bloqueado para todos (não 'aguardando')", () => {
    for (const role of ["owner", "collaborator"] as const) {
      expect(step(trailProgress({}, { role }), "service_enabled")).toMatchObject({
        status: "blocked",
        blockedBy: ["companies"],
      });
    }
  });
});

describe("escopo e falhas", () => {
  it("colaborador sem a área de Segurança: risco, PGR, EPI e OS ficam fora do acesso e da conta", () => {
    const p = trailProgress(
      {
        companies: 1,
        enabledServices: 1,
        pgrEnabledCompanies: 1,
        workUnits: 1,
        employees: 1,
        ges: 1,
      },
      { role: "collaborator", areas: ["health"] },
    );
    expect(
      [...p.steps, ...p.bonusSteps]
        .filter((s) => s.status === "restricted")
        .map((s) => s.key),
    ).toEqual(["risks", "pgrs", "epiCatalogItems", "serviceOrders"]);
    expect(p).toMatchObject({ completed: 5, total: 5, allDone: true });
  });

  it("falha do grupo de serviços: o serviço e o que depende dele ficam em erro; o resto segue", () => {
    const p = trailProgress(
      { companies: 1, enabledServices: 1 },
      { failed: ["services"] },
    );
    expect(step(p, "service_enabled")).toMatchObject({ status: "error", done: false });
    expect(step(p, "companies").status).toBe("done");
    expect(step(p, "workUnits").status).toBe("todo");
    // Revisão P2-1: depende do serviço, que não foi verificado → erro, não "bloqueado".
    expect(step(p, "pgrs")).toMatchObject({ status: "error", cta: null });
    expect(p.allDone).toBe(false);
  });

  it("falha dos módulos bônus não mexe nos essenciais", () => {
    const p = trailProgress(ALL_ESSENTIALS, { failed: ["modules"] });
    expect(p.bonusSteps.map((s) => s.status)).toEqual(["error", "error"]);
    expect(p.allDone).toBe(true);
  });

  it("falha na leitura do escopo do colaborador: passos com área viram erro, nunca 'fora do acesso'", () => {
    const p = trailProgress(
      { companies: 1, enabledServices: 1, workUnits: 1, ges: 1 },
      { role: "collaborator", areas: [], failed: ["access"] },
    );
    expect(step(p, "risks").status).toBe("error");
    expect(step(p, "pgrs").status).toBe("error");
    expect(step(p, "ges").status).toBe("done");
    expect(p.allDone).toBe(false);
  });

  it("só erro pendente: sem próximo passo, mas nunca 'tudo pronto'", () => {
    // Revisão P2-1: o serviço depende da empresa, que não foi verificada → erro, não
    // "bloqueado por Cadastrar empresa", e nunca vira o próximo passo.
    const p = trailProgress({}, { failed: ["registry"] });
    expect(p.steps.find((s) => s.key === "service_enabled")).toMatchObject({
      status: "error",
      cta: null,
    });
    expect(p.next).toBeNull();
    const allRegistryFailed = trailProgress(
      { enabledServices: 1 },
      { failed: ["registry"] },
    );
    expect(nextOnboardingStep(allRegistryFailed)).toBeNull();
    expect(allRegistryFailed.allDone).toBe(false);
  });

  it("revisão P2-2: só da Saúde e serviço ainda não habilitado → risco e PGR fora do acesso, não bloqueados", () => {
    const p = trailProgress(
      { companies: 1 },
      { role: "collaborator", areas: ["health"] },
    );
    expect(step(p, "risks")).toMatchObject({ status: "restricted", cta: null });
    expect(step(p, "pgrs")).toMatchObject({ status: "restricted", cta: null });
    expect(p.total).toBe(5);
  });
});

describe("revisão Nit-1: risco e PGR dependem do serviço PGR, não de qualquer serviço", () => {
  it("só a Medicina habilitada: serviço concluído, mas risco e PGR bloqueados com o motivo", () => {
    const p = trailProgress({
      companies: 1,
      enabledServices: 1,
      pgrEnabledCompanies: 0,
      workUnits: 1,
      ges: 1,
    });
    expect(step(p, "service_enabled").status).toBe("done");
    for (const key of ["risks", "pgrs"]) {
      expect(step(p, key)).toMatchObject({
        status: "blocked",
        blockedBy: ["service_enabled"],
        reason: "Precisa do serviço PGR habilitado em ao menos uma empresa.",
        cta: null,
      });
    }
  });

  it("PGR habilitado: risco e PGR liberados", () => {
    const p = trailProgress({
      companies: 1,
      enabledServices: 1,
      pgrEnabledCompanies: 1,
      workUnits: 1,
      ges: 1,
    });
    expect(step(p, "risks").status).toBe("todo");
    expect(step(p, "pgrs").status).toBe("todo");
  });

  it("falha na leitura dos serviços: risco e PGR não verificados (erro)", () => {
    const p = trailProgress(
      { companies: 1, workUnits: 1, ges: 1 },
      { failed: ["services"] },
    );
    expect(step(p, "risks").status).toBe("error");
    expect(step(p, "pgrs").status).toBe("error");
  });
});

describe("F8 · P4 — recorte Escritório em `tracks` e badge do header (D-11)", () => {
  it("`tracks` só acrescenta: a forma antiga continua igual", () => {
    const progress = trailProgress();
    expect(Object.keys(progress).sort()).toEqual(
      [
        "allDone",
        "bonusSteps",
        "completed",
        "next",
        "percent",
        "steps",
        "total",
        "tracks",
      ].sort(),
    );
    expect(progress.tracks.map((t) => t.key)).toEqual(["office"]);
    expect(progress.tracks[0]!.steps.map((s) => s.key)).toEqual([
      "company",
      "service_enabled",
      "first_document",
      "team",
    ]);
  });

  it("a cadeia do PGR completa, mas sem documento publicado, ainda mostra o badge", () => {
    const progress = trailProgress(ALL_ESSENTIALS);
    expect(progress.allDone).toBe(true);
    expect(showOfficeTrailBadge(progress)).toBe(true);
  });

  it("o badge some com o primeiro documento disponível (PGR publicado ou PCMSO vigente)", () => {
    expect(
      showOfficeTrailBadge(trailProgress({ ...ALL_ESSENTIALS, publishedPgrs: 1 })),
    ).toBe(false);
    expect(
      showOfficeTrailBadge(
        trailProgress({ companies: 1, enabledServices: 1, currentSignedPcmsos: 1 }),
      ),
    ).toBe(false);
  });

  it("falha na leitura dos documentos não esconde o badge", () => {
    const progress = trailProgress(
      { ...ALL_ESSENTIALS, publishedPgrs: 1 },
      { failed: ["documents"] },
    );
    expect(
      progress.tracks[0]!.steps.find((s) => s.key === "first_document")?.status,
    ).toBe("error");
    expect(showOfficeTrailBadge(progress)).toBe(true);
  });

  // Revisão P4 · Nit-2: sem a trilha do Escritório não há o que apontar.
  it("sem a trilha do Escritório, o badge não aparece", () => {
    const progress = trailProgress();
    expect(showOfficeTrailBadge({ ...progress, tracks: [] })).toBe(false);
  });
});
