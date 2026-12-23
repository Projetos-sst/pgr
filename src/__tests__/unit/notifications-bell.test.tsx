import { render, screen, waitFor } from "@testing-library/react";

import { NotificationsBell } from "@/app/(protected)/_ui/notifications-bell";
import { NOTIFICATIONS_READ_KEY } from "@/app/(protected)/notifications/_components/use-read-notifications";
import { getNotificationsBadgeAction } from "@/shared/server/actions/platform/notifications";

jest.mock("@/shared/server/actions/platform/notifications", () => ({
  getNotificationsBadgeAction: jest.fn(),
}));

const badge = jest.mocked(getNotificationsBadgeAction);

describe("Sino de notificações (F8 · P9)", () => {
  beforeEach(() => {
    badge.mockReset();
    localStorage.clear();
  });

  it("mostra os avisos não lidos, a partir das chaves dos provedores", async () => {
    localStorage.setItem(NOTIFICATIONS_READ_KEY, JSON.stringify(["epis_low_stock"]));
    badge.mockResolvedValue({
      ok: true,
      data: {
        keys: ["pgrs_expired", "epis_low_stock", "controls_overdue"],
        failed: false,
      },
    });
    render(<NotificationsBell />);
    expect(await screen.findByTestId("notifications-bell-count")).toHaveTextContent("2");
  });

  it("sem nada pendente (leitura ok) → sem número", async () => {
    badge.mockResolvedValue({ ok: true, data: { keys: [], failed: false } });
    render(<NotificationsBell />);
    await waitFor(() => expect(badge).toHaveBeenCalled());
    expect(screen.queryByTestId("notifications-bell-count")).toBeNull();
    expect(screen.queryByTestId("notifications-bell-error")).toBeNull();
  });

  it.each([
    ["leitura que falhou", { ok: true, data: { keys: [], failed: true } }],
    ["Action com erro", { ok: false, error: { code: "UNKNOWN", message: "falha" } }],
  ] as const)("%s → '!' com o motivo, nunca 'sem avisos'", async (_label, result) => {
    badge.mockResolvedValue(result as never);
    render(<NotificationsBell />);
    expect(await screen.findByTestId("notifications-bell-error")).toHaveTextContent("!");
    expect(screen.getByRole("link")).toHaveAttribute(
      "title",
      expect.stringContaining("não foi possível verificar"),
    );
  });

  it("Action que lança → '!'", async () => {
    badge.mockRejectedValue(new Error("rede"));
    render(<NotificationsBell />);
    expect(await screen.findByTestId("notifications-bell-error")).toBeInTheDocument();
  });
});
