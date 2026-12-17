/**
 * F8 · P11 (§6, "Busca e seletores"): o `Combobox` segue o padrão WAI-ARIA "combobox with
 * listbox popup" — teclado completo (↓ ↑ Home End Enter Esc), estados carregando / vazio /
 * erro (erro ≠ vazio, com "Tentar novamente"), valor inicial com rótulo e o
 * `<input type="hidden">` que mantém o mesmo `name` no envio do formulário.
 */
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { SelectOptionsPage } from "@/shared/domains/platform/select-options";
import type { ActionResult } from "@/shared/server/result";

import { Combobox, type ComboboxSearch } from "../combobox";

const OPTIONS = [
  { value: "g1", label: "GES Alvenaria", description: "Obra Centro" },
  { value: "g2", label: "GES Elétrica", description: null },
  { value: "g3", label: "GES Pintura", description: "Obra Norte" },
];

const okPage = (items = OPTIONS, hasMore = false): ActionResult<SelectOptionsPage> => ({
  ok: true,
  data: { items, hasMore },
});
const failed: ActionResult<SelectOptionsPage> = {
  ok: false,
  error: { code: "INTERNAL", message: "falhou" },
};

function searchWith(
  impl: (input: { q: string; id?: string }) => ActionResult<SelectOptionsPage>,
) {
  return jest.fn<ReturnType<ComboboxSearch>, Parameters<ComboboxSearch>>(async (input) =>
    impl(input),
  );
}

function Controlled({
  search,
  initial = "",
  onChange,
}: {
  search: ComboboxSearch;
  initial?: string;
  onChange?: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <form data-testid="form">
      <Combobox
        label="GES"
        name="gesId"
        search={search}
        value={value}
        debounceMs={0}
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      />
      <button type="submit">Enviar</button>
    </form>
  );
}

const input = () => screen.getByRole("combobox", { name: /^GES/ });
const hidden = () =>
  screen.getByTestId("form").querySelector('input[type="hidden"][name="gesId"]');

describe("Combobox — ARIA e teclado", () => {
  it("expõe o padrão combobox + listbox e a opção ativa por aria-activedescendant", async () => {
    const user = userEvent.setup();
    render(<Controlled search={searchWith(() => okPage())} />);
    const box = input();
    expect(box).toHaveAttribute("aria-expanded", "false");
    expect(box).toHaveAttribute("aria-autocomplete", "list");
    const listbox = document.getElementById(box.getAttribute("aria-controls")!);
    expect(listbox).toHaveAttribute("role", "listbox");

    box.focus();
    await user.keyboard("{ArrowDown}");
    expect(box).toHaveAttribute("aria-expanded", "true");
    const options = await screen.findAllByRole("option");
    expect(options).toHaveLength(3);
    expect(box).toHaveAttribute("aria-activedescendant", options[0]!.id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[1]).toHaveAttribute("aria-selected", "false");
  });

  it("↓ ↑ circulam, Home/End vão às pontas e Enter escolhe sem enviar o formulário", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    const submit = jest.fn((event: Event) => event.preventDefault());
    render(<Controlled search={searchWith(() => okPage())} onChange={onChange} />);
    screen.getByTestId("form").addEventListener("submit", submit);
    const box = input();
    box.focus();
    await user.keyboard("{ArrowDown}");
    const options = await screen.findAllByRole("option");
    await user.keyboard("{ArrowDown}");
    expect(box).toHaveAttribute("aria-activedescendant", options[1]!.id);
    await user.keyboard("{End}");
    expect(box).toHaveAttribute("aria-activedescendant", options[2]!.id);
    await user.keyboard("{ArrowDown}");
    expect(box).toHaveAttribute("aria-activedescendant", options[0]!.id);
    await user.keyboard("{ArrowUp}");
    expect(box).toHaveAttribute("aria-activedescendant", options[2]!.id);
    await user.keyboard("{Home}");
    expect(box).toHaveAttribute("aria-activedescendant", options[0]!.id);
    await user.keyboard("{ArrowDown}{Enter}");

    expect(onChange).toHaveBeenLastCalledWith("g2");
    expect(box).toHaveValue("GES Elétrica");
    expect(box).toHaveAttribute("aria-expanded", "false");
    expect(hidden()).toHaveValue("g2");
    expect(submit).not.toHaveBeenCalled();
  });

  it("↑ com a lista fechada abre na última opção", async () => {
    const user = userEvent.setup();
    render(<Controlled search={searchWith(() => okPage())} />);
    input().focus();
    await user.keyboard("{ArrowUp}");
    const options = await screen.findAllByRole("option");
    await waitFor(() =>
      expect(input()).toHaveAttribute("aria-activedescendant", options[2]!.id),
    );
  });

  it("Esc fecha a lista e devolve o texto da opção escolhida", async () => {
    const user = userEvent.setup();
    render(<Controlled search={searchWith(() => okPage())} />);
    const box = input();
    await user.click(box);
    await user.click(await screen.findByRole("option", { name: /GES Pintura/ }));
    expect(box).toHaveValue("GES Pintura");
    await user.type(box, "xyz");
    expect(box).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(box).toHaveAttribute("aria-expanded", "false");
    expect(box).toHaveValue("GES Pintura");
    expect(hidden()).toHaveValue("g3");
  });

  it("apagar o texto e sair do campo limpa a escolha", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    render(
      <Controlled search={searchWith(() => okPage())} initial="g1" onChange={onChange} />,
    );
    await waitFor(() => expect(input()).toHaveValue("GES Alvenaria"));
    await user.clear(input());
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(hidden()).toHaveValue("");
  });
});

describe("Combobox — busca, vazio, erro e carregando", () => {
  it("corrida: a resposta atrasada de uma busca antiga não sobrescreve a mais nova", async () => {
    // Duas buscas em voo, resolvidas em ordem invertida: "ab" (nova) chega antes de "a".
    const pending = new Map<string, (page: ActionResult<SelectOptionsPage>) => void>();
    const search = jest.fn<ReturnType<ComboboxSearch>, Parameters<ComboboxSearch>>(
      ({ q }) =>
        q === ""
          ? Promise.resolve(okPage())
          : new Promise((resolve) => {
              pending.set(q, resolve);
            }),
    );
    const user = userEvent.setup();
    render(<Controlled search={search} />);
    await user.type(input(), "a");
    await waitFor(() => expect(pending.has("a")).toBe(true));
    await user.type(input(), "b");
    await waitFor(() => expect(pending.has("ab")).toBe(true));

    await act(async () => {
      pending.get("ab")!(okPage([{ value: "n1", label: "GES Nova", description: null }]));
    });
    expect(await screen.findByRole("option", { name: "GES Nova" })).toBeInTheDocument();

    await act(async () => {
      pending.get("a")!(
        okPage([{ value: "o1", label: "GES Antiga", description: null }]),
      );
    });
    expect(screen.getByRole("option", { name: "GES Nova" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "GES Antiga" })).toBeNull();
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("busca no servidor com o texto digitado (debounce) e mostra o vazio com o termo", async () => {
    jest.useFakeTimers();
    try {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const search = searchWith(({ q }) => okPage(q ? [] : OPTIONS));
      render(<Combobox label="GES" name="gesId" search={search} debounceMs={300} />);
      await user.type(input(), "abc");
      // Digitar não dispara uma busca por tecla: só depois da pausa.
      expect(search.mock.calls.filter(([i]) => i.q !== "")).toHaveLength(0);
      await act(async () => {
        jest.advanceTimersByTime(300);
      });
      expect(search).toHaveBeenLastCalledWith({ q: "abc" });
      expect(search.mock.calls.filter(([i]) => i.q !== "")).toHaveLength(1);
      expect(await screen.findByText("Nenhum resultado para “abc”.")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it("vazio sem termo usa a mensagem do formulário", async () => {
    const user = userEvent.setup();
    render(
      <Combobox
        label="GES"
        name="gesId"
        search={searchWith(() => okPage([]))}
        debounceMs={0}
        emptyMessage="Esta empresa ainda não tem GES."
      />,
    );
    await user.click(input());
    expect(
      await screen.findByText("Esta empresa ainda não tem GES."),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("erro ≠ vazio: diz que a leitura falhou e 'Tentar novamente' busca de novo", async () => {
    const user = userEvent.setup();
    let fail = true;
    const search = searchWith(() => (fail ? failed : okPage()));
    const onLoad = jest.fn();
    render(
      <Combobox
        label="GES"
        name="gesId"
        search={search}
        debounceMs={0}
        onLoad={onLoad}
      />,
    );
    await user.click(input());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Não foi possível carregar as opções");
    expect(screen.queryByText(/Nenhum resultado/)).not.toBeInTheDocument();
    expect(onLoad).toHaveBeenLastCalledWith({ query: "", status: "error", count: 0 });

    fail = false;
    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findAllByRole("option")).toHaveLength(3);
    expect(onLoad).toHaveBeenLastCalledWith({ query: "", status: "ok", count: 3 });
  });

  it("uma exceção na busca também é erro, e o aviso fica após fechar a lista", async () => {
    const user = userEvent.setup();
    const search = jest.fn(async () => {
      throw new Error("rede");
    });
    render(
      <>
        <Combobox label="GES" name="gesId" search={search} debounceMs={0} />
        <button type="button">fora</button>
      </>,
    );
    await user.click(input());
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "fora" }));
    expect(input()).toHaveAttribute("aria-expanded", "false");
    expect(input()).toHaveAccessibleDescription(/Não foi possível carregar as opções/);
  });

  it("mostra 'Carregando…' enquanto a busca não volta", async () => {
    const user = userEvent.setup();
    let resolve!: (r: ActionResult<SelectOptionsPage>) => void;
    const search = jest.fn(
      () => new Promise<ActionResult<SelectOptionsPage>>((r) => (resolve = r)),
    );
    render(<Combobox label="GES" name="gesId" search={search} debounceMs={0} />);
    await user.click(input());
    expect(await screen.findByText("Carregando…")).toBeInTheDocument();
    await act(async () => resolve(okPage()));
    expect(await screen.findAllByRole("option")).toHaveLength(3);
    expect(screen.queryByText("Carregando…")).not.toBeInTheDocument();
  });

  it("com mais de 20 resultados, avisa para refinar (nunca corta em silêncio)", async () => {
    const user = userEvent.setup();
    render(
      <Combobox
        label="GES"
        name="gesId"
        search={searchWith(() => okPage(OPTIONS, true))}
        debounceMs={0}
      />,
    );
    await user.click(input());
    expect(
      await screen.findByText("Mostrando os 3 primeiros. Digite para refinar a busca."),
    ).toBeInTheDocument();
  });
});

describe("Combobox — valor inicial e envio", () => {
  it("valor inicial com rótulo conhecido: mostra o rótulo sem consultar o servidor", () => {
    const search = searchWith(() => okPage());
    render(
      <Combobox
        label="GES"
        name="gesId"
        search={search}
        defaultValue="g2"
        initialOption={{ value: "g2", label: "GES Elétrica" }}
      />,
    );
    expect(input()).toHaveValue("GES Elétrica");
    expect(search).not.toHaveBeenCalled();
  });

  it("valor inicial sem rótulo (?gesId=): resolve pelo id na mesma busca", async () => {
    const search = searchWith(({ id }) => okPage(OPTIONS.filter((o) => o.value === id)));
    render(<Controlled search={search} initial="g3" />);
    await waitFor(() => expect(input()).toHaveValue("GES Pintura"));
    expect(search).toHaveBeenCalledWith({ q: "", id: "g3" });
    expect(hidden()).toHaveValue("g3");
  });

  it("valor inicial fora do alcance: mantém o valor e avisa", async () => {
    render(<Controlled search={searchWith(() => okPage([]))} initial="g9" />);
    await waitFor(() =>
      expect(input()).toHaveAccessibleDescription(/não está disponível para você/),
    );
    expect(hidden()).toHaveValue("g9");
  });

  it("o formulário envia o id escolhido no mesmo name (inclusive sem controle)", async () => {
    const user = userEvent.setup();
    let sent: FormData | null = null;
    render(
      <form
        data-testid="form"
        onSubmit={(event) => {
          event.preventDefault();
          sent = new FormData(event.currentTarget);
        }}
      >
        <Combobox
          label="GES"
          name="gesId"
          search={searchWith(() => okPage())}
          debounceMs={0}
        />
        <button type="submit">Enviar</button>
      </form>,
    );
    await user.click(input());
    await user.click(await screen.findByRole("option", { name: /GES Alvenaria/ }));
    fireEvent.submit(screen.getByTestId("form"));
    expect(sent!.get("gesId")).toBe("g1");
    // O texto visível não é enviado (sem name): o servidor recebe só o id.
    expect([...sent!.keys()]).toEqual(["gesId"]);
  });

  it("desabilitado mostra o motivo; obrigatório marca '*' e aria-required", () => {
    render(
      <Combobox
        label="GES"
        name="gesId"
        search={searchWith(() => okPage())}
        disabled
        disabledReason="Escolha a empresa primeiro."
        required
      />,
    );
    expect(input()).toBeDisabled();
    expect(input()).toHaveAttribute("aria-required", "true");
    expect(input()).toHaveAccessibleDescription("Escolha a empresa primeiro.");
    expect(screen.getByText("*")).toBeInTheDocument();
  });

  it("trocar o contexto descarta o resultado anterior e busca de novo", async () => {
    const user = userEvent.setup();
    const search = searchWith(() => okPage());
    const { rerender } = render(
      <Combobox
        label="GES"
        name="gesId"
        search={search}
        debounceMs={0}
        contextKey="empresa-a"
      />,
    );
    await user.click(input());
    await screen.findAllByRole("option");
    rerender(
      <Combobox
        label="GES"
        name="gesId"
        search={search}
        debounceMs={0}
        contextKey="empresa-b"
      />,
    );
    expect(input()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });
});
