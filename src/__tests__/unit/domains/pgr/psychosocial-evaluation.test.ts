import {
  PSYCHOSOCIAL_LISTENING_METHOD_LABELS,
  isPsychosocialEvaluationComplete,
  psychosocialDocumentLine,
  psychosocialEvaluationInputSchema,
  psychosocialEvaluationStatus,
  psychosocialEvaluationStatusLabel,
  psychosocialListeningDetail,
  type PsychosocialEvaluationRecord,
} from "@/shared/domains/pgr/psychosocial-evaluation";

const CAMPAIGN = "11111111-1111-4111-8111-111111111111";

const valid = {
  justification: "Trabalhadores ouvidos em reunião, sem relato de fatores.",
  listeningMethod: "meeting",
  confirmedBy: "Pessoa Fictícia, técnica de segurança",
  confirmedOn: "2026-03-10",
};

const record: PsychosocialEvaluationRecord = {
  outcome: "not_identified",
  justification: valid.justification,
  listeningMethod: "meeting",
  listeningDescription: null,
  campaignId: null,
  campaignName: null,
  confirmedBy: valid.confirmedBy,
  confirmedOn: valid.confirmedOn,
  recordedBy: "user_1",
  recordedAt: "2026-03-10T12:00:00.000Z",
};

const issuesOf = (input: unknown) => {
  const parsed = psychosocialEvaluationInputSchema.safeParse(input);
  return parsed.success ? [] : parsed.error.issues;
};

describe("psychosocialEvaluationInputSchema", () => {
  it("aceita um registro completo", () => {
    expect(psychosocialEvaluationInputSchema.safeParse(valid).success).toBe(true);
  });

  it("data da confirmação vazia pede a data; formato errado diz que é inválida", () => {
    expect(issuesOf({ ...valid, confirmedOn: "" }).map((i) => i.message)).toEqual([
      "Informe a data da confirmação com os trabalhadores.",
    ]);
    expect(
      issuesOf({ ...valid, confirmedOn: "10/03/2026" }).map((i) => i.message),
    ).toEqual(["Data da confirmação inválida (AAAA-MM-DD)."]);
  });

  it("exige justificativa de pelo menos 20 caracteres, em pt-BR", () => {
    const issues = issuesOf({ ...valid, justification: "curta demais" });
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toEqual(["justification"]);
    expect(issues[0].message).toContain("mínimo de 20 caracteres");
  });

  it("forma de escuta 'campanha' exige a campanha", () => {
    const issues = issuesOf({ ...valid, listeningMethod: "campaign" });
    expect(issues.map((i) => i.path[0])).toEqual(["campaignId"]);
    expect(
      psychosocialEvaluationInputSchema.safeParse({
        ...valid,
        listeningMethod: "campaign",
        campaignId: CAMPAIGN,
      }).success,
    ).toBe(true);
  });

  it("forma de escuta 'outra' exige a descrição", () => {
    const issues = issuesOf({
      ...valid,
      listeningMethod: "other",
      listeningDescription: " ",
    });
    expect(issues.map((i) => i.path[0])).toEqual(["listeningDescription"]);
    expect(
      psychosocialEvaluationInputSchema.safeParse({
        ...valid,
        listeningMethod: "other",
        listeningDescription: "Conversa individual no posto",
      }).success,
    ).toBe(true);
  });

  it("recusa forma de escuta fora da lista e data futura", () => {
    expect(issuesOf({ ...valid, listeningMethod: "telepathy" })[0].path).toEqual([
      "listeningMethod",
    ]);
    const future = issuesOf({ ...valid, confirmedOn: "2999-01-01" });
    expect(future[0].path).toEqual(["confirmedOn"]);
    expect(future[0].message).toContain("não pode ser futura");
  });

  it("recusa autoria vinda do cliente (campos extras)", () => {
    expect(issuesOf({ ...valid, recordedBy: "intruso" })).not.toHaveLength(0);
  });

  it("não afirma que a norma exige uma forma de escuta específica", () => {
    const labels = Object.values(PSYCHOSOCIAL_LISTENING_METHOD_LABELS).join(" ");
    expect(labels).not.toMatch(/obrigat|exige|NR-01/i);
  });
});

describe("psychosocialEvaluationStatus", () => {
  const withPsychosocial = {
    risks: [{ agentType: "physical" }, { agentType: "psychosocial" }],
  };
  const without = { risks: [{ agentType: "physical" }] };

  it("identified quando há risco psicossocial, mesmo com registro", () => {
    expect(psychosocialEvaluationStatus(withPsychosocial, null)).toBe("identified");
    expect(psychosocialEvaluationStatus(withPsychosocial, record)).toBe("identified");
  });

  it("not_identified com registro completo", () => {
    expect(psychosocialEvaluationStatus(without, record)).toBe("not_identified");
  });

  it("missing sem risco e sem registro", () => {
    expect(psychosocialEvaluationStatus(without, null)).toBe("missing");
    expect(psychosocialEvaluationStatus({ risks: [] }, null)).toBe("missing");
  });

  it.each([
    [
      "'outra' sem descrição",
      { listeningMethod: "other" as const, listeningDescription: " " },
    ],
    ["justificativa curta", { justification: "curta" }],
    ["sem quem confirmou", { confirmedBy: " " }],
  ])("registro incompleto vira missing: %s", (_label, patch) => {
    const incomplete = { ...record, ...patch };
    expect(isPsychosocialEvaluationComplete(incomplete)).toBe(false);
    expect(psychosocialEvaluationStatus(without, incomplete)).toBe("missing");
  });

  it("campanha apagada depois do registro não reabre a pendência nem some do documento", () => {
    const orphan = {
      ...record,
      listeningMethod: "campaign" as const,
      campaignId: null,
      campaignName: null,
    };
    expect(psychosocialEvaluationStatus(without, orphan)).toBe("not_identified");
    expect(psychosocialListeningDetail(orphan)).toBe(
      "Campanha psicossocial (campanha removida)",
    );
  });

  it("campanha preenchida e descrição de 'outra' deixam o registro completo", () => {
    expect(
      isPsychosocialEvaluationComplete({
        ...record,
        listeningMethod: "campaign",
        campaignId: CAMPAIGN,
      }),
    ).toBe(true);
    expect(
      isPsychosocialEvaluationComplete({
        ...record,
        listeningMethod: "other",
        listeningDescription: "Roda de conversa",
      }),
    ).toBe(true);
  });
});

describe("rótulos e linha do documento", () => {
  it("rótulo de status para a aba GES", () => {
    expect(psychosocialEvaluationStatusLabel("identified", null)).toBe(
      "Psicossocial: fatores identificados",
    );
    expect(psychosocialEvaluationStatusLabel("not_identified", record)).toBe(
      "Psicossocial: não identificados (confirmado em 10/03/2026)",
    );
    expect(psychosocialEvaluationStatusLabel("missing", null)).toBe(
      "Psicossocial: avaliação pendente",
    );
  });

  it("linha do documento nos três estados", () => {
    expect(psychosocialDocumentLine("identified", null)).toBe(
      "Fatores psicossociais: identificados no inventário",
    );
    expect(psychosocialDocumentLine("missing", null)).toBeNull();
    expect(
      psychosocialDocumentLine("not_identified", {
        ...record,
        justification: "Trabalhadores ouvidos em reunião, sem relato de fatores",
      }),
    ).toBe(
      "Fatores psicossociais: não identificados — escuta: Reunião com os trabalhadores; confirmado por Pessoa Fictícia, técnica de segurança em 10/03/2026. Justificativa: Trabalhadores ouvidos em reunião, sem relato de fatores.",
    );
  });

  it("justificativa que já termina em ponto não sai com dois pontos no documento", () => {
    for (const justification of [
      "Trabalhadores ouvidos em reunião, sem relato de fatores.",
      "Trabalhadores ouvidos em reunião, sem relato de fatores. ",
      "Trabalhadores ouvidos em reunião, sem relato de fatores!",
    ]) {
      const line = psychosocialDocumentLine("not_identified", {
        ...record,
        justification,
      });
      expect(line).not.toMatch(/[.!?]\.$/);
      expect(line).toMatch(/sem relato de fatores[.!]$/);
    }
  });

  it("mostra a campanha ou a descrição entre parênteses", () => {
    const campaign = {
      ...record,
      listeningMethod: "campaign" as const,
      campaignId: CAMPAIGN,
      campaignName: "Clima 2026",
    };
    expect(psychosocialDocumentLine("not_identified", campaign)).toContain(
      "escuta: Campanha psicossocial (Clima 2026);",
    );
    const other = {
      ...record,
      listeningMethod: "other" as const,
      listeningDescription: "Roda de conversa",
    };
    expect(psychosocialDocumentLine("not_identified", other)).toContain(
      "escuta: Outra forma (Roda de conversa);",
    );
  });
});
