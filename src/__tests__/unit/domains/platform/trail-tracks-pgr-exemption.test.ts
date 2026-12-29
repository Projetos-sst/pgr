/**
 * P2-G (auditoria final, 29/12): a Trilha da empresa conhece a dispensa do PGR (NR-01 1.8.4).
 * Com a dispensa em vigor, as etapas do documento PGR "não se aplicam" — não ficam pendentes para
 * sempre nem viram "PGR publicado". O que foi feito de fato continua concluído (a empresa pode
 * manter e emitir o PGR mesmo assim). Leitura da dispensa que falhou: "não verificada". Fictício.
 */
import type { TrailFacts, TrailViewer } from "@/shared/domains/platform/success-trail";
import {
  deriveCompanyTracks,
  PGR_EXEMPT_REASON,
  PGR_EXEMPTION_STEPS,
  type CompanyTrailCounts,
  type TrailTrackView,
} from "@/shared/domains/platform/trail-tracks";

const OWNER: TrailViewer = {
  role: "owner",
  areas: ["safety", "health"],
  isOwner: true,
  linkedMedicoId: null,
  coordinatorOf: [],
};

const A = "aaaaaaaa-0000-0000-0000-000000000001";

/** Inventário pronto (GES, funções, funcionário, risco), ainda sem documento PGR. */
const INVENTORY: Partial<CompanyTrailCounts> = {
  pgrEnabled: 1,
  workUnits: 1,
  ges: 1,
  gesWithRoles: 1,
  employees: 1,
  risks: 1,
};

function pgrTrack(counts: Partial<CompanyTrailCounts>, failed: string[] = []) {
  const f: TrailFacts = { counts, failed, refs: { pgrId: null } };
  return deriveCompanyTracks(f, OWNER, A, { optional: true })[0]!;
}

const status = (track: TrailTrackView, key: string) =>
  track.steps.find((s) => s.key === key)?.status;

describe("Trilha × dispensa do PGR (NR-01 1.8.4)", () => {
  it("sem dispensa: 'Criar o documento PGR' fica a fazer e a trilha não conclui", () => {
    const pgr = pgrTrack({ ...INVENTORY, pgrExemptionDeclared: 0, pgrExempt: 0 });
    expect(status(pgr, "pgr.draft")).toBe("todo");
    expect(status(pgr, "pgr.published")).toBe("blocked");
    expect(pgr.summary?.allDone).toBe(false);
  });

  it("dispensa em vigor: etapas do documento 'não se aplicam', com o motivo; a trilha conclui sem 'publicado'", () => {
    const pgr = pgrTrack({ ...INVENTORY, pgrExemptionDeclared: 1, pgrExempt: 1 });
    for (const key of PGR_EXEMPTION_STEPS) {
      const s = pgr.steps.find((step) => step.key === key)!;
      expect([key, s.status, s.reason, s.cta]).toEqual([
        key,
        "not_applicable",
        PGR_EXEMPT_REASON,
        null,
      ]);
    }
    expect(PGR_EXEMPT_REASON).toMatch(/^Não se aplica: PGR dispensado \(NR-01 1\.8\.4\)/);
    // O inventário (base da própria declaração) continua valendo.
    for (const key of ["pgr.work_unit", "pgr.ges", "pgr.ges_roles", "pgr.risks"])
      expect([key, status(pgr, key)]).toEqual([key, "done"]);
    expect(pgr.next).toBeNull();
    expect(pgr.summary).toMatchObject({ allDone: true, completed: 6, total: 6 });
  });

  it("dispensa só declarada (condições não conferidas ou mudaram): nada se dispensa", () => {
    const pgr = pgrTrack({ ...INVENTORY, pgrExemptionDeclared: 1, pgrExempt: 0 });
    expect(status(pgr, "pgr.draft")).toBe("todo");
    expect(pgr.summary?.allDone).toBe(false);
  });

  it("dispensada, mas a empresa manteve o PGR: o que foi feito continua concluído", () => {
    const pgr = pgrTrack({
      ...INVENTORY,
      pgrs: 1,
      refLinkedGes: 1,
      pgrExemptionDeclared: 1,
      pgrExempt: 1,
    });
    expect(status(pgr, "pgr.draft")).toBe("done");
    expect(status(pgr, "pgr.ges_linked")).toBe("done");
    // Não assinado nem publicado: não conta como pendente, nem como publicado.
    expect(status(pgr, "pgr.signed")).toBe("not_applicable");
    expect(status(pgr, "pgr.published")).toBe("not_applicable");
  });

  it("dispensada e publicada de fato: 'Publicar o PGR' concluída", () => {
    const pgr = pgrTrack({
      ...INVENTORY,
      pgrs: 1,
      refLinkedGes: 1,
      refSigned: 1,
      refPublished: 1,
      pgrExemptionDeclared: 1,
      pgrExempt: 1,
    });
    expect(status(pgr, "pgr.signed")).toBe("done");
    expect(status(pgr, "pgr.published")).toBe("done");
  });

  it("falha na leitura da dispensa: etapas do documento 'não verificadas', nunca dispensadas nem pendentes", () => {
    const pgr = pgrTrack({ ...INVENTORY }, ["pgr_exemption"]);
    for (const key of PGR_EXEMPTION_STEPS)
      expect([key, status(pgr, key)]).toEqual([key, "error"]);
    expect(status(pgr, "pgr.risks")).toBe("done");
    expect(pgr.summary?.allDone).toBe(false);
  });
});
