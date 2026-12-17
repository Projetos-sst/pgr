"use client";

import { useEffect, useId, useRef, useState } from "react";

import type { SelectOption } from "@/shared/domains/platform/select-options";
import { searchEmployeeOptionsAction } from "@/shared/server/actions/pgr/employees";

import { FieldError } from "../../../../_ui/form";

const DEBOUNCE_MS = 250;

type Suggestions =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; query: string; items: SelectOption[]; hasMore: boolean }
  | { status: "error" };

/**
 * "Responsável pela ação" da medida de controle (resíduo F7). O campo continua sendo TEXTO livre
 * (o responsável pode não ser funcionário); as sugestões de funcionário vêm da busca no servidor
 * (`searchEmployeeOptionsAction`, padrão da P11: tenant e escopo do ator, até 20 por busca) em vez
 * de uma lista fixa dos 100 primeiros. Nunca corta em silêncio: com mais resultados, avisa para
 * refinar; falha na busca aparece como falha, não como "nenhum funcionário".
 *
 * As sugestões são os funcionários da EMPRESA do risco (`companyId`, via GES): com a empresa no
 * contexto o rótulo da busca é só o nome, que é o que o campo grava. Sem a empresa (leitura do
 * GES falhou), não há sugestões e o campo segue como texto livre.
 */
export function ResponsibleField({
  defaultValue,
  required,
  error,
  companyId,
}: {
  defaultValue: string;
  required: boolean;
  error?: string;
  companyId: string | null;
}) {
  const listId = useId();
  const hintId = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestions>({ status: "idle" });
  const request = useRef(0);

  useEffect(() => {
    if (query === null || !companyId) return;
    const current = ++request.current;
    const timer = setTimeout(() => {
      setSuggestions({ status: "loading" });
      searchEmployeeOptionsAction({ q: query, companyId })
        .then((result) => {
          if (current !== request.current) return;
          setSuggestions(
            result.ok
              ? {
                  status: "ok",
                  query,
                  items: result.data.items,
                  hasMore: result.data.hasMore,
                }
              : { status: "error" },
          );
        })
        .catch(() => {
          if (current === request.current) setSuggestions({ status: "error" });
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, companyId]);

  const items = suggestions.status === "ok" ? suggestions.items : [];
  const hint = !companyId
    ? "Sugestões de funcionário indisponíveis agora; digite o nome do responsável."
    : suggestions.status === "error"
      ? "Não foi possível buscar funcionários agora; digite o nome do responsável."
      : suggestions.status === "ok" && suggestions.hasMore
        ? "Há mais funcionários: digite parte do nome ou a matrícula para refinar."
        : suggestions.status === "ok" && items.length === 0 && suggestions.query
          ? "Nenhum funcionário encontrado; o nome digitado vale como responsável."
          : null;

  return (
    <label className="block">
      <span className="text-text-muted mb-1.5 block text-xs font-semibold">
        Responsável pela ação
        {required ? <span className="text-danger"> *</span> : null}
      </span>
      <input
        name="actionResponsible"
        defaultValue={defaultValue}
        list={listId}
        autoComplete="off"
        aria-describedby={hint ? hintId : undefined}
        onFocus={(e) => {
          if (query === null) setQuery(e.currentTarget.value.trim());
        }}
        onChange={(e) => setQuery(e.currentTarget.value.trim())}
        placeholder="Nome do responsável (ou busque um funcionário)"
        className="glass-input text-text placeholder:text-text-subtle rounded-field h-[46px] w-full px-3.5 text-[13px] outline-none"
      />
      <datalist id={listId} data-testid="responsible-suggestions">
        {items.map((option) => (
          <option key={option.value} value={option.label}>
            {option.description ?? undefined}
          </option>
        ))}
      </datalist>
      {hint ? (
        <span
          id={hintId}
          role="status"
          className="text-text-subtle mt-1 block text-[11px]"
        >
          {hint}
        </span>
      ) : null}
      <FieldError message={error} />
    </label>
  );
}
