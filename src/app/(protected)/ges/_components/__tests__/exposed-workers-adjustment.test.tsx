const mockRouter = { refresh: jest.fn(), push: jest.fn() };

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  setGesExposedWorkersAction: jest.fn(),
  clearGesExposedWorkersAction: jest.fn(),
}));

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { GesExposedWorkersDto } from "@/shared/domains/pgr/exposed-workers";
import {
  clearGesExposedWorkersAction,
  setGesExposedWorkersAction,
} from "@/shared/server/actions/pgr/ges";

import { ExposedWorkersAdjustment } from "../exposed-workers-adjustment";

const GES_ID = "33333333-3333-4333-8333-333333333333";

const PLAIN: GesExposedWorkersDto = {
  computed: 3,
  informed: null,
  effective: 3,
  adjusted: false,
  reason: null,
  informedBy: null,
  informedAt: null,
};

const ADJUSTED: GesExposedWorkersDto = {
  computed: 3,
  informed: 12,
  effective: 12,
  adjusted: true,
  reason: "Turnos alternados e terceiros",
  informedBy: "user_fake",
  informedAt: new Date("2026-03-01T12:00:00Z"),
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe("ExposedWorkersAdjustment", () => {
  it("sem ajuste mostra o calculado, sem selo e sem voltar ao calculado", () => {
    render(<ExposedWorkersAdjustment gesId={GES_ID} adjustment={PLAIN} />);

    expect(screen.queryByText("Ajustado")).toBeNull();
    expect(screen.queryByRole("button", { name: "Voltar ao calculado" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ajustar número" })).toBeInTheDocument();
  });

  it("com ajuste mostra selo, justificativa e quem", () => {
    render(<ExposedWorkersAdjustment gesId={GES_ID} adjustment={ADJUSTED} />);

    expect(screen.getByText("Ajustado")).toBeInTheDocument();
    expect(screen.getByText(/Turnos alternados e terceiros/)).toBeInTheDocument();
    expect(screen.getByText(/Por user_fake/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Voltar ao calculado" }),
    ).toBeInTheDocument();
  });

  it("o diálogo envia valor e justificativa à ação", async () => {
    const user = userEvent.setup();
    jest.mocked(setGesExposedWorkersAction).mockResolvedValue({ ok: true, data: ADJUSTED });
    render(<ExposedWorkersAdjustment gesId={GES_ID} adjustment={PLAIN} />);

    await user.click(screen.getByRole("button", { name: "Ajustar número" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    const value = screen.getByLabelText(/Número de expostos/, { selector: "input" });
    await user.clear(value);
    await user.type(value, "12");
    await user.type(screen.getByLabelText(/Justificativa/), "Turnos alternados");
    await user.click(screen.getByRole("button", { name: "Salvar ajuste" }));

    await waitFor(() =>
      expect(setGesExposedWorkersAction).toHaveBeenCalledWith(GES_ID, {
        informed: "12",
        reason: "Turnos alternados",
      }),
    );
    await waitFor(() => expect(mockRouter.refresh).toHaveBeenCalled());
  });

  it("mostra o erro da ação dentro do diálogo", async () => {
    const user = userEvent.setup();
    jest.mocked(setGesExposedWorkersAction).mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION", message: "Justificativa deve ter ao menos 10 caracteres" },
    });
    render(<ExposedWorkersAdjustment gesId={GES_ID} adjustment={PLAIN} />);

    await user.click(screen.getByRole("button", { name: "Ajustar número" }));
    await user.click(screen.getByRole("button", { name: "Salvar ajuste" }));

    expect(await screen.findByText(/ao menos 10 caracteres/)).toBeInTheDocument();
    expect(mockRouter.refresh).not.toHaveBeenCalled();
  });

  it("voltar ao calculado chama a ação e atualiza a tela", async () => {
    const user = userEvent.setup();
    jest.mocked(clearGesExposedWorkersAction).mockResolvedValue({ ok: true, data: PLAIN });
    render(<ExposedWorkersAdjustment gesId={GES_ID} adjustment={ADJUSTED} />);

    await user.click(screen.getByRole("button", { name: "Voltar ao calculado" }));

    await waitFor(() =>
      expect(clearGesExposedWorkersAction).toHaveBeenCalledWith(GES_ID),
    );
    await waitFor(() => expect(mockRouter.refresh).toHaveBeenCalled());
  });
});
