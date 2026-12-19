import { render, screen } from "@testing-library/react";

import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { AI_RISK_ASSESSMENT_FILL_KIND } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import type { AiQuotaEstimate } from "@/shared/domains/pgr/risk-analysis-queue";

import { QuotaNotice } from "../quota-notice";

const FIRST_SENTENCE =
  "Analisar os riscos deste GES usa até 3 análises e 4 sugestões de medidas da IA pgr-e.";

function quota(
  analysis: Partial<AiQuotaEstimate[0]>,
  measures: Partial<AiQuotaEstimate[1]>,
): AiQuotaEstimate {
  return [
    {
      kind: AI_RISK_ASSESSMENT_FILL_KIND,
      needed: 3,
      remaining: 10,
      enough: true,
      ...analysis,
    },
    {
      kind: AI_CONTROL_MEASURE_KIND,
      needed: 4,
      remaining: 10,
      enough: true,
      ...measures,
    },
  ];
}

describe("QuotaNotice", () => {
  it("free com cota suficiente mostra o saldo e o aviso de novo pedido", () => {
    render(<QuotaNotice quota={quota({}, {})} />);

    expect(screen.getByText(FIRST_SENTENCE)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Restam 10 análises e 10 sugestões de medidas da IA pgr-e no mês.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Pedir de novo também conta.")).toBeInTheDocument();
    expect(screen.queryByText(/acabaram/)).not.toBeInTheDocument();
  });

  it("free com cota suficiente usa o tom neutro", () => {
    const { container } = render(<QuotaNotice quota={quota({}, {})} />);

    expect(container.firstElementChild).toHaveClass("glass-card");
    expect(container.firstElementChild).not.toHaveClass("bg-amber-50/80");
  });

  it("free com cota insuficiente usa o tom de alerta", () => {
    const { container } = render(
      <QuotaNotice quota={quota({ needed: 5, remaining: 2, enough: false }, {})} />,
    );

    expect(
      screen.getByText("Restam 2 análises e 10 sugestões de medidas da IA pgr-e no mês."),
    ).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass(
      "border-amber-300",
      "bg-amber-50/80",
      "text-amber-800",
    );
  });

  it("usa a forma singular no saldo de uma única sugestão de medidas", () => {
    render(<QuotaNotice quota={quota({}, { remaining: 1, enough: false })} />);

    expect(
      screen.getByText("Restam 10 análises e 1 sugestão de medidas da IA pgr-e no mês."),
    ).toBeInTheDocument();
  });

  it("saldo zerado de análises diz que o preenchimento é à mão", () => {
    render(<QuotaNotice quota={quota({ remaining: 0, enough: false }, {})} />);

    expect(
      screen.getByText(
        "As análises da IA pgr-e deste mês acabaram; você preenche à mão.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/As sugestões de medidas/)).not.toBeInTheDocument();
  });

  it("saldo zerado de medidas diz que o preenchimento é à mão", () => {
    render(<QuotaNotice quota={quota({}, { remaining: 0, enough: false })} />);

    expect(
      screen.getByText(
        "As sugestões de medidas da IA pgr-e deste mês acabaram; você preenche à mão.",
      ),
    ).toBeInTheDocument();
  });

  it("análises zeradas sem nenhum risco por analisar não avisa que acabou", () => {
    render(
      <QuotaNotice
        quota={quota({ needed: 0, remaining: 0, enough: true }, { needed: 2 })}
      />,
    );

    expect(
      screen.queryByText(
        "As análises da IA pgr-e deste mês acabaram; você preenche à mão.",
      ),
    ).not.toBeInTheDocument();
  });

  it("pro (remaining null) mostra só a primeira frase", () => {
    render(
      <QuotaNotice
        quota={quota(
          { needed: 3, remaining: null, enough: true },
          { needed: 4, remaining: null, enough: true },
        )}
      />,
    );

    expect(screen.getByText(FIRST_SENTENCE)).toBeInTheDocument();
    expect(screen.queryByText(/Restam/)).not.toBeInTheDocument();
    expect(screen.queryByText("Pedir de novo também conta.")).not.toBeInTheDocument();
  });
});
