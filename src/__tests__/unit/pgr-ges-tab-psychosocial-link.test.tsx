import { render, screen } from "@testing-library/react";

import type {
  ConsolidatedGes,
  ConsolidatedRisk,
} from "@/shared/domains/pgr/pgr-consolidated";
import type { PsychosocialEvaluationRecord } from "@/shared/domains/pgr/psychosocial-evaluation";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  usePathname: () => "/pgr/x",
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
  removeGesFromPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  searchGesOptionsAction: jest.fn(),
}));

import { PsychosocialStatusLink } from "@/app/(protected)/pgr/[id]/_components/pgr-ges-tab";

const HREF = "/pgr/p/ges/g/psychosocial";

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
  recordedAt: "2026-03-10T12:00:00.000Z",
};

const psychosocialRisk = {
  id: "risk-psy",
  agentType: "psychosocial",
  description: "Ritmo de trabalho",
  hazard: "Pressão por prazo",
  sources: "Metas",
  propagation: null,
  exposureTime: "eventual",
  possibleInjuries: "Estresse",
  noxiousAgentCode: null,
  measurementUnit: null,
  concentrationIntensity: null,
  riskLevel: 4,
  result: "trivial",
  assessment: null,
  measures: [],
  planCoverage: "no_measure",
  epis: [],
} satisfies ConsolidatedRisk;

const pending: ConsolidatedGes = { id: "g", name: "GES Fictício", risks: [] };
const identified: ConsolidatedGes = { ...pending, risks: [psychosocialRisk] };
const notIdentified: ConsolidatedGes = { ...pending, psychosocialEvaluation: record };

function linkText(group: ConsolidatedGes, readOnly: boolean) {
  render(<PsychosocialStatusLink group={group} href={HREF} readOnly={readOnly} />);
  return screen.getByRole("link").textContent;
}

describe("status psicossocial na aba GES", () => {
  it("GES pendente convida a avaliar", () => {
    expect(linkText(pending, false)).toBe("Avaliar fatores psicossociais");
    expect(screen.getByText("Psicossocial: avaliação pendente")).toBeInTheDocument();
  });

  it("GES com risco psicossocial leva aos riscos", () => {
    expect(linkText(identified, false)).toBe("Ver riscos psicossociais");
  });

  it("GES com registro de não identificados leva à avaliação", () => {
    expect(linkText(notIdentified, false)).toBe("Ver avaliação");
  });

  it("PGR assinado nunca convida a avaliar, mesmo com o GES pendente", () => {
    expect(linkText(pending, true)).toBe("Ver avaliação");
  });
});
