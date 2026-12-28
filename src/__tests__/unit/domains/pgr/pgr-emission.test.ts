/**
 * Emissão do PGR sem ambiguidade (F8 · P7, U-15/G-19): um estado e um único CTA primário por
 * estado, só para quem pode executá-lo; leitura que falhou nunca vira "sem pendências" nem
 * "sem aprovação". Dados fictícios.
 */
import {
  hasCurrentIssueForVersion,
  pgrEmissionView,
  pgrStepChecked,
  type PgrEmissionApproval,
  type PgrEmissionFacts,
  type PgrReadinessFacts,
} from "@/shared/domains/pgr/pgr-emission";
import { pgrApprovalStep } from "@/shared/domains/platform/trail-tracks";
import { pgrDocumentState } from "@/shared/domains/platform/company-hub";

const PGR_ID = "11111111-1111-4111-8111-111111111111";
const REVIEWS = `/pgr/${PGR_ID}/reviews`;

const READY: PgrReadinessFacts = { ready: true, blockingCount: 0, issues: [] };
const BLOCKED: PgrReadinessFacts = {
  ready: false,
  blockingCount: 2,
  issues: [
    { code: "responsible", severity: "blocking" },
    { code: "plan_incomplete", severity: "blocking" },
    { code: "no_risks", severity: "warning" },
  ],
};

const approval = (over: Partial<PgrEmissionApproval> = {}): PgrEmissionApproval => ({
  status: "not_required",
  canAssign: false,
  canDecide: false,
  hasAuthor: true,
  isAuthor: false,
  currentIssueUpToDate: false,
  ...over,
});

const facts = (over: Partial<PgrEmissionFacts> = {}): PgrEmissionFacts => ({
  signature: "none",
  isPublished: false,
  approval: approval(),
  readiness: READY,
  ...over,
});

const view = (over: Partial<PgrEmissionFacts> = {}) =>
  pgrEmissionView(PGR_ID, facts(over));

describe("pgrEmissionView — CTA primário por estado", () => {
  it("rascunho conferido (aprovação não exigida) → Solicitar assinatura", () => {
    const v = view();
    expect(v.stage).toBe("draft");
    expect(v.lifecycle.state).toBe("draft");
    expect(v.primary).toEqual({
      action: "sign",
      label: "Solicitar assinatura",
      target: { tab: "signature" },
    });
    expect(v.signatureBlock).toBeNull();
  });

  it("rascunho com pendências → Em conferência e Corrigir as pendências", () => {
    const v = view({ readiness: BLOCKED });
    expect(v.stage).toBe("checking");
    expect(v.lifecycle).toMatchObject({
      state: "checking",
      detail: "2 pendências de preenchimento impedem a emissão.",
    });
    expect(v.primary).toMatchObject({ action: "check", target: { tab: "documents" } });
    expect(v.issueBlock).not.toBeNull();
  });

  it("aguardando aprovação sem revisor: só o administrador vê Designar revisor", () => {
    const owner = view({
      approval: approval({ status: "awaiting_reviewer", canAssign: true }),
    });
    expect(owner.stage).toBe("awaiting_approval");
    expect(owner.lifecycle).toMatchObject({ state: "awaiting_approval", actor: "owner" });
    expect(owner.primary).toEqual({
      action: "approval",
      label: "Designar revisor",
      target: { href: REVIEWS },
    });
    const collaborator = view({ approval: approval({ status: "awaiting_reviewer" }) });
    expect(collaborator.primary).toBeNull();
    expect(collaborator.signatureBlock).not.toBeNull();
    expect(collaborator.issueBlock).not.toBeNull();
  });

  it.each(["awaiting_review", "stale"] as const)(
    "aguardando parecer (%s): só o revisor designado vê o CTA",
    (status) => {
      const reviewer = view({ approval: approval({ status, canDecide: true }) });
      expect(reviewer.lifecycle).toMatchObject({
        state: "awaiting_approval",
        actor: "reviewer",
      });
      expect(reviewer.primary?.target).toEqual({ href: REVIEWS });
      expect(
        view({ approval: approval({ status, canAssign: true }) }).primary,
      ).toBeNull();
    },
  );

  it("parecer rejeitado → Em conferência; o CTA é só do elaborador (revisão Nit-1)", () => {
    const author = view({ approval: approval({ status: "rejected", isAuthor: true }) });
    expect(author.stage).toBe("rejected");
    expect(author.lifecycle).toMatchObject({ state: "checking", actor: "author" });
    expect(author.primary).toMatchObject({
      action: "approval",
      target: { href: REVIEWS },
    });
    const other = view({ approval: approval({ status: "rejected" }) });
    expect(other.lifecycle).toMatchObject({ state: "checking", actor: "author" });
    expect(other.primary).toBeNull();
  });

  it("parecer rejeitado sem elaborador registrado → a equipe corrige (como na P4)", () => {
    const v = view({ approval: approval({ status: "rejected", hasAuthor: false }) });
    expect(v.lifecycle).toMatchObject({ state: "checking", actor: "office" });
    expect(v.primary?.action).toBe("approval");
  });

  it("texto e ator da aprovação são os mesmos da etapa da trilha", () => {
    const v = view({ approval: approval({ status: "awaiting_review" }) });
    const trail = pgrApprovalStep({
      counts: { approvalAssigned: 1, refHasAuthor: 1 },
      failed: [],
    });
    expect(v.lifecycle.detail).toBe(trail.description);
    expect(v.lifecycle.actor).toBe(trail.actor);
  });

  it("aprovado sem emissão conferida da versão atual → Gerar emissão conferida", () => {
    const v = view({ approval: approval({ status: "approved" }) });
    expect(v.stage).toBe("approved");
    expect(v.primary).toEqual({
      action: "issue",
      label: "Gerar emissão conferida",
      target: { tab: "documents" },
    });
  });

  it("aprovado com emissão conferida da versão atual → Solicitar assinatura", () => {
    const v = view({
      approval: approval({ status: "approved", currentIssueUpToDate: true }),
    });
    expect(v.stage).toBe("approved");
    expect(v.primary?.action).toBe("sign");
  });

  it("aguardando assinatura → nenhum CTA primário (quem assina é o responsável técnico)", () => {
    const v = view({ signature: "pending" });
    expect(v.stage).toBe("awaiting_signature");
    expect(v.lifecycle.state).toBe("awaiting_signature");
    expect(v.primary).toBeNull();
  });

  it.each(["stale", "awaiting_review", "awaiting_reviewer", "rejected"] as const)(
    "aguardando assinatura com aprovação %s: novo link seria recusado (revisão P2-1)",
    (status) => {
      const v = view({ signature: "pending", approval: approval({ status }) });
      expect(v.stage).toBe("awaiting_signature");
      expect(v.signatureBlock).toMatch(/parecer favorável/);
    },
  );

  it("aguardando assinatura com aprovação ilegível: não oferece novo link", () => {
    expect(view({ signature: "pending", approval: null }).signatureBlock).toMatch(
      /Não foi possível verificar a aprovação/,
    );
  });

  it.each(["not_required", "approved"] as const)(
    "aguardando assinatura com aprovação %s: novo link liberado",
    (status) => {
      expect(
        view({ signature: "pending", approval: approval({ status }) }).signatureBlock,
      ).toBeNull();
    },
  );

  it("assinado → Publicar o PGR", () => {
    const v = view({ signature: "signed" });
    expect(v.stage).toBe("signed");
    expect(v.lifecycle.state).toBe("signed");
    expect(v.primary).toEqual({
      action: "publish",
      label: "Publicar o PGR",
      target: { tab: "signature" },
    });
  });

  it("publicado → Disponível, sem CTA", () => {
    const v = view({ signature: "signed", isPublished: true });
    expect(v.stage).toBe("published");
    expect(v.lifecycle.state).toBe("available");
    expect(v.primary).toBeNull();
  });

  it("assinatura e publicação valem mesmo com a aprovação ilegível", () => {
    expect(view({ signature: "signed", approval: null }).primary?.action).toBe("publish");
  });

  it.each(["expired", "cancelled"] as const)(
    "pedido %s: volta a pedir assinatura, com o motivo visível",
    (signature) => {
      const v = view({ signature });
      expect(v.primary?.action).toBe("sign");
      expect(v.lifecycle.detail).toMatch(/gere outro para assinar/);
    },
  );
});

describe("pgrEmissionView — erro nunca vira vazio nem concluído", () => {
  it("aprovação ilegível → Não verificado, sem CTA e sem pedir assinatura", () => {
    const v = view({ approval: null });
    expect(v.stage).toBe("unverified");
    expect(v.lifecycle.state).toBe("unverified");
    expect(v.primary).toBeNull();
    expect(v.signatureBlock).toMatch(/Não foi possível verificar a aprovação/);
  });

  it("conferência ilegível → Não verificado e o CTA é conferir de novo", () => {
    const v = view({ readiness: null });
    expect(v.lifecycle.state).toBe("unverified");
    expect(v.primary).toMatchObject({ action: "check", target: { tab: "documents" } });
  });
});

describe("pgrStepChecked — progresso pela mesma conferência", () => {
  it("cada etapa só se conclui sem pendência bloqueante dela", () => {
    expect(pgrStepChecked("basic", BLOCKED)).toBe(false);
    expect(pgrStepChecked("consolidated", BLOCKED)).toBe(false);
    expect(pgrStepChecked("ges", BLOCKED)).toBe(true);
  });

  it("aviso não impede a conclusão (ausência de riscos é conferida por quem levanta)", () => {
    const warnOnly: PgrReadinessFacts = {
      ready: true,
      blockingCount: 0,
      issues: [{ code: "no_risks", severity: "warning" }],
    };
    expect(pgrStepChecked("consolidated", warnOnly)).toBe(true);
  });

  it("conferência ilegível → nenhuma etapa concluída por ela", () => {
    expect(pgrStepChecked("basic", null)).toBe(false);
    expect(pgrStepChecked("ges", null)).toBe(false);
  });
});

describe("hasCurrentIssueForVersion", () => {
  const version = { snapshotSha256: "a".repeat(64), templateSha256: "b".repeat(64) };
  const issue = (status: "current" | "superseded" | "cancelled", snapshot = "a") => ({
    status,
    snapshotSha256: snapshot.repeat(64),
    templateSha256: "b".repeat(64),
  });

  it("só a emissão em vigor da mesma versão conta", () => {
    expect(hasCurrentIssueForVersion([issue("current")], version)).toBe(true);
    expect(hasCurrentIssueForVersion([issue("current", "c")], version)).toBe(false);
    expect(hasCurrentIssueForVersion([issue("superseded")], version)).toBe(false);
    expect(hasCurrentIssueForVersion([issue("cancelled")], version)).toBe(false);
    expect(hasCurrentIssueForVersion([], version)).toBe(false);
  });
});

describe("editor × hub (revisão P2-5)", () => {
  const hub = (counts: Record<string, number>) =>
    pgrDocumentState({ counts: { pgrs: 1, ...counts }, failed: [] }).state;

  it("concordam nos estados de assinatura e aprovação", () => {
    expect(view({ signature: "signed", isPublished: true }).lifecycle.state).toBe(
      hub({ refPublished: 1 }),
    );
    expect(view({ signature: "signed" }).lifecycle.state).toBe(hub({ refSigned: 1 }));
    expect(view({ signature: "pending" }).lifecycle.state).toBe(
      hub({ refSignaturePending: 1 }),
    );
    expect(
      view({ approval: approval({ status: "awaiting_reviewer" }) }).lifecycle.state,
    ).toBe(hub({ approvalRequired: 1 }));
    expect(view().lifecycle.state).toBe(hub({}));
  });

  it("diferença documentada: pendência de preenchimento é Em conferência só no editor", () => {
    // O hub não tem a conferência (exigiria o snapshot de cada PGR): fica em Rascunho.
    expect(view({ readiness: BLOCKED }).lifecycle.state).toBe("checking");
    expect(hub({})).toBe("draft");
  });
});
