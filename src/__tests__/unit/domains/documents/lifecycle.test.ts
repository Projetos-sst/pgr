/**
 * Ciclo de vida do documento (F8 · P6, §7.2/§7.3): vocabulário único e a tabela de mapeamento
 * por entidade fora da Medicina. Só apresentação: cada mapeador recebe o estado que o domínio já
 * deriva e nunca transforma ausência ou valor desconhecido em "Disponível".
 */
import {
  DOCUMENT_STATE_PRESENTATION,
  DOCUMENT_STATES,
  VALIDITY_PRESENTATION,
  describeDocumentState,
  documentStateAriaLabel,
  epiDeliveryLifecycle,
  examPlanLifecycle,
  formControlLifecycle,
  formControlStatusOptionLabel,
  gedDocumentLifecycle,
  pgrFinalIssueLifecycle,
  pgrRevisionLifecycle,
  signedVersionLifecycle,
  pgrSignatureLifecycle,
  pgrSignatureNotice,
  serviceOrderLifecycle,
  signatureRequestLifecycle,
  toLifecycleState,
  validityAriaLabel,
  type DocumentLifecycle,
} from "@/shared/domains/documents/lifecycle";
import type { EpiSignatureStatus } from "@/shared/domains/pgr/validation";

const label = (doc: DocumentLifecycle | null) =>
  doc ? describeDocumentState(doc).label : null;

describe("vocabulário (§7.2)", () => {
  it.each([
    ["draft", "Rascunho", "neutral"],
    ["preview", "Prévia", "blue"],
    ["checking", "Em conferência", "amber"],
    ["awaiting_approval", "Aguardando aprovação", "amber"],
    ["awaiting_signature", "Aguardando assinatura", "amber"],
    ["signed", "Assinado", "indigo"],
    ["available", "Disponível", "green"],
    ["delivered", "Entregue", "green"],
    ["superseded", "Substituído", "neutral"],
    ["history", "Histórico", "neutral"],
  ] as const)("%s → %s (%s)", (state, text, tone) => {
    expect(DOCUMENT_STATE_PRESENTATION[state]).toMatchObject({ label: text, tone });
  });

  it("cobre os 10 estados, cada um com significado", () => {
    expect(DOCUMENT_STATES).toHaveLength(10);
    for (const state of DOCUMENT_STATES)
      expect(DOCUMENT_STATE_PRESENTATION[state].meaning.length).toBeGreaterThan(0);
  });

  it("nenhum estado se chama 'Vigente' nem 'Pendente'", () => {
    const labels = Object.values(DOCUMENT_STATE_PRESENTATION).map((p) => p.label);
    expect(labels).not.toContain("Vigente");
    expect(labels).not.toContain("Pendente");
  });

  it("ator no rótulo: '{estado} · {ator}' com os nomes da Trilha", () => {
    expect(label({ state: "awaiting_approval", actor: "coordinator" })).toBe(
      "Aguardando aprovação · médico coordenador",
    );
    expect(label({ state: "awaiting_signature", actor: "examiner" })).toBe(
      "Aguardando assinatura · médico examinador",
    );
  });

  it("histórico com motivo; anulado em vermelho, os outros neutros", () => {
    expect(describeDocumentState({ state: "history", reason: "archived" })).toMatchObject(
      {
        label: "Histórico · arquivado",
        tone: "neutral",
      },
    );
    expect(describeDocumentState({ state: "history", reason: "voided" })).toMatchObject({
      label: "Histórico · anulado",
      tone: "red",
    });
  });

  it("motivo fora do histórico é ignorado", () => {
    expect(label({ state: "draft", reason: "cancelled" })).toBe("Rascunho");
  });

  it("ausência e falha de leitura têm rótulo próprio e nunca parecem documento disponível", () => {
    expect(describeDocumentState({ state: "none" })).toMatchObject({
      label: "Nenhum documento",
      tone: "neutral",
    });
    expect(describeDocumentState({ state: "unverified" })).toMatchObject({
      label: "Não verificado",
      tone: "red",
    });
  });

  it("aria-label completo, com o significado (ou o texto da situação)", () => {
    expect(documentStateAriaLabel({ state: "preview" })).toBe(
      "Estado do documento: Prévia. Gerada para conferir; sem valor de emissão.",
    );
    expect(
      documentStateAriaLabel({ state: "draft", detail: "Texto da etapa." }, "PGR"),
    ).toBe("Estado do PGR: Rascunho. Texto da etapa.");
  });
});

describe("validade (D-5): outro eixo", () => {
  it.each([
    ["ok", "Válido", "green"],
    ["due_soon", "A vencer", "amber"],
    ["expired", "Vencido", "red"],
    ["no_expiry", "Sem validade", "neutral"],
  ] as const)("%s → %s", (status, text, tone) => {
    expect(VALIDITY_PRESENTATION[status]).toMatchObject({ label: text, tone });
    expect(validityAriaLabel(status)).toMatch(new RegExp(`^Validade: ${text}\\. `));
  });
});

describe("mapeamento por entidade (§7.3)", () => {
  describe("PGR", () => {
    // Revisão P2-3: sem pedido em aberto, o painel e o cabeçalho não sabem se o PGR aguarda
    // aprovação (a regra do hub, `pgrApprovalStep`, precisa de fatos que eles não têm). Então
    // não há estado a mostrar — nunca "Rascunho" para um PGR que pode estar aguardando aprovação.
    it.each([
      ["none", false, null],
      ["pending", false, "Aguardando assinatura"],
      ["signed", false, "Assinado"],
      ["signed", true, "Disponível"],
      ["expired", false, null],
      ["cancelled", false, null],
      ["none", true, null],
    ] as const)("assinatura %s, publicado %s → %s", (signature, published, text) => {
      expect(label(pgrSignatureLifecycle(signature, published))).toBe(text);
    });

    it("pedido expirado ou cancelado vira aviso, sem inventar estado", () => {
      expect(pgrSignatureNotice("expired")).toMatch(/expirou/);
      expect(pgrSignatureNotice("cancelled")).toMatch(/cancelado/);
      expect(pgrSignatureNotice("none")).toBeNull();
      expect(pgrSignatureNotice("pending")).toBeNull();
      expect(pgrSignatureNotice("signed")).toBeNull();
    });

    it.each([
      ["current", null],
      ["superseded", "Substituído"],
      ["cancelled", "Histórico · cancelado"],
    ] as const)("emissão final %s → %s", (status, text) => {
      expect(label(pgrFinalIssueLifecycle(status))).toBe(text);
    });

    it("revisão arquivada → Histórico · arquivado; ativa não tem estado de documento", () => {
      expect(label(pgrRevisionLifecycle(new Date()))).toBe("Histórico · arquivado");
      expect(pgrRevisionLifecycle(null)).toBeNull();
    });
  });

  it.each([
    ["none", "Rascunho"],
    ["pending", "Aguardando assinatura"],
    ["signed", "Disponível"],
    // Revisão P2-1: a OS com pedido expirado ou cancelado ainda pode gerar outro link — não
    // está fora de uso. Rascunho, com o motivo no texto da situação (como no PGR).
    ["expired", "Rascunho"],
    ["cancelled", "Rascunho"],
  ] as const)("OS: assinatura %s → %s", (state, text) => {
    expect(label(serviceOrderLifecycle(state))).toBe(text);
  });

  it("OS: pedido expirado ou cancelado explica a situação", () => {
    expect(serviceOrderLifecycle("expired").detail).toMatch(/expirou/);
    expect(serviceOrderLifecycle("cancelled").detail).toMatch(/cancelado/);
  });

  it("OS: estado desconhecido → Não verificado", () => {
    expect(label(serviceOrderLifecycle("x" as never))).toBe("Não verificado");
  });

  it.each([
    ["pending", "Aguardando assinatura", /falta a assinatura/],
    ["signed_qr", "Entregue", /QR Code/],
    ["signed_link", "Entregue", /link/],
    ["signed_manual", "Entregue", /registro manual/],
  ] as const)("entrega de EPI %s → %s", (status, text, detail) => {
    const doc = epiDeliveryLifecycle(status);
    expect(label(doc)).toBe(text);
    expect(doc.detail).toMatch(detail);
  });

  it("entrega de EPI com status desconhecido → Não verificado", () => {
    expect(label(epiDeliveryLifecycle("x" as EpiSignatureStatus))).toBe("Não verificado");
  });

  it.each([
    ["pending", "Aguardando assinatura"],
    ["signed", "Assinado"],
    ["expired", "Histórico · expirado"],
    ["cancelled", "Histórico · cancelado"],
  ] as const)("pedido de assinatura %s → %s", (status, text) => {
    expect(label(signatureRequestLifecycle(status))).toBe(text);
  });

  it.each([
    [{ status: "generating", isCurrent: true }, "Rascunho"],
    [{ status: "ready", isCurrent: true }, "Disponível"],
    [{ status: "ready", isCurrent: false }, "Substituído"],
    [{ status: "generating", isCurrent: false }, "Rascunho"],
  ] as const)("GED %o → %s", (doc, text) => {
    expect(label(gedDocumentLifecycle(doc))).toBe(text);
  });

  it("GED sem status conhecido → Não verificado, nunca Disponível", () => {
    expect(label(gedDocumentLifecycle({ status: "x" as "ready", isCurrent: true }))).toBe(
      "Não verificado",
    );
  });

  it.each([
    ["draft", "Rascunho"],
    ["published", "Disponível"],
    ["archived", "Histórico · arquivado"],
    ["", "Não verificado"],
    ["outro", "Não verificado"],
  ])("controle de formulário %s → %s", (status, text) => {
    expect(label(formControlLifecycle(status))).toBe(text);
    expect(formControlStatusOptionLabel(status)).toBe(text);
  });
});

describe("lifecycleState na REST (§16): estado estruturado ao lado do rótulo legado", () => {
  it("entrega de EPI: pendente → aguardando assinatura; assinada → entregue", () => {
    expect(toLifecycleState(epiDeliveryLifecycle("pending"))).toEqual({
      state: "awaiting_signature",
      reason: null,
      label: "Aguardando assinatura",
    });
    expect(toLifecycleState(epiDeliveryLifecycle("signed_qr"))).toEqual({
      state: "delivered",
      reason: null,
      label: "Entregue",
    });
  });

  it("controle de formulário arquivado leva o motivo; valor desconhecido → unverified", () => {
    expect(toLifecycleState(formControlLifecycle("archived"))).toEqual({
      state: "history",
      reason: "archived",
      label: "Histórico · arquivado",
    });
    expect(toLifecycleState(formControlLifecycle("published"))).toEqual({
      state: "available",
      reason: null,
      label: "Disponível",
    });
    expect(toLifecycleState(formControlLifecycle("xyz"))).toEqual({
      state: "unverified",
      reason: null,
      label: "Não verificado",
    });
  });

  it("só tem estado, motivo e rótulo: nada de texto livre nem ator", () => {
    expect(
      Object.keys(toLifecycleState({ state: "draft", detail: "x", actor: null })).sort(),
    ).toEqual(["label", "reason", "state"]);
  });
});

describe("Medicina (F8 · M3, §7.3)", () => {
  const label = (doc: Parameters<typeof describeDocumentState>[0]) =>
    describeDocumentState(doc).label;

  it("plano de exames: aprovado, rascunho, substituído e descartado", () => {
    expect(label(examPlanLifecycle({ status: "approved", approvedAt: new Date() }))).toBe(
      "Disponível",
    );
    expect(label(examPlanLifecycle({ status: "draft", approvedAt: null }))).toBe(
      "Aguardando aprovação · médico coordenador",
    );
    const stale = examPlanLifecycle(
      { status: "draft", approvedAt: null },
      { stale: true },
    );
    expect(label(stale)).toBe("Rascunho");
    expect(stale.detail).toMatch(/riscos que mudaram/);
    expect(
      label(examPlanLifecycle({ status: "superseded", approvedAt: "2026-01-02" })),
    ).toBe("Substituído");
    expect(label(examPlanLifecycle({ status: "superseded", approvedAt: null }))).toBe(
      "Histórico · arquivado",
    );
    expect(examPlanLifecycle({ status: "x" as never, approvedAt: null }).state).toBe(
      "unverified",
    );
  });

  it("versão assinada (PCMSO/ASO): vigente, substituída, legado ambíguo e anulada", () => {
    expect(label(signedVersionLifecycle({ id: "a", replaced: false }, "a"))).toBe(
      "Disponível",
    );
    expect(label(signedVersionLifecycle({ id: "b", replaced: true }, "a"))).toBe(
      "Substituído",
    );
    // Mais de uma vigente (legado): nenhuma é "Disponível".
    const ambiguous = signedVersionLifecycle({ id: "a", replaced: false }, null);
    expect(label(ambiguous)).toBe("Não verificado");
    const voided = signedVersionLifecycle({ id: "a", replaced: false }, "a", {
      voided: true,
    });
    expect(describeDocumentState(voided)).toMatchObject({
      label: "Histórico · anulado",
      tone: "red",
    });
    // Versão substituída continua "Substituído" mesmo com o exame anulado.
    expect(
      label(signedVersionLifecycle({ id: "b", replaced: true }, "a", { voided: true })),
    ).toBe("Substituído");
  });
});
