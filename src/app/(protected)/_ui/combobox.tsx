"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import type {
  SelectOption,
  SelectOptionsPage,
} from "@/shared/domains/platform/select-options";
import type { ActionResult } from "@/shared/server/result";

import { FieldError, FieldLabel, fieldClass, useFieldRequired } from "./form";

/** A busca do seletor: uma Action `search*OptionsAction` com o contexto já aplicado. */
export type ComboboxSearch = (input: {
  q: string;
  id?: string;
}) => Promise<ActionResult<SelectOptionsPage>>;

export type ComboboxLoadInfo = {
  query: string;
  status: "ok" | "error";
  count: number;
};

type Status = "idle" | "loading" | "ok" | "error";

type Loaded = {
  key: string;
  status: "ok" | "error";
  items: SelectOption[];
  hasMore: boolean;
};

const DEFAULT_DEBOUNCE_MS = 250;

/**
 * Seletor com busca no servidor (F8 · P11, §6; G-14, G-21, G-27). Padrão WAI-ARIA APG
 * "combobox with listbox popup": o campo de texto tem `role="combobox"`, controla um
 * `listbox` e aponta a opção ativa por `aria-activedescendant` (o foco fica no texto).
 *
 * - Busca no servidor com debounce; nunca corta em silêncio: com mais de 20 resultados,
 *   avisa para refinar.
 * - Teclado: ↓/↑ abrem e percorrem (circular), Home/End vão à primeira/última opção com a
 *   lista aberta, Enter escolhe, Esc fecha e restaura o texto escolhido.
 * - Estados distintos: carregando, vazio e **erro** (com "Tentar novamente"); erro nunca
 *   aparece como "nenhum resultado".
 * - O formulário continua recebendo o mesmo valor: um `<input type="hidden">` com o `name`
 *   do campo leva o id escolhido (inclusive em `<form method="get">`).
 * - Valor já escolhido (edição, `?companyId=`): o rótulo vem de `initialOption` ou é
 *   resolvido pela mesma busca, por `id`.
 */
export function Combobox({
  label,
  name,
  search,
  value,
  defaultValue,
  onChange,
  initialOption,
  contextKey = "",
  placeholder,
  emptyMessage = "Nenhum resultado.",
  required,
  error,
  disabled = false,
  disabledReason,
  isFullWidth,
  onLoad,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  id,
  wrapOptions = false,
}: {
  label: string;
  /** `name` do campo no formulário — vai no `<input type="hidden">`. */
  name: string;
  search: ComboboxSearch;
  /** Valor controlado (id). Sem ele, o componente guarda o próprio valor. */
  value?: string;
  defaultValue?: string | null;
  onChange?: (value: string, option: SelectOption | null) => void;
  /** Rótulo já conhecido do valor inicial (evita a leitura por `id`). */
  initialOption?: SelectOption | null;
  /** Muda quando o contexto da busca muda (ex.: a empresa): descarta o resultado anterior. */
  contextKey?: string;
  placeholder?: string;
  /** Texto do vazio — diga o que fazer quando der (o CTA fica no formulário). */
  emptyMessage?: string;
  required?: boolean;
  error?: string;
  disabled?: boolean;
  /** Por que o campo está desabilitado (ex.: "Escolha a empresa primeiro."). */
  disabledReason?: string;
  isFullWidth?: boolean;
  /** Cada leitura concluída: o formulário pode reagir ao vazio real (sem erro). */
  onLoad?: (info: ComboboxLoadInfo) => void;
  debounceMs?: number;
  /** `id` do campo de texto (padrão: o `name`, para o link do resumo de erros achar o campo). */
  id?: string;
  wrapOptions?: boolean;
}) {
  const controlled = value !== undefined;
  const [ownValue, setOwnValue] = useState(defaultValue ?? "");
  const currentValue = controlled ? value : ownValue;

  const [selected, setSelected] = useState<SelectOption | null>(
    initialOption && initialOption.value === currentValue ? initialOption : null,
  );
  const [lookup, setLookup] = useState<"ok" | "missing" | "error">("ok");
  const [text, setText] = useState(selected?.label ?? "");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [reloadKey, setReloadKey] = useState(0);
  // Última leitura concluída, marcada com a chave do pedido: "carregando" é derivado
  // (lista aberta e a última leitura não é a do pedido atual).
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // Abrir pelo teclado (↓/↑) já marca a primeira/última opção quando a lista chega.
  const pendingActive = useRef<"first" | "last" | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const searchRef = useRef(search);
  const onLoadRef = useRef(onLoad);
  useEffect(() => {
    searchRef.current = search;
    onLoadRef.current = onLoad;
  });

  const autoId = useId();
  const inputId = id ?? name;
  const listboxId = `${autoId}-listbox`;
  const hintId = `${autoId}-hint`;
  const errorId = `${autoId}-error`;
  const optionId = (index: number) => `${autoId}-option-${index}`;
  const isRequired = useFieldRequired(name, required);

  // Rótulo do valor escolhido: do `initialOption`, do último escolhido ou por `id`.
  useEffect(() => {
    let active = true;
    (async () => {
      if (!currentValue) {
        if (!active) return;
        setSelected(null);
        setLookup("ok");
        setText((current) => (open ? current : ""));
        return;
      }
      if (selected?.value === currentValue) return;
      if (initialOption?.value === currentValue) {
        setSelected(initialOption);
        setText(initialOption.label);
        setLookup("ok");
        return;
      }
      let result: ActionResult<SelectOptionsPage> | null = null;
      try {
        result = await searchRef.current({ q: "", id: currentValue });
      } catch {
        result = null;
      }
      if (!active) return;
      const found = result?.ok
        ? result.data.items.find((item) => item.value === currentValue)
        : undefined;
      if (found) {
        setSelected(found);
        setText(found.label);
        setLookup("ok");
      } else {
        setSelected({ value: currentValue, label: "" });
        setText("");
        setLookup(result?.ok ? "missing" : "error");
      }
    })();
    return () => {
      active = false;
    };
    // `selected`/`open` só são lidos; o gatilho é o valor (ou o contexto) mudar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentValue, contextKey, initialOption?.value]);

  // Contexto novo (ex.: outra empresa): o resultado anterior não vale mais. Ajuste
  // durante o render (padrão do React para estado derivado de prop), sem efeito extra.
  const [seenContext, setSeenContext] = useState(contextKey);
  if (seenContext !== contextKey) {
    setSeenContext(contextKey);
    setLoaded(null);
    setOpen(false);
    setActiveIndex(-1);
  }

  const requestKey = `${contextKey}\u0000${reloadKey}\u0000${query}`;
  const status: Status =
    loaded && (loaded.key === requestKey || !open)
      ? loaded.status
      : open
        ? "loading"
        : "idle";
  const items = loaded?.items ?? [];
  const hasMore = status === "ok" && Boolean(loaded?.hasMore);

  // Busca no servidor com debounce; respostas atrasadas de buscas antigas são ignoradas.
  useEffect(() => {
    if (!open) return;
    let active = true;
    // Abrir sem texto busca na hora; digitar espera a pausa (debounce).
    const delay = query === "" ? 0 : debounceMs;
    const timer = setTimeout(async () => {
      let result: ActionResult<SelectOptionsPage> | null = null;
      try {
        result = await searchRef.current({ q: query });
      } catch {
        result = null;
      }
      if (!active) return;
      if (result?.ok) {
        setLoaded({
          key: requestKey,
          status: "ok",
          items: result.data.items,
          hasMore: result.data.hasMore,
        });
        const pending = pendingActive.current;
        pendingActive.current = null;
        setActiveIndex(
          result.data.items.length === 0
            ? -1
            : pending === "last"
              ? result.data.items.length - 1
              : pending === "first"
                ? 0
                : -1,
        );
        onLoadRef.current?.({ query, status: "ok", count: result.data.items.length });
      } else {
        setLoaded({ key: requestKey, status: "error", items: [], hasMore: false });
        setActiveIndex(-1);
        onLoadRef.current?.({ query, status: "error", count: 0 });
      }
    }, delay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // `requestKey` já inclui contexto, recarga e texto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, requestKey, debounceMs]);

  // A opção ativa fica visível ao rolar pela lista com o teclado.
  useEffect(() => {
    if (activeIndex < 0) return;
    document
      .getElementById(optionId(activeIndex))
      ?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex]);

  const commit = useCallback(
    (option: SelectOption | null) => {
      setSelected(option);
      setLookup("ok");
      setText(option?.label ?? "");
      setOpen(false);
      setActiveIndex(-1);
      if (!controlled) setOwnValue(option?.value ?? "");
      onChange?.(option?.value ?? "", option);
    },
    [controlled, onChange],
  );

  function openList(active: "first" | "last" | null) {
    pendingActive.current = active;
    if (open) {
      if (items.length > 0 && active)
        setActiveIndex(active === "first" ? 0 : items.length - 1);
      return;
    }
    // Abrir sem digitar mostra as primeiras opções, não só a já escolhida.
    setQuery(text && text !== selected?.label ? text : "");
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setActiveIndex(-1);
    pendingActive.current = null;
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const count = items.length;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!open || count === 0) openList("first");
        else setActiveIndex((index) => (index + 1) % count);
        return;
      case "ArrowUp":
        event.preventDefault();
        if (!open || count === 0) openList("last");
        else setActiveIndex((index) => (index <= 0 ? count - 1 : index - 1));
        return;
      case "Home":
        if (open && count > 0) {
          event.preventDefault();
          setActiveIndex(0);
        }
        return;
      case "End":
        if (open && count > 0) {
          event.preventDefault();
          setActiveIndex(count - 1);
        }
        return;
      case "Enter":
        // Com a lista aberta, Enter escolhe — nunca envia o formulário por engano.
        if (!open) return;
        event.preventDefault();
        if (activeIndex >= 0 && items[activeIndex]) commit(items[activeIndex]);
        return;
      case "Escape":
        if (!open) return;
        event.preventDefault();
        event.stopPropagation();
        close();
        setText(selected?.label ?? "");
        return;
      default:
        return;
    }
  }

  function onBlur() {
    close();
    // Apagar o texto e sair = limpar a escolha; texto solto volta ao rótulo escolhido.
    if (text.trim() === "") {
      if (currentValue) commit(null);
      return;
    }
    if (text !== selected?.label) setText(selected?.label ?? "");
  }

  const expanded = open && !disabled;
  const showsHint =
    (disabled && Boolean(disabledReason)) ||
    (!open && (status === "error" || lookup !== "ok"));
  const describedBy =
    [showsHint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") ||
    undefined;

  return (
    <div className={`relative block ${isFullWidth ? "sm:col-span-full" : ""}`}>
      <label htmlFor={inputId}>
        <FieldLabel label={label} required={isRequired} />
      </label>
      <span className="relative block">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listboxId}
          aria-activedescendant={
            expanded && activeIndex >= 0 ? optionId(activeIndex) : undefined
          }
          aria-required={isRequired ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          placeholder={placeholder ?? "Digite para buscar"}
          className={`${fieldClass} pr-16 font-semibold disabled:opacity-60`}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setQuery(event.target.value);
            setActiveIndex(-1);
            pendingActive.current = null;
            setOpen(true);
          }}
          onClick={() => {
            if (!open) openList(null);
          }}
          onKeyDown={onKeyDown}
          onBlur={onBlur}
        />
        {currentValue && !disabled ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Limpar ${label}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => commit(null)}
            className="text-text-subtle hover:text-text absolute top-1/2 right-8 -translate-y-1/2 px-1 text-[13px]"
          >
            ×
          </button>
        ) : null}
        <span
          aria-hidden
          className="text-text-subtle pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[11px]"
        >
          ▾
        </span>
      </span>
      <input type="hidden" name={name} value={currentValue} />

      {/* O listbox existe sempre (o `aria-controls` aponta para ele); só aparece aberto. */}
      <div
        hidden={!expanded}
        className="glass-menu absolute right-0 left-0 z-30 mt-1 max-h-72 overflow-y-auto rounded-[12px] p-1 shadow-lg"
      >
        <div
          role="listbox"
          id={listboxId}
          aria-label={label}
          onMouseDown={(event) => event.preventDefault()}
        >
          {status === "ok" || status === "loading"
            ? items.map((item, index) => {
                const isActive = index === activeIndex;
                const isChosen = item.value === currentValue;
                return (
                  <div
                    key={item.value}
                    id={optionId(index)}
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => commit(item)}
                    className={`flex cursor-pointer items-start gap-2 rounded-[10px] px-3 py-2 text-[13px] ${
                      isActive ? "bg-primary/10 text-text" : "text-text"
                    }`}
                  >
                    <span aria-hidden className="text-primary w-3 shrink-0">
                      {isChosen ? "✓" : ""}
                    </span>
                    <span className="min-w-0">
                      <span
                        className={`block font-semibold ${wrapOptions ? "whitespace-normal" : "truncate"}`}
                      >
                        {item.label}
                      </span>
                      {item.description ? (
                        <span className="text-text-muted block truncate text-[11px]">
                          {item.description}
                        </span>
                      ) : null}
                    </span>
                  </div>
                );
              })
            : null}
        </div>
        {status === "error" ? (
          <p role="alert" className="px-3 py-2 text-[13px] text-red-900">
            Não foi possível carregar as opções. Isso não significa que não haja
            registros.{" "}
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setReloadKey((key) => key + 1)}
              className="font-semibold underline"
            >
              Tentar novamente
            </button>
          </p>
        ) : (
          <p role="status" className="text-text-muted px-3 py-2 text-[12px]">
            {status === "loading"
              ? "Carregando…"
              : status === "ok" && items.length === 0
                ? query
                  ? `Nenhum resultado para “${query}”.`
                  : emptyMessage
                : status === "ok" && hasMore
                  ? `Mostrando os ${items.length} primeiros. Digite para refinar a busca.`
                  : ""}
          </p>
        )}
      </div>

      {disabled && disabledReason ? (
        <p id={hintId} className="text-text-muted mt-1 text-xs">
          {disabledReason}
        </p>
      ) : !open && status === "error" ? (
        <p id={hintId} className="mt-1 text-xs text-red-900">
          Não foi possível carregar as opções.{" "}
          <button
            type="button"
            onClick={() => {
              setReloadKey((key) => key + 1);
              inputRef.current?.focus();
              openList(null);
            }}
            className="font-semibold underline"
          >
            Tentar novamente
          </button>
        </p>
      ) : !open && lookup !== "ok" ? (
        <p id={hintId} className="mt-1 text-xs text-amber-800">
          {lookup === "error"
            ? "Não foi possível conferir a opção escolhida. Ela continua selecionada."
            : "A opção escolhida não está disponível para você. Escolha outra."}
        </p>
      ) : null}
      <FieldError id={errorId} message={error} />
    </div>
  );
}
