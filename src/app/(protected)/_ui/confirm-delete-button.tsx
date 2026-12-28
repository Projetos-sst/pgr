"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { ActionResult } from "@/shared/server/result";

import {
  compactDangerButtonClass,
  dangerButtonClass,
  rowActionDangerClass,
} from "./row-actions";

type DeleteAction = (id: string) => Promise<ActionResult<{ id: string }>>;
type DependentValue = number | string | string[];
type Dependents = Record<string, DependentValue>;
type DependentsAction = (id: string) => Promise<ActionResult<Dependents>>;
type BlockingDependent = {
  key: string;
  title: string;
  message: string;
  labels: Record<string, string>;
  action: (dependents: Dependents) => ReactNode;
};
type Blocking = {
  title: string;
  message: string;
  labels: Record<string, string>;
  content: ReactNode;
};

export function stripTrailingPunctuation(text: string): string {
  return text.replace(/[.!?;:]+$/, "");
}

function hasDependents(value: DependentValue): boolean {
  if (typeof value === "number") return value > 0;
  return value.length > 0;
}

function resolveBlocking(
  blockingDependent: BlockingDependent | undefined,
  dependents: Dependents | null,
): Blocking | null {
  if (!blockingDependent || !dependents) return null;
  const value = dependents[blockingDependent.key];
  if (value === undefined || !hasDependents(value)) return null;
  return {
    title: blockingDependent.title,
    message: blockingDependent.message,
    labels: blockingDependent.labels,
    content: blockingDependent.action(dependents),
  };
}

function DependentItem({
  label,
  notice,
  value,
  highlight,
}: {
  label: string;
  notice?: string;
  value: DependentValue;
  highlight: boolean;
}) {
  if (!Array.isArray(value)) {
    return <li className="font-semibold">{notice ?? `${label}: ${value}`}</li>;
  }
  return (
    <li
      data-highlight={highlight}
      className={
        highlight
          ? "rounded-field border border-red-300/50 bg-red-500/10 px-3 py-2 font-bold text-red-800"
          : "font-semibold"
      }
    >
      {label}:
      <ul className="mt-1 list-disc pl-5 font-normal">
        {value.map((item, index) => (
          <li key={`${index}-${item}`}>{item}</li>
        ))}
      </ul>
    </li>
  );
}

function confirmButtonLabel(
  pending: boolean,
  loadingDependents: boolean,
  confirmLabel: string,
): string {
  if (pending) return "Excluindo…";
  return loadingDependents ? "Verificando…" : confirmLabel;
}

function labelledClass(hasLabel: boolean, compact: boolean): string {
  if (!hasLabel) return rowActionDangerClass;
  return compact ? compactDangerButtonClass : dangerButtonClass;
}

export function ConfirmDeleteButton({
  id,
  entityName,
  deleteAction,
  loadDependentsAction,
  dependentLabels,
  dependentNotices,
  description,
  redirectTo,
  hasLabel = false,
  buttonLabel = "Excluir",
  compact = false,
  confirmLabel = "Confirmar exclusão",
  highlightedDependents = [],
  hiddenDependentKeys = [],
  blockingDependent,
  onDeleted,
}: {
  id: string;
  entityName: string;
  deleteAction: DeleteAction;
  loadDependentsAction?: DependentsAction;
  dependentLabels?: Record<string, string>;
  /** Chaves de dependentes que são aviso (valor > 0 mostra o texto, sem contagem). */
  dependentNotices?: Record<string, string>;
  description?: string;
  redirectTo?: string;
  /** Rótulo textual em vez do ícone — para barras de ação fora de tabela. */
  hasLabel?: boolean;
  buttonLabel?: string;
  compact?: boolean;
  confirmLabel?: string;
  highlightedDependents?: string[];
  hiddenDependentKeys?: string[];
  blockingDependent?: BlockingDependent;
  onDeleted?: (dependents: Dependents | null) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dependents, setDependents] = useState<Dependents | null>(null);
  const [dependentsFailed, setDependentsFailed] = useState(false);
  const [loadingDependents, setLoadingDependents] = useState(false);
  const [pending, startTransition] = useTransition();

  function openDialog() {
    setError(null);
    setDependents(null);
    setDependentsFailed(false);
    setOpen(true);
    if (loadDependentsAction) {
      setLoadingDependents(true);
      loadDependentsAction(id)
        .then((result) => {
          if (result.ok) setDependents(result.data);
          else setDependentsFailed(true);
        })
        .catch(() => setDependentsFailed(true))
        .finally(() => setLoadingDependents(false));
    }
  }

  function confirmDelete() {
    startTransition(async () => {
      const result = await deleteAction(id);
      if (result.ok) {
        setOpen(false);
        onDeleted?.(dependents);
        if (redirectTo) router.push(redirectTo);
        router.refresh();
        return;
      }
      setError(result.error.message);
    });
  }

  const blocking = resolveBlocking(blockingDependent, dependents);
  const dependentEntries = dependents
    ? Object.entries(dependents).filter(
        ([key, value]) =>
          !hiddenDependentKeys.includes(key) &&
          hasDependents(value) &&
          (!blocking || key in blocking.labels),
      )
    : [];

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        aria-label={`Excluir ${entityName}`}
        title={hasLabel ? undefined : `Excluir ${entityName}`}
        className={labelledClass(hasLabel, compact)}
      >
        {hasLabel ? (
          buttonLabel
        ) : (
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
          </svg>
        )}
      </button>

      {open && typeof document !== "undefined"
        ? createPortal(
            <Overlay
              pending={pending}
              onClose={() => setOpen(false)}
              entityName={entityName}
              description={description}
              loadingDependents={loadingDependents}
              dependentEntries={dependentEntries}
              dependentsFailed={dependentsFailed}
              dependentLabels={blocking ? blocking.labels : dependentLabels}
              dependentNotices={dependentNotices}
              error={error}
              onConfirm={confirmDelete}
              confirmLabel={confirmLabel}
              highlightedDependents={blocking ? [] : highlightedDependents}
              dependentsLoaded={dependents !== null}
              blocking={blocking}
            />,
            document.body,
          )
        : null}
    </>
  );
}

/*
 * Overlay em portal no body: o gatilho fica dentro de `.glass-card`, cujo
 * `backdrop-filter` cria containing block e quebraria o `fixed` do overlay.
 */
function Overlay({
  pending,
  onClose,
  entityName,
  description,
  loadingDependents,
  dependentEntries,
  dependentsFailed,
  dependentLabels,
  dependentNotices,
  error,
  onConfirm,
  confirmLabel,
  highlightedDependents,
  dependentsLoaded,
  blocking,
}: {
  pending: boolean;
  onClose: () => void;
  entityName: string;
  description?: string;
  loadingDependents: boolean;
  dependentEntries: [string, DependentValue][];
  dependentsFailed: boolean;
  dependentLabels?: Record<string, string>;
  dependentNotices?: Record<string, string>;
  error: string | null;
  onConfirm: () => void;
  confirmLabel: string;
  highlightedDependents: string[];
  dependentsLoaded: boolean;
  blocking: Blocking | null;
}) {
  const ordered = [
    ...dependentEntries.filter(([key]) => !highlightedDependents.includes(key)),
    ...dependentEntries.filter(([key]) => highlightedDependents.includes(key)),
  ];
  const titleId = useId();
  const descriptionId = useId();
  return (
    <div
      onClick={() => !pending && onClose()}
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-md"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onClick={(e) => e.stopPropagation()}
        className="animate-modal-pop flex w-full max-w-md flex-col gap-4 rounded-[20px] border border-white/80 bg-white/95 p-6 shadow-2xl backdrop-blur-xl"
      >
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-red-500/15 text-red-600">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </div>
          <div>
            <h3 id={titleId} className="text-text text-base font-extrabold sm:text-lg">
              {blocking
                ? blocking.title
                : `Excluir ${stripTrailingPunctuation(entityName)}?`}
            </h3>
            {blocking ? (
              <p
                id={descriptionId}
                role="alert"
                className="mt-1 text-xs leading-relaxed font-semibold text-red-700 sm:text-sm"
              >
                {blocking.message}
              </p>
            ) : (
              <p
                id={descriptionId}
                className="text-text-subtle mt-1 text-xs leading-relaxed sm:text-sm"
              >
                {description ??
                  "Esta ação é permanente. Os registros vinculados são removidos em cascata."}
              </p>
            )}
          </div>
        </div>

        {loadingDependents ? (
          <div className="text-text-subtle flex items-center gap-2 px-1 text-xs">
            <div className="h-3 w-3 animate-spin rounded-full border-2 border-red-500 border-t-transparent" />
            <span>Verificando vinculações…</span>
          </div>
        ) : dependentEntries.length > 0 ? (
          <ul className="rounded-card flex flex-col gap-1.5 border border-amber-300/40 bg-amber-500/10 px-5 py-3 text-xs text-amber-900">
            {ordered.map(([key, value]) => (
              <DependentItem
                key={key}
                label={dependentLabels?.[key] ?? key}
                notice={dependentNotices?.[key]}
                value={value}
                highlight={highlightedDependents.includes(key)}
              />
            ))}
          </ul>
        ) : dependentsFailed ? (
          <p role="alert" className="text-xs font-semibold text-amber-800">
            Não foi possível verificar as vinculações.
          </p>
        ) : dependentsLoaded ? (
          <p className="text-text-subtle px-1 text-xs">Nenhum registro vinculado.</p>
        ) : null}

        {error ? <p className="text-xs font-semibold text-red-600">{error}</p> : null}

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-black/5 pt-3">
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="glass-panel text-text-muted hover:text-text cursor-pointer rounded-[12px] px-4 py-2 text-xs font-bold transition-all disabled:opacity-50 sm:text-sm"
          >
            Cancelar
          </button>
          {blocking ? (
            blocking.content
          ) : (
            <button
              type="button"
              onClick={onConfirm}
              disabled={pending || loadingDependents}
              className="cursor-pointer rounded-[12px] bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-md shadow-red-500/20 transition-all hover:bg-red-700 disabled:opacity-50 sm:text-sm"
            >
              {confirmButtonLabel(pending, loadingDependents, confirmLabel)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
