"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";

import {
  addGesJobRoleAction,
  listAvailableJobRolesAction,
  listGesJobRolesAction,
  removeGesJobRoleAction,
  updateGesJobRoleAction,
} from "@/shared/server/actions/pgr/ges";
import type { GesJobRoleItem, JobRoleOption } from "@/shared/domains/pgr/ges";
import { GES_FIELD_HINTS } from "@/shared/domains/pgr/field-hints";

import { FieldHint } from "../../../_ui/field-hint";
import { withOnboarding } from "../../../_ui/after-save";

type ListState<T> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ok"; rows: T[] };

export function ManageFunctions({
  gesId,
  companyId,
  onboarding = false,
}: {
  gesId: string;
  companyId: string;
  /** GES aberto pela Trilha (`?onboarding=1`): a volta da função nova mantém a Trilha. */
  onboarding?: boolean;
}) {
  const [linkedState, setLinkedState] = useState<ListState<GesJobRoleItem>>({
    status: "loading",
  });
  const [availableState, setAvailableState] = useState<ListState<JobRoleOption>>({
    status: "loading",
  });
  const [error, setError] = useState<string | null>(null);
  const [newJobRoleId, setNewJobRoleId] = useState("");
  const [newWorkerCount, setNewWorkerCount] = useState("1");
  const [pending, startTransition] = useTransition();

  const reload = useCallback(() => {
    startTransition(async () => {
      const [linkedResult, availableResult] = await Promise.all([
        listGesJobRolesAction(gesId),
        listAvailableJobRolesAction(gesId),
      ]);
      // Falha de leitura nunca vira "nenhuma função" (erro ≠ vazio).
      setLinkedState(
        linkedResult.ok ? { status: "ok", rows: linkedResult.data } : { status: "error" },
      );
      setAvailableState(
        availableResult.ok
          ? { status: "ok", rows: availableResult.data }
          : { status: "error" },
      );
    });
  }, [gesId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const linked = linkedState.status === "ok" ? linkedState.rows : [];
  const available = availableState.status === "ok" ? availableState.rows : [];
  const exposedWorkers = linked.reduce((sum, item) => sum + item.workerCount, 0);
  const loadFailed = linkedState.status === "error" || availableState.status === "error";
  // Só afirma "sem funções" com as duas leituras em mãos: com erro em qualquer uma, o
  // alerta basta (erro ≠ vazio).
  const noneAvailable =
    !loadFailed && availableState.status === "ok" && available.length === 0;
  // A função nova já nasce vinculada a este GES (o formulário de função aceita o GES).
  const newJobRoleHref = `/job-roles/new?companyId=${encodeURIComponent(
    companyId,
  )}&gesId=${encodeURIComponent(gesId)}&returnTo=${encodeURIComponent(
    `${withOnboarding(`/ges/${gesId}/edit`, onboarding)}#funcoes`,
  )}`;

  function addLink() {
    if (!newJobRoleId) return;
    setError(null);
    startTransition(async () => {
      const result = await addGesJobRoleAction({
        gesId,
        jobRoleId: newJobRoleId,
        workerCount: newWorkerCount,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setNewJobRoleId("");
      setNewWorkerCount("1");
      reload();
    });
  }

  function saveWorkerCount(id: string, workerCount: string) {
    setError(null);
    startTransition(async () => {
      const result = await updateGesJobRoleAction(id, gesId, { workerCount });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      reload();
    });
  }

  function removeLink(id: string) {
    setError(null);
    startTransition(async () => {
      const result = await removeGesJobRoleAction(id, gesId);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      reload();
    });
  }

  return (
    <section id="funcoes" className="glass-card flex scroll-mt-24 flex-col gap-4 p-4">
      <header className="flex items-center justify-between">
        <h2 className="text-text text-lg font-semibold">Funções vinculadas</h2>
        <span className="text-text-muted text-sm">
          Expostos (soma): <strong>{exposedWorkers}</strong>
        </span>
      </header>

      <FieldHint>{GES_FIELD_HINTS.functions}</FieldHint>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      {loadFailed ? (
        <p
          role="alert"
          className="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        >
          Não foi possível carregar as funções deste GES.{" "}
          <button type="button" onClick={reload} className="font-semibold underline">
            Tentar novamente
          </button>
        </p>
      ) : null}

      {linkedState.status === "loading" ? (
        <p className="text-text-subtle text-sm">Carregando funções…</p>
      ) : linkedState.status === "ok" && linked.length === 0 ? (
        <p className="text-text-subtle text-sm">
          Nenhuma função vinculada (expostos = 0).
        </p>
      ) : linked.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {linked.map((item) => (
            <LinkedRow
              key={item.id}
              item={item}
              pending={pending}
              onSave={saveWorkerCount}
              onRemove={removeLink}
            />
          ))}
        </ul>
      ) : null}

      {noneAvailable ? (
        <p className="text-text-muted text-sm">
          {linked.length === 0
            ? "A empresa deste GES ainda não tem funções cadastradas."
            : "Todas as funções da empresa já estão vinculadas a este GES."}{" "}
          <Link href={newJobRoleHref} className="text-primary font-semibold underline">
            Criar função
          </Link>
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-3 border-t border-white/50 pt-4">
        <label className="flex flex-col gap-1">
          <span className="text-text-muted text-sm font-medium">Adicionar função</span>
          <select
            value={newJobRoleId}
            disabled={available.length === 0}
            onChange={(e) => setNewJobRoleId(e.target.value)}
            className="glass-input text-text rounded-card px-3 py-2 text-sm outline-none"
          >
            <option value="">— selecione —</option>
            {available.map((opt) => (
              <option key={opt.jobRoleId} value={opt.jobRoleId}>
                {opt.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-text-muted text-sm font-medium">Nº de trabalhadores</span>
          <input
            type="number"
            min={1}
            value={newWorkerCount}
            onChange={(e) => setNewWorkerCount(e.target.value)}
            className="glass-input text-text rounded-card w-32 px-3 py-2 text-sm outline-none"
          />
        </label>
        <button
          type="button"
          onClick={addLink}
          disabled={pending || !newJobRoleId}
          className="btn-primary rounded-pill px-5 py-2 text-sm font-semibold disabled:opacity-50"
        >
          Adicionar
        </button>
      </div>
    </section>
  );
}

function LinkedRow({
  item,
  pending,
  onSave,
  onRemove,
}: {
  item: GesJobRoleItem;
  pending: boolean;
  onSave: (id: string, workerCount: string) => void;
  onRemove: (id: string) => void;
}) {
  const [count, setCount] = useState(String(item.workerCount));
  return (
    <li className="glass-panel rounded-card flex flex-wrap items-center gap-3 px-3 py-2">
      <span className="text-text flex-1 font-medium">{item.title}</span>
      <input
        type="number"
        min={1}
        value={count}
        onChange={(e) => setCount(e.target.value)}
        className="glass-input text-text rounded-card w-24 px-2 py-1 text-sm outline-none"
      />
      <button
        type="button"
        onClick={() => onSave(item.id, count)}
        disabled={pending}
        className="glass-panel text-text-muted rounded-card hover:text-text px-3 py-1 text-sm font-semibold transition-colors disabled:opacity-50"
      >
        Salvar
      </button>
      <button
        type="button"
        onClick={() => onRemove(item.id)}
        disabled={pending}
        className="rounded-card border border-red-300 px-3 py-1 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50"
      >
        Remover
      </button>
    </li>
  );
}
