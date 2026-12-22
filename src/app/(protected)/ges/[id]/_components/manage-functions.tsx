"use client";

import { useRouter } from "next/navigation";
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

import { Button } from "../../../_ui/button";
import { FieldHint } from "../../../_ui/field-hint";
import { FormError, SelectField, TextField } from "../../../_ui/form";
import { CreateJobRoleDialog } from "./create-job-role-dialog";

type ListState<T> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ok"; rows: T[] };

export function ManageFunctions({
  gesId,
  companyId,
  informedExposed = null,
}: {
  gesId: string;
  companyId: string;
  informedExposed?: number | null;
}) {
  const router = useRouter();
  const [linkedState, setLinkedState] = useState<ListState<GesJobRoleItem>>({
    status: "loading",
  });
  const [availableState, setAvailableState] = useState<ListState<JobRoleOption>>({
    status: "loading",
  });
  const [error, setError] = useState<string | null>(null);
  const [newJobRoleId, setNewJobRoleId] = useState("");
  const [newWorkerCount, setNewWorkerCount] = useState("1");
  const [creating, setCreating] = useState(false);
  const [pending, startTransition] = useTransition();

  const reload = useCallback(() => {
    startTransition(async () => {
      const [linkedResult, availableResult] = await Promise.all([
        listGesJobRolesAction(gesId),
        listAvailableJobRolesAction(gesId),
      ]);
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
  const loading = linkedState.status === "loading" || availableState.status === "loading";
  const noneAvailable =
    !loadFailed && availableState.status === "ok" && available.length === 0;

  function afterMutation() {
    reload();
    router.refresh();
  }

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
      afterMutation();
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
      afterMutation();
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
      afterMutation();
    });
  }

  return (
    <section id="funcoes" className="glass-card flex scroll-mt-24 flex-col gap-4 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-text text-lg font-semibold">Funções vinculadas</h2>
        {linkedState.status === "ok" ? (
          <span className="text-text-muted text-sm">
            {informedExposed === null ? (
              <>
                Trabalhadores expostos: <strong>{exposedWorkers}</strong>
              </>
            ) : (
              <>
                Soma das funções: <strong>{exposedWorkers}</strong> · informado no ajuste:{" "}
                <strong>{informedExposed}</strong>
              </>
            )}
          </span>
        ) : null}
      </header>

      <FieldHint>{GES_FIELD_HINTS.functions}</FieldHint>

      <FormError message={error} />

      {loadFailed ? (
        <div
          role="alert"
          className="rounded-card flex flex-wrap items-center gap-3 border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        >
          <span>Não foi possível carregar as funções deste GES.</span>
          <Button label="Tentar novamente" variant="secondary" onClick={reload} />
        </div>
      ) : null}

      {linkedState.status === "loading" ? (
        <p className="text-text-subtle text-sm">Carregando funções…</p>
      ) : linkedState.status === "ok" && linked.length === 0 ? (
        <p className="text-text-subtle text-sm">
          Nenhuma função vinculada. O GES fica com 0 trabalhadores expostos.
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
            : "Todas as funções da empresa já estão vinculadas a este GES."}
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-3 border-t border-white/50 pt-4">
        <div className="min-w-48 flex-1">
          <SelectField
            label="Adicionar função"
            name="newJobRoleId"
            value={newJobRoleId}
            onChange={setNewJobRoleId}
            disabled={available.length === 0}
            options={available.map((opt) => ({
              value: opt.jobRoleId,
              label: opt.title,
            }))}
          />
        </div>
        <div className="w-32">
          <TextField
            label="Nº de trabalhadores"
            name="newWorkerCount"
            type="number"
            value={newWorkerCount}
            onChange={setNewWorkerCount}
          />
        </div>
        <div className="flex flex-wrap gap-3">
          <Button
            label="Adicionar"
            onClick={addLink}
            disabled={pending || !newJobRoleId}
          />
          {!loading && !loadFailed ? (
            <Button
              label="Criar função"
              variant="secondary"
              onClick={() => setCreating(true)}
            />
          ) : null}
        </div>
      </div>

      <CreateJobRoleDialog
        open={creating}
        gesId={gesId}
        companyId={companyId}
        onClose={() => setCreating(false)}
        onCreated={afterMutation}
      />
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
  const changed = count !== String(item.workerCount);
  return (
    <li className="glass-panel rounded-card flex flex-wrap items-end gap-3 px-3 py-2">
      <span className="text-text basis-full self-center font-medium sm:min-w-32 sm:flex-1 sm:basis-auto">
        {item.title}
      </span>
      <div className="w-full sm:w-40">
        <TextField
          label="Nº de trabalhadores"
          accessibleLabel={`Nº de trabalhadores de ${item.title}`}
          name={`workerCount-${item.id}`}
          type="number"
          value={count}
          onChange={setCount}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <Button
          label="Salvar"
          variant="secondary"
          onClick={() => onSave(item.id, count)}
          disabled={pending || !changed}
        />
        <Button
          label="Remover"
          variant="secondary"
          onClick={() => onRemove(item.id)}
          disabled={pending}
        />
      </div>
    </li>
  );
}
