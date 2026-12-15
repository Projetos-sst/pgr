/**
 * F8 · P10 (§6, "Validação"): o resumo de erro recebe o foco quando o envio falha,
 * anuncia com `role="alert"` e lista os erros por campo como links que levam ao campo.
 * Mudar só o que o usuário digita não rouba o foco de volta.
 */
import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { z } from "zod";

import { FormError, SelectField, TextAreaField, TextField } from "../form";
import { requiredFieldsOf } from "../required-fields";
import { companyInputSchema } from "@/shared/domains/pgr/companies";

function DemoForm({
  fail,
}: {
  fail: { message?: string; fields?: Record<string, string> };
}) {
  const [error, setError] = useState<typeof fail | null>(null);
  const [text, setText] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setError({ ...fail });
      }}
    >
      <FormError message={error?.message} fields={error?.fields} />
      <TextField label="Nome" name="name" required error={error?.fields?.name} />
      <TextField label="Apelido" name="nick" value={text} onChange={setText} />
      <button type="submit">Salvar</button>
    </form>
  );
}

describe("FormError — foco e links (F8 · P10)", () => {
  it("sem erro não renderiza nada", () => {
    render(<FormError message={null} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ao falhar o envio, o resumo recebe o foco", async () => {
    const user = userEvent.setup();
    render(<DemoForm fail={{ message: "Não foi possível salvar." }} />);

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Não foi possível salvar.");
    await waitFor(() => expect(alert).toHaveFocus());
  });

  it("erros por campo viram links que levam o foco ao campo", async () => {
    const user = userEvent.setup();
    render(
      <DemoForm
        fail={{ message: "Dados inválidos.", fields: { name: "Nome é obrigatório" } }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    const alert = screen.getByRole("alert");
    await waitFor(() => expect(alert).toHaveFocus());
    const link = screen.getByRole("link", { name: "Nome é obrigatório" });
    expect(alert).toContainElement(link);

    await user.click(link);
    expect(screen.getByRole("textbox", { name: /Nome/ })).toHaveFocus();
  });

  it("só com erros por campo, o resumo diz para revisar os campos", async () => {
    const user = userEvent.setup();
    render(<DemoForm fail={{ fields: { name: "Nome é obrigatório" } }} />);

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Revise os campos destacados.");
  });

  it("digitar depois do erro não devolve o foco ao resumo", async () => {
    const user = userEvent.setup();
    render(<DemoForm fail={{ message: "Não foi possível salvar." }} />);
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    const nick = screen.getByRole("textbox", { name: "Apelido" });
    await user.type(nick, "abc");

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(nick).toHaveFocus();
    expect(nick).toHaveValue("abc");
  });
});

describe("campos obrigatórios (F8 · P10, G-20/G-39)", () => {
  it("required = '*' no rótulo e aria-required no controle", () => {
    render(
      <form>
        <TextField label="Nome" name="name" required />
        <TextAreaField label="Descrição" name="desc" required />
        <SelectField label="Tipo" name="type" required options={[]} />
        <TextField label="Apelido" name="nick" />
      </form>,
    );
    expect(screen.getByRole("textbox", { name: "Nome *" })).toHaveAttribute(
      "aria-required",
      "true",
    );
    expect(screen.getByRole("textbox", { name: "Descrição *" })).toHaveAttribute(
      "aria-required",
      "true",
    );
    expect(screen.getByRole("combobox", { name: "Tipo *" })).toHaveAttribute(
      "aria-required",
      "true",
    );
    expect(screen.getByRole("textbox", { name: "Apelido" })).not.toHaveAttribute(
      "aria-required",
    );
  });

  it("requiredFieldsOf deriva os obrigatórios do schema", () => {
    const schema = z.object({
      a: z.string().min(1),
      b: z.string().optional(),
      c: z.string().default("x"),
    });
    expect([...requiredFieldsOf(schema)]).toEqual(["a"]);
  });

  it("empresa: razão social e grau de risco obrigatórios; CNPJ não", () => {
    const required = requiredFieldsOf(companyInputSchema);
    expect(required.has("razaoSocial")).toBe(true);
    expect(required.has("riskGrade")).toBe(true);
    expect(required.has("cnpj")).toBe(false);
  });
});
