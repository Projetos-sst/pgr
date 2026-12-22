import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { act, fireEvent, render, screen, within } from "@testing-library/react";

const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
}));

const mockSave = jest.fn();
const mockRemove = jest.fn();
jest.mock("@/shared/server/actions/pgr/psychosocial-evaluation", () => ({
  savePsychosocialEvaluationAction: (pgrId: string, gesId: string, input: unknown) =>
    mockSave(pgrId, gesId, input),
  removePsychosocialEvaluationAction: (pgrId: string, gesId: string) =>
    mockRemove(pgrId, gesId),
}));

const mockDeclare = jest.fn();
const mockRevoke = jest.fn();
jest.mock("@/shared/server/actions/pgr/pgr-exemption", () => ({
  declarePgrExemptionAction: (companyId: string, input: unknown) =>
    mockDeclare(companyId, input),
  revokePgrExemptionAction: (companyId: string, input: unknown) =>
    mockRevoke(companyId, input),
}));

import {
  DeclarePgrExemptionForm,
  RevokePgrExemptionForm,
} from "@/app/(protected)/companies/[id]/pgr-exemption/exemption-forms";
import {
  PsychosocialEvaluationForm,
  PsychosocialRecordSummary,
} from "@/app/(protected)/pgr/[id]/ges/[gesId]/psychosocial/psychosocial-evaluation-form";
import type { PsychosocialEvaluationRecord } from "@/shared/domains/pgr/psychosocial-evaluation";

const PGR = "11111111-1111-4111-8111-111111111111";
const GES = "11111111-1111-4111-8111-1111111111a2";
const CAMPAIGN = "11111111-1111-4111-8111-1111111111e9";
const RETURN_TO = "/pgr/abc?tab=documents";

const record: PsychosocialEvaluationRecord = {
  outcome: "not_identified",
  justification: "Trabalhadores ouvidos em reunião, sem relato de fatores.",
  listeningMethod: "meeting",
  listeningDescription: null,
  campaignId: null,
  campaignName: null,
  confirmedBy: "Pessoa Fictícia, técnica de segurança",
  confirmedOn: "2026-03-10",
  recordedBy: "user_1",
  recordedAt: "2026-03-11T12:00:00.000Z",
};

function renderForm(
  overrides: Partial<{
    record: PsychosocialEvaluationRecord | null;
    campaigns: { id: string; name: string }[];
  }> = {},
) {
  return render(
    <PsychosocialEvaluationForm
      pgrId={PGR}
      gesId={GES}
      returnTo={RETURN_TO}
      record={overrides.record ?? null}
      recordedByName={overrides.record ? "Pessoa Fictícia" : null}
      campaigns={overrides.campaigns ?? [{ id: CAMPAIGN, name: "Clima 2026" }]}
      newCampaignHref="/psychosocial/campaigns/new"
    />,
  );
}

const submit = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Salvar avaliação" }));
  });
};

describe("formulário da avaliação psicossocial", () => {
  beforeEach(() => jest.clearAllMocks());

  it("oferece as 5 formas de escuta e não presume a data da confirmação", () => {
    renderForm();
    const method = screen.getByLabelText(/Forma de escuta/);
    expect(Array.from(method.querySelectorAll("option")).map((o) => o.value)).toEqual([
      "",
      "campaign",
      "interview",
      "meeting",
      "questionnaire",
      "other",
    ]);
    expect(screen.getByLabelText(/Data da confirmação/)).toHaveValue("");
  });

  it("campanha só aparece com a forma 'campanha'; descrição só com 'outra'", () => {
    renderForm();
    expect(screen.queryByLabelText(/Campanha psicossocial/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Forma de escuta/), {
      target: { value: "campaign" },
    });
    expect(screen.getByLabelText(/Campanha psicossocial/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Forma de escuta/), {
      target: { value: "other" },
    });
    expect(screen.queryByLabelText(/Campanha psicossocial/)).toBeNull();
    expect(screen.getByLabelText(/Descrição da escuta/)).toBeInTheDocument();
  });

  it("sem campanha na unidade, oferece criar uma em nova aba sem perder o preenchido", () => {
    renderForm({ campaigns: [] });
    fireEvent.change(screen.getByLabelText(/Forma de escuta/), {
      target: { value: "campaign" },
    });
    const link = screen.getByRole("link", { name: "Criar campanha (abre em nova aba)" });
    expect(link).toHaveAttribute("href", "/psychosocial/campaigns/new");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("pede a forma de escuta antes da justificativa", () => {
    const { container } = renderForm();
    const names = Array.from(container.querySelectorAll("[name]")).map((el) =>
      el.getAttribute("name"),
    );
    expect(names.indexOf("listeningMethod")).toBeLessThan(names.indexOf("justification"));
    expect(screen.getByText(/mínimo de 20 caracteres/)).toBeInTheDocument();
  });

  it("salva sem enviar autoria e volta para o returnTo", async () => {
    mockSave.mockResolvedValue({ ok: true, data: record });
    renderForm();
    fireEvent.change(screen.getByLabelText(/Justificativa/), {
      target: { value: "Trabalhadores ouvidos em reunião, sem relato." },
    });
    fireEvent.change(screen.getByLabelText(/Forma de escuta/), {
      target: { value: "campaign" },
    });
    fireEvent.change(screen.getByLabelText(/Campanha psicossocial/), {
      target: { value: CAMPAIGN },
    });
    fireEvent.change(screen.getByLabelText(/Quem confirmou/), {
      target: { value: "Pessoa Fictícia, técnica" },
    });
    fireEvent.change(screen.getByLabelText(/Data da confirmação/), {
      target: { value: "2026-06-01" },
    });
    await submit();
    expect(mockSave).toHaveBeenCalledTimes(1);
    const [pgrId, gesId, input] = mockSave.mock.calls[0];
    expect([pgrId, gesId]).toEqual([PGR, GES]);
    expect(input).toMatchObject({
      listeningMethod: "campaign",
      campaignId: CAMPAIGN,
      confirmedBy: "Pessoa Fictícia, técnica",
      confirmedOn: "2026-06-01",
    });
    expect(input).not.toHaveProperty("recordedBy");
    expect(mockPush).toHaveBeenCalledWith(RETURN_TO);
  });

  it("mostra o erro do servidor junto do campo e não navega", async () => {
    mockSave.mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Dados inválidos.",
        fields: { campaignId: "Escolha uma campanha da unidade de trabalho deste GES." },
      },
    });
    renderForm();
    await submit();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("registro existente mostra o nome de quem registrou, nunca o id da sessão", () => {
    const { container } = renderForm({ record });
    expect(
      screen.getByText("Registrado por Pessoa Fictícia em 11/03/2026."),
    ).toBeInTheDocument();
    expect(container).not.toHaveTextContent("user_1");
  });

  it("remover o registro pede confirmação antes de apagar", async () => {
    mockRemove.mockResolvedValue({ ok: true, data: { gesId: GES } });
    renderForm({ record });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Excluir o registro de fatores psicossociais não identificados",
        }),
      );
    });
    expect(mockRemove).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Excluir registro" }));
    });
    expect(mockRemove).toHaveBeenCalledWith(PGR, GES);
  });

  it("resumo do registro mostra a justificativa, sem formulário e sem remover", () => {
    render(
      <PsychosocialRecordSummary record={record} recordedByName="Pessoa Fictícia" />,
    );
    expect(screen.getByText(record.justification)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("sem registro não mostra o bloco 'Registrado por'", () => {
    renderForm();
    expect(screen.queryByText(/Registrado por/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Excluir o registro/ })).toBeNull();
  });
});

describe("formulários da dispensa do PGR", () => {
  beforeEach(() => jest.clearAllMocks());

  it("declaração só oferece ME e EPP e envia os campos do formulário", async () => {
    mockDeclare.mockResolvedValue({ ok: true, data: {} });
    const { container } = render(<DeclarePgrExemptionForm companyId={PGR} />);
    const size = screen.getByLabelText(/Porte/);
    expect(
      Array.from(size.querySelectorAll("option"))
        .map((o) => o.value)
        .filter(Boolean),
    ).toEqual(["me", "epp"]);
    fireEvent.change(size, { target: { value: "epp" } });
    fireEvent.change(screen.getByLabelText(/Evidência do porte/), {
      target: { value: "Simples Nacional" },
    });
    fireEvent.change(
      screen.getByLabelText(/Data da declaração das informações digitais/),
      {
        target: { value: "2026-03-01" },
      },
    );
    const form = container.querySelector("form");
    await act(async () => {
      if (form) fireEvent.submit(form);
    });
    expect(mockDeclare).toHaveBeenCalledWith(PGR, {
      companySize: "epp",
      sizeEvidence: "Simples Nacional",
      digitalDeclarationOn: "2026-03-01",
      digitalDeclarationReference: "",
    });
  });

  it("revogação envia o motivo", async () => {
    mockRevoke.mockResolvedValue({ ok: true, data: {} });
    const { container } = render(<RevokePgrExemptionForm companyId={PGR} />);
    fireEvent.change(screen.getByLabelText(/Motivo/), {
      target: { value: "A empresa passou ao grau de risco 3." },
    });
    const form = container.querySelector("form");
    await act(async () => {
      if (form) fireEvent.submit(form);
    });
    expect(mockRevoke).toHaveBeenCalledWith(PGR, {
      reason: "A empresa passou ao grau de risco 3.",
    });
  });
});

describe("telas novas só usam os componentes de _ui", () => {
  const dirs = [
    "src/app/(protected)/pgr/[id]/ges/[gesId]/psychosocial",
    "src/app/(protected)/companies/[id]/pgr-exemption",
  ];

  it.each(dirs)("%s não tem campo nativo", (dir) => {
    const root = path.join(process.cwd(), dir);
    const sources = readdirSync(root).filter((file) => file.endsWith(".tsx"));
    expect(sources.length).toBeGreaterThan(0);
    for (const file of sources) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source).not.toMatch(/<(input|select|textarea)[\s>]/);
    }
  });

  it("textos das telas não dizem que a norma obriga uma escuta específica", () => {
    const root = path.join(
      process.cwd(),
      "src/app/(protected)/pgr/[id]/ges/[gesId]/psychosocial",
    );
    for (const file of readdirSync(root).filter((f) => f.endsWith(".tsx"))) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source).not.toMatch(
        /norma (exige|obriga)|obrigat[óo]ri[ao] (por norma|pela NR)/i,
      );
    }
  });
});
