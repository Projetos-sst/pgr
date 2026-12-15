import {
  buildNotifications,
  notificationErrorKey,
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

describe("buildNotifications — mesma fonte das Pendências (F8 · P9)", () => {
  it("sem pendências (leitura ok e zero) → lista vazia", () => {
    expect(
      buildNotifications([view("pgr_validity", ok(0)), view("epi_low_stock", ok(0))]),
    ).toEqual([]);
  });

  it("um aviso por provedor com contagem > 0, com a chave do provedor e o destino dele", () => {
    const out = buildNotifications([
      view("pgr_validity", ok(2, 2)),
      view("epi_low_stock", ok(0)),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: "pgr_validity",
      status: "ok",
      severity: "high",
      href: "/pgr",
      count: 2,
      audience: "org",
    });
    expect(out[0].title).toBe("2 PGRs vencidos");
  });

  it("CA de EPI vencido → aviso 'high' com o filtro de vencidos", () => {
    const [n] = buildNotifications([view("epi_ca_validity", ok(4, 4))]);
    expect(n).toMatchObject({ severity: "high", href: "/epi-stock?caStatus=expired" });
  });

  it("falha de leitura vira aviso de erro — nunca some, nunca vira 'nada pendente'", () => {
    const out = buildNotifications([view("controls_overdue", { ok: false })]);
    expect(out).toEqual([
      expect.objectContaining({
        key: notificationErrorKey("controls_overdue"),
        status: "error",
        count: null,
        description: PENDING_ERROR_REASON,
        href: "/pending-items",
      }),
    ]);
  });

  it("avisos de 'Minhas' saem com a aba de origem", () => {
    const [n] = buildNotifications([view("pgr_reviews_assigned", ok(1))]);
    expect(n).toMatchObject({
      audience: "mine",
      title: "1 PGR aguardando o seu parecer",
    });
  });

  it("EPI em uso (devolução sem prazo) deixou de ser aviso", () => {
    const keys = buildNotifications(
      PENDING_PROVIDERS.map((p) => toPendingView(p, ok(1))),
    ).map((n) => n.key);
    expect(keys).not.toContain("epis_pending_return");
  });
});
