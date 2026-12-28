import {
  buildNotifications,
  notificationErrorKey,
  notificationKeysFromExistence,
} from "@/shared/domains/platform/notifications";
import {
  PENDING_ERROR_REASON,
  PENDING_PROVIDERS,
  toPendingView,
  type PendingProviderKey,
  type PendingRead,
} from "@/shared/domains/platform/pending-providers";

const view = (key: PendingProviderKey, read: PendingRead) =>
  toPendingView(PENDING_PROVIDERS.find((p) => p.key === key)!, read);
const ok = (count: number, overdue = 0): PendingRead => ({
  ok: true,
  value: { count, overdue },
});
const byKey = (list: ReturnType<typeof buildNotifications>) =>
  Object.fromEntries(list.map((n) => [n.key, n]));

describe("buildNotifications — mesma fonte das Pendências (F8 · P9)", () => {
  it("sem pendências (leitura ok e zero) → lista vazia", () => {
    expect(
      buildNotifications([view("pgr_validity", ok(0)), view("epi_low_stock", ok(0))]),
    ).toEqual([]);
  });

  // Revisão P2-1: a REST só ganha campos — as chaves, títulos, destinos e gravidades de antes
  // continuam onde a semântica existe; vencido e a vencer seguem como avisos separados.
  it("chaves antigas preservadas quando há dado, com vencido e a vencer separados", () => {
    const n = byKey(
      buildNotifications([
        view("pgr_validity", ok(3, 2)),
        view("controls_overdue", ok(2, 2)),
        view("trainings_validity", ok(5, 2)),
        view("epi_low_stock", ok(1)),
        view("epi_ca_validity", ok(3, 1)),
      ]),
    );
    expect(n.pgrs_expired).toMatchObject({
      type: "pgrs_expired",
      title: "2 PGR(s) vencido(s)",
      description: "Documentos de PGR com validade expirada.",
      href: "/pgr",
      severity: "high",
      count: 2,
      providerKey: "pgr_validity",
    });
    expect(n.controls_overdue).toMatchObject({
      title: "2 plano(s) de ação em atraso",
      href: "/risks",
      severity: "high",
    });
    expect(n.trainings_expired).toMatchObject({
      title: "2 treinamento(s) vencido(s)",
      severity: "high",
      href: "/training-expiry",
    });
    expect(n.trainings_due_soon).toMatchObject({
      title: "3 treinamento(s) a vencer",
      severity: "medium",
      count: 3,
    });
    expect(n.epis_low_stock).toMatchObject({
      title: "1 EPI(s) abaixo do mínimo",
      href: "/epi-stock",
      severity: "medium",
    });
    expect(n.epis_ca_expired).toMatchObject({
      title: "1 EPI(s) com CA vencido",
      href: "/epi-stock?caStatus=expired",
      severity: "high",
    });
    expect(n.epis_ca_due_soon).toMatchObject({
      title: "2 EPI(s) com CA a vencer",
      href: "/epi-stock",
      severity: "medium",
    });
    // PGR a vencer não existia: entra com chave nova, sem mudar a do vencido.
    expect(n.pgrs_due_soon).toMatchObject({ severity: "medium", count: 1 });
  });

  it("só vencido → só o aviso de vencido; só a vencer → só o de a vencer", () => {
    const keys = buildNotifications([
      view("trainings_validity", ok(2, 2)),
      view("epi_ca_validity", ok(2, 0)),
    ]).map((n) => n.key);
    expect(keys.sort()).toEqual(["epis_ca_due_soon", "trainings_expired"]);
  });

  it("falha de leitura vira aviso de erro — nunca some, nunca vira 'nada pendente'", () => {
    const out = buildNotifications([view("controls_overdue", { ok: false })]);
    expect(out).toEqual([
      expect.objectContaining({
        key: notificationErrorKey("controls_overdue"),
        providerKey: "controls_overdue",
        status: "error",
        count: null,
        description: PENDING_ERROR_REASON,
        href: "/pending-items",
      }),
    ]);
  });

  it("avisos de 'Minhas' saem com a aba de origem e a chave do provedor", () => {
    const [n] = buildNotifications([view("pgr_reviews_assigned", ok(1))]);
    expect(n).toMatchObject({
      key: "pgr_reviews_assigned",
      audience: "mine",
      title: "1 PGR aguardando o seu parecer",
    });
  });

  it("EPI em uso (devolução sem prazo) deixou de ser aviso (mudança explícita)", () => {
    const keys = buildNotifications(
      PENDING_PROVIDERS.map((p) => toPendingView(p, ok(1))),
    ).map((n) => n.key);
    expect(keys).not.toContain("epis_pending_return");
  });

  it("o sino chega às MESMAS chaves a partir da existência (vencido × a vencer)", () => {
    expect(
      notificationKeysFromExistence("trainings_validity", {
        overdue: true,
        notOverdue: false,
      }),
    ).toEqual(["trainings_expired"]);
    expect(
      notificationKeysFromExistence("epi_ca_validity", {
        overdue: true,
        notOverdue: true,
      }),
    ).toEqual(["epis_ca_expired", "epis_ca_due_soon"]);
    expect(
      notificationKeysFromExistence("epi_low_stock", {
        overdue: false,
        notOverdue: true,
      }),
    ).toEqual(["epis_low_stock"]);
    expect(
      notificationKeysFromExistence("pgr_validity", {
        overdue: false,
        notOverdue: false,
      }),
    ).toEqual([]);
    // Para cada combinação, as chaves do sino = as dos avisos montados com a contagem.
    for (const p of PENDING_PROVIDERS) {
      for (const [count, overdue] of [
        [2, 1],
        [2, 2],
        [2, 0],
      ]) {
        const fromCounts = buildNotifications([toPendingView(p, ok(count, overdue))]).map(
          (n) => n.key,
        );
        const fromExists = notificationKeysFromExistence(p.key, {
          overdue: overdue > 0,
          notOverdue: count - overdue > 0,
        });
        expect(fromExists.sort()).toEqual(fromCounts.sort());
      }
    }
  });

  it("M4: um aviso por provedor da Medicina, com o destino e a gravidade do provedor", () => {
    const list = buildNotifications([
      toPendingView(PENDING_PROVIDERS.find((p) => p.key === "immunization_pending")!, {
        ok: true,
        value: { count: 2, overdue: 1, focus: "c1" },
      }),
      view("cat_notices_pending", ok(3)),
      view("custody_transfers_pending", ok(0)),
    ]);
    const n = byKey(list);
    expect(Object.keys(n)).toEqual(["immunization_pending", "cat_notices_pending"]);
    expect(n.immunization_pending).toMatchObject({
      title: "2 GES com imunização pendente, 1 com reforço atrasado",
      href: "/companies/c1/immunization",
      severity: "high",
      count: 2,
      providerKey: "immunization_pending",
    });
    expect(n.cat_notices_pending).toMatchObject({
      title: "3 indicações de CAT sem desfecho",
      href: "/medicine",
      severity: "medium",
    });
    expect(
      notificationKeysFromExistence("risk_change_exams_pending", {
        overdue: true,
        notOverdue: false,
      }),
    ).toEqual(["risk_change_exams_pending"]);
    expect(
      notificationKeysFromExistence("medical_communications_open", {
        overdue: false,
        notOverdue: false,
      }),
    ).toEqual([]);
  });
});
