import { render, screen } from "@testing-library/react";

import { FormSection } from "../form";

describe("FormSection", () => {
  it("sobe acima das seções vizinhas enquanto um campo dela tem foco, para a lista aberta não ficar por baixo", () => {
    render(
      <FormSection title="Caracterização do agente">
        <input aria-label="Campo" />
      </FormSection>,
    );

    const section = screen.getByLabelText("Campo").closest("section");
    expect(section).toHaveClass("relative", "focus-within:z-20");
  });
});
