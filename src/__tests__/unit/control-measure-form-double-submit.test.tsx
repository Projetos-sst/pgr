import { act, fireEvent, render } from "@testing-library/react";

import { ControlMeasureForm } from "@/app/(protected)/risks/[id]/control-measures/_components/control-measure-form";
import { createControlMeasureAction } from "@/shared/server/actions/pgr/control-measures";
import type { ControlMeasure } from "@/shared/domains/pgr/control-measure";
import type { ActionResult } from "@/shared/server/result";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  searchEmployeeOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-control-measures", () => ({
  fillControlMeasureAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  createControlMeasureAction: jest.fn(),
  updateControlMeasureAction: jest.fn(),
}));

const RISK_ID = "r0000000-0000-4000-8000-000000000001";

describe("formulário de medida de controle — envio duplo", () => {
  it("dois envios seguidos criam uma medida só", async () => {
    let resolveCreate: (value: ActionResult<ControlMeasure>) => void = () => {};
    jest.mocked(createControlMeasureAction).mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve;
      }),
    );
    const { container } = render(
      <ControlMeasureForm riskId={RISK_ID} initial={{ applicable: false }} />,
    );
    const form = container.querySelector("form");
    if (!form) throw new Error("formulário não encontrado");

    await act(async () => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });

    expect(createControlMeasureAction).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCreate({
        ok: false,
        error: { code: "FORBIDDEN", message: "Sem permissão." },
      });
    });
  });

  it("depois de um erro o formulário pode ser enviado de novo", async () => {
    jest.mocked(createControlMeasureAction).mockClear();
    jest.mocked(createControlMeasureAction).mockResolvedValueOnce({
      ok: false,
      error: { code: "FORBIDDEN", message: "Sem permissão." },
    });
    const { container } = render(
      <ControlMeasureForm riskId={RISK_ID} initial={{ applicable: false }} />,
    );
    const form = container.querySelector("form");
    if (!form) throw new Error("formulário não encontrado");

    await act(async () => {
      fireEvent.submit(form);
    });
    await act(async () => {
      fireEvent.submit(form);
    });

    expect(createControlMeasureAction).toHaveBeenCalledTimes(2);
  });
});
