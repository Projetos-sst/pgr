const mockRouter = { refresh: jest.fn(), push: jest.fn() };

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  createGesAction: jest.fn(),
  updateGesAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(),
}));

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Button } from "@/app/(protected)/_ui/button";
import type { Ges } from "@/shared/domains/pgr/ges";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";

import {
  GES_DIRTY_HINT,
  GesEditDirtyProvider,
  GesFormWithDirty,
  useGesEditDirty,
} from "../ges-edit-dirty";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const WORK_UNIT_ID = "22222222-2222-4222-8222-222222222222";

const GES: Ges = {
  id: "33333333-3333-4333-8333-333333333333",
  orgId: "org-fake",
  companyId: COMPANY_ID,
  workUnitId: WORK_UNIT_ID,
  name: "Soldagem Fictícia",
  processDescription: null,
  constructionType: null,
  ceilingHeight: null,
  floor: null,
  roof: null,
  lighting: null,
  ventilation: null,
  otherCharacteristics: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  deletedAt: null,
  deletedBy: null,
  previousVersionId: null,
  lineageId: null,
  versionNumber: 1,
  exposedWorkersInformed: null,
  exposedWorkersReason: null,
  exposedWorkersInformedBy: null,
  exposedWorkersInformedAt: null,
};

const COMPANIES = [
  {
    id: COMPANY_ID,
    razaoSocial: "Alfa Fictícia Ltda",
    zipCode: null,
    street: null,
    number: null,
    complement: null,
    district: null,
    city: null,
    state: null,
  },
];

function DirtyProbe() {
  const { dirty, setDirty } = useGesEditDirty();
  return (
    <>
      <p>{dirty ? "dirty:true" : "dirty:false"}</p>
      <Button label="marcar" onClick={() => setDirty(true)} />
    </>
  );
}

beforeEach(() => {
  jest.mocked(searchWorkUnitOptionsAction).mockResolvedValue({
    ok: true,
    data: { items: [{ value: WORK_UNIT_ID, label: "Obra Fictícia" }], hasMore: false },
  });
});

describe("useGesEditDirty", () => {
  it("fora do provider devolve dirty falso e setDirty sem efeito, sem quebrar", async () => {
    const user = userEvent.setup();
    render(<DirtyProbe />);

    expect(screen.getByText("dirty:false")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "marcar" }));
    expect(screen.getByText("dirty:false")).toBeInTheDocument();
  });

  it("dentro do provider lê e altera o estado compartilhado", async () => {
    const user = userEvent.setup();
    render(
      <GesEditDirtyProvider>
        <DirtyProbe />
      </GesEditDirtyProvider>,
    );

    await user.click(screen.getByRole("button", { name: "marcar" }));
    expect(screen.getByText("dirty:true")).toBeInTheDocument();
  });
});

describe("GesFormWithDirty", () => {
  it("alterar o formulário marca o provider como sujo, e voltar ao salvo limpa", async () => {
    const user = userEvent.setup();
    await act(async () => {
      render(
        <GesEditDirtyProvider>
          <DirtyProbe />
          <GesFormWithDirty companies={COMPANIES} ges={GES} />
        </GesEditDirtyProvider>,
      );
    });

    const name = screen.getByLabelText(/^Nome do GES/);
    await user.type(name, "x");
    expect(screen.getByText("dirty:true")).toBeInTheDocument();

    await user.type(name, "{backspace}");
    expect(screen.getByText("dirty:false")).toBeInTheDocument();
  });
});

describe("GES_DIRTY_HINT", () => {
  it("é o texto de orientação para salvar antes de usar a IA", () => {
    expect(GES_DIRTY_HINT).toBe(
      "Salve as alterações do GES para a IA usar o texto novo.",
    );
  });
});
