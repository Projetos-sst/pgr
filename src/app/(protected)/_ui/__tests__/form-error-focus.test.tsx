/**
 * F8 · P10 (§6, "Validação"): com `focusOnError`, o resumo de erro recebe o foco depois
 * de um envio que falhou — nunca na montagem — e lista os erros por campo como links
 * que levam ao campo. Um mecanismo de anúncio só: foco (sem `role="alert"`) quando
 * `focusOnError` está ligado; `role="alert"` sem foco no padrão (formulários fora da P10).
 */
import { useState, useTransition } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { z } from "zod";

import { FormError, SelectField, TextAreaField, TextField } from "../form";
import { requiredFieldsOf } from "../required-fields";
import { companyInputSchema } from "@/shared/domains/pgr/companies";

type Failure = { message?: string; fields?: Record<string, string> };

/** Formulário como os da P10: envio assíncrono num `startTransition`. */
function DemoForm({ fail, initial }: { fail: Failure; initial?: Failure }) {
  const [error, setError] = useState<Failure | null>(initial ?? null);
  const [text, setText] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          await Promise.resolve();
          setError({ ...fail });
        });
      }}
    >
      <FormError
        message={error?.message}
        fields={error?.fields}
        focusOnError
        pending={pending}
      />
      <TextField label="Nome" name="name" required error={error?.fields?.name} />
      <TextField label="Apelido" name="nick" value={text} onChange={setText} />
      <button type="submit">Salvar</button>
    </form>
  );
}

const summary = (text: string) =>
  screen.getByText(text).closest("[tabindex]") as HTMLElement;
const tick = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));

describe("FormError — foco e links (F8 · P10)", () => {
  it("sem erro não renderiza nada", () => {
    const { container } = render(<FormError message={null} focusOnError />);
    expect(container).toBeEmptyDOMElement();
  });

  it("ao falhar o envio, o resumo recebe o foco (sem role=alert: um anúncio só)", async () => {
    const user = userEvent.setup();
    render(<DemoForm fail={{ message: "Não foi possível salvar." }} />);

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(summary("Não foi possível salvar.")).toHaveFocus());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(summary("Não foi possível salvar.")).toHaveAttribute("tabindex", "-1");
  });

  it("o mesmo erro no segundo envio devolve o foco ao resumo", async () => {
    const user = userEvent.setup();
    render(<DemoForm fail={{ message: "Não foi possível salvar." }} />);
    const button = screen.getByRole("button", { name: "Salvar" });

    await user.click(button);
    await waitFor(() => expect(summary("Não foi possível salvar.")).toHaveFocus());

    await user.click(button);
    expect(button).toHaveFocus();
    await waitFor(() => expect(summary("Não foi possível salvar.")).toHaveFocus());
  });

  it("erro presente na montagem não rouba o foco", async () => {
    render(
      <>
        <button type="button" autoFocus>
          Outro
        </button>
        <DemoForm fail={{}} initial={{ message: "Erro do servidor." }} />
      </>,
    );
    await tick();
    expect(screen.getByRole("button", { name: "Outro" })).toHaveFocus();
  });

  it("sem focusOnError (padrão de sempre): role=alert e o foco nunca se move", async () => {
    function Plain() {
      const [message, setMessage] = useState<string | null>("Erro inicial.");
      return (
        <>
          <FormError message={message} />
          <button type="button" onClick={() => setMessage("Outro erro.")}>
            Trocar
          </button>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Plain />);
    expect(screen.getByRole("alert")).toHaveTextContent("Erro inicial.");
    expect(screen.getByRole("alert")).not.toHaveAttribute("tabindex");

    const button = screen.getByRole("button", { name: "Trocar" });
    await user.click(button);
    await tick();
    expect(screen.getByRole("alert")).toHaveTextContent("Outro erro.");
    expect(button).toHaveFocus();
  });

  it("erros por campo viram links que levam o foco ao campo", async () => {
    const user = userEvent.setup();
    render(
      <DemoForm
        fail={{ message: "Dados inválidos.", fields: { name: "Nome é obrigatório" } }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    const box = await waitFor(() => {
      const element = summary("Dados inválidos.");
      expect(element).toHaveFocus();
      return element;
    });
    const link = screen.getByRole("link", { name: "Nome é obrigatório" });
    expect(box).toContainElement(link);

    await user.click(link);
    expect(screen.getByRole("textbox", { name: /Nome/ })).toHaveFocus();
  });

  it("só com erros por campo, o resumo diz para revisar os campos", async () => {
    const user = userEvent.setup();
    render(<DemoForm fail={{ fields: { name: "Nome é obrigatório" } }} />);

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(await screen.findByText("Revise os campos destacados.")).toBeTruthy();
  });

  it("digitar depois do erro não devolve o foco ao resumo", async () => {
    const user = userEvent.setup();
    render(<DemoForm fail={{ message: "Não foi possível salvar." }} />);
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(summary("Não foi possível salvar.")).toHaveFocus());

    const nick = screen.getByRole("textbox", { name: "Apelido" });
    await user.type(nick, "abc");

    await tick();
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
