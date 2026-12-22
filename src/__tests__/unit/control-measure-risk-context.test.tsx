import { render, screen } from "@testing-library/react";

import { RiskContext } from "@/app/(protected)/risks/[id]/control-measures/_components/risk-context";
import type { Risk } from "@/shared/db/schema/risks";

const LONG_WORD = "Eletricidadesemquebradepalavraparatestarolimitedacolunadatabela";

const risk: Risk = {
  id: "risk-1",
  orgId: "org-a",
  gesId: "ges-1",
  agentType: "accident",
  hazard: LONG_WORD,
  description: "Choque elétrico",
  sources: "Quadro de distribuição",
  propagation: null,
  exposureTime: null,
  possibleInjuries: "Queimadura",
  noxiousAgentCode: null,
  measurementUnit: null,
  concentrationIntensity: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  deletedAt: null,
  deletedBy: null,
};

describe("contexto do risco na tela de medida", () => {
  it("quebra palavra longa dentro do quadro em vez de empurrar a página no celular", () => {
    render(<RiskContext risk={risk} assessment={null} />);
    expect(screen.getByText(LONG_WORD)).toHaveClass("wrap-anywhere");
  });
});
