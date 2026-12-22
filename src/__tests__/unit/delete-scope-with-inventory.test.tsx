import { fireEvent, render, screen, within } from "@testing-library/react";

import { DeleteCompany } from "@/app/(protected)/companies/_components/delete-company";
import { DeleteWorkUnit } from "@/app/(protected)/work-units/_components/delete-work-unit";
import { SCOPE_WITH_INVENTORY_MESSAGE } from "@/shared/domains/pgr/ges";
import { getCompanyDependentsAction } from "@/shared/server/actions/pgr/companies";
import { getWorkUnitDependentsAction } from "@/shared/server/actions/pgr/work-units";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  deleteCompanyAction: jest.fn(),
  getCompanyDependentsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  deleteWorkUnitAction: jest.fn(),
  getWorkUnitDependentsAction: jest.fn(),
}));

const ID = "22222222-2222-4222-8222-222222222222";

async function openDialog(name: RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.findByRole("dialog");
}

describe("excluir empresa ou unidade com GES no inventário", () => {
  it("unidade com GES: avisa que o inventário fica guardado e não oferece confirmar", async () => {
    jest.mocked(getWorkUnitDependentsAction).mockResolvedValue({
      ok: true,
      data: { ges: 2, immunizationRecords: 0, healthRecordsMayBeHidden: 0 },
    });
    render(<DeleteWorkUnit id={ID} />);

    const dialog = await openDialog(/Excluir/);

    expect(
      await within(dialog).findByText(SCOPE_WITH_INVENTORY_MESSAGE),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/em cascata/)).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Confirmar exclusão" }),
    ).not.toBeInTheDocument();
  });

  it("empresa com GES: avisa que o inventário fica guardado e não oferece confirmar", async () => {
    jest.mocked(getCompanyDependentsAction).mockResolvedValue({
      ok: true,
      data: { workUnits: 1, ges: 1, jobRoles: 0, employees: 0, serviceOrders: 0 },
    });
    render(<DeleteCompany id={ID} />);

    const dialog = await openDialog(/Excluir/);

    expect(
      await within(dialog).findByText(SCOPE_WITH_INVENTORY_MESSAGE),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/em cascata/)).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Confirmar exclusão" }),
    ).not.toBeInTheDocument();
  });

  it("unidade sem GES continua com a exclusão normal", async () => {
    jest.mocked(getWorkUnitDependentsAction).mockResolvedValue({
      ok: true,
      data: { ges: 0, immunizationRecords: 0, healthRecordsMayBeHidden: 0 },
    });
    render(<DeleteWorkUnit id={ID} />);

    const dialog = await openDialog(/Excluir/);

    expect(
      await within(dialog).findByRole("button", { name: "Confirmar exclusão" }),
    ).toBeInTheDocument();
  });
});
