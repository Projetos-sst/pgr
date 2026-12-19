import { render, screen } from "@testing-library/react";

import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { AI_RISK_ASSESSMENT_FILL_KIND } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import type { AiQuotaEstimate } from "@/shared/domains/pgr/risk-analysis-queue";

import { QueueEmptyState, QuotaNotice } from "../quota-notice";

const GES_ID = "33333333-3333-4333-8333-333333333333";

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
  it("free com cota suficiente mostra só a primeira frase", () => {
    render(<QuotaNotice quota={quota({}, {})} />);

    expect(
      screen.getByText(
        "Esta sequência usa até 3 análises e 4 sugestões de medidas da IA.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Quando acabar/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Restam|Resta /)).not.toBeInTheDocument();
  });

  it("free com cota insuficiente para análises mostra o restante daquele tipo", () => {
    render(<QuotaNotice quota={quota({ needed: 5, remaining: 2, enough: false }, {})} />);

    expect(screen.getByText("Restam 2 análises no mês.")).toBeInTheDocument();
    expect(
      screen.getByText("Quando acabar, você segue preenchendo à mão."),
    ).toBeInTheDocument();
  });

  it("usa a forma singular quando resta uma única sugestão de medidas", () => {
    render(<QuotaNotice quota={quota({}, { needed: 4, remaining: 1, enough: false })} />);

    expect(screen.getByText("Resta 1 sugestão de medidas no mês.")).toBeInTheDocument();
  });

  it("com os dois tipos curtos mostra uma frase por tipo", () => {
    render(
      <QuotaNotice
        quota={quota(
          { needed: 5, remaining: 2, enough: false },
          { needed: 4, remaining: 1, enough: false },
        )}
      />,
    );

    expect(screen.getByText("Restam 2 análises no mês.")).toBeInTheDocument();
    expect(screen.getByText("Resta 1 sugestão de medidas no mês.")).toBeInTheDocument();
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

    expect(
      screen.getByText(
        "Esta sequência usa até 3 análises e 4 sugestões de medidas da IA.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Quando acabar/)).not.toBeInTheDocument();
  });
});

describe("QueueEmptyState", () => {
  it("fila vazia sem fim mostra o estado inicial e os links", () => {
    render(<QueueEmptyState gesId={GES_ID} done={false} />);

    expect(
      screen.getByText("Todos os riscos deste GES já têm análise e medidas"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voltar ao GES" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit`,
    );
    expect(screen.getByRole("link", { name: "Ver riscos do GES" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit#riscos`,
    );
  });

  it("fila vazia depois do fim mostra a mensagem de conclusão", () => {
    render(<QueueEmptyState gesId={GES_ID} done />);

    expect(
      screen.getByText("Pronto. Os riscos deste GES têm análise e medidas."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Todos os riscos deste GES já têm análise e medidas"),
    ).not.toBeInTheDocument();
  });
});
