/**
 * Badges únicos de estado (F8 · P6, §7.4): texto visível + `aria-label` com o significado; a
 * cor nunca é o único sinal. O `StatusBadge` do `data-list` é o mesmo componente.
 */
import { render, screen } from "@testing-library/react";

import { StatusBadge as DataListStatusBadge } from "../data-list";
import { DocumentStatusBadge } from "../document-status-badge";
import { DocumentTimeline } from "../document-timeline";
import { StatusBadge } from "../status-badge";
import { ValidityBadge } from "../validity-badge";

describe("StatusBadge único", () => {
  it("o data-list reexporta o mesmo componente", () => {
    expect(DataListStatusBadge).toBe(StatusBadge);
  });

  it("aceita `label` e `children`, com texto visível", () => {
    render(
      <>
        <StatusBadge tone="green" label="Ativo" />
        <StatusBadge tone="blue">Prévia de teste</StatusBadge>
      </>,
    );
    expect(screen.getByText("Ativo")).toBeInTheDocument();
    expect(screen.getByText("Prévia de teste")).toBeInTheDocument();
  });

  it("usa tokens do tema, não hex", () => {
    const { container } = render(<StatusBadge tone="indigo" label="X" />);
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{6}|rgba\(/i);
  });
});

describe("DocumentStatusBadge", () => {
  it("rótulo visível e aria-label com o significado", () => {
    render(<DocumentStatusBadge state="preview" />);
    const badge = screen.getByRole("img", {
      name: "Estado do documento: Prévia. Gerada para conferir; sem valor de emissão.",
    });
    expect(badge).toHaveTextContent("Prévia");
    expect(badge).toHaveAttribute("data-document-state", "preview");
  });

  it("ator e motivo no rótulo; sujeito no aria-label", () => {
    render(
      <>
        <DocumentStatusBadge state="awaiting_approval" actor="reviewer" subject="PGR" />
        <DocumentStatusBadge state="history" reason="cancelled" />
      </>,
    );
    expect(
      screen.getByRole("img", {
        name: /^Estado do PGR: Aguardando aprovação · revisor designado\./,
      }),
    ).toHaveTextContent("Aguardando aprovação · revisor designado");
    expect(screen.getByText("Histórico · cancelado")).toBeInTheDocument();
  });

  it("texto da situação substitui o significado padrão", () => {
    render(<DocumentStatusBadge state="draft" detail="O último pedido expirou." />);
    expect(screen.getByRole("img")).toHaveAccessibleName(
      "Estado do documento: Rascunho. O último pedido expirou.",
    );
  });

  it("falha de leitura diz 'Não verificado' e aceita outro papel (alerta)", () => {
    render(<DocumentStatusBadge state="unverified" role="alert" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Não verificado");
  });
});

describe("ValidityBadge único", () => {
  it.each([
    ["ok", "Válido"],
    ["due_soon", "A vencer"],
    ["expired", "Vencido"],
    ["no_expiry", "Sem validade"],
  ] as const)("%s → %s, com aria-label", (status, text) => {
    render(<ValidityBadge status={status} />);
    const badge = screen.getByRole("img", { name: new RegExp(`^Validade: ${text}\\.`) });
    expect(badge).toHaveTextContent(text);
  });

  it("'Vigente' e 'Controlado' deixaram de existir", () => {
    const { container } = render(
      <>
        <ValidityBadge status="ok" />
        <ValidityBadge status="no_expiry" />
      </>,
    );
    expect(container).not.toHaveTextContent(/Vigente|Controlado/);
  });
});

describe("DocumentTimeline", () => {
  it("lista os eventos na ordem dada, com o badge só quando há estado", () => {
    render(
      <DocumentTimeline
        label="Histórico de emissões"
        events={[
          { id: "3", when: "03/12/2026", title: "Emissão 3", lifecycle: null },
          {
            id: "2",
            when: "02/12/2026",
            title: "Emissão 2",
            lifecycle: { state: "history", reason: "cancelled" },
          },
          {
            id: "1",
            when: "01/12/2026",
            title: "Emissão 1",
            lifecycle: { state: "superseded" },
          },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Histórico de emissões" });
    const items = list.querySelectorAll("li");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Emissão 3");
    expect(items[0].querySelector("[data-document-state]")).toBeNull();
    expect(items[1]).toHaveTextContent("Histórico · cancelado");
    expect(items[2]).toHaveTextContent("Substituído");
  });
});
