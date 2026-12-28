"use client";

import { useState, useTransition } from "react";

import { createJobRoleAction } from "@/shared/server/actions/pgr/job-roles";

import { ConfirmModal } from "../../../_ui/confirm-modal";
import { FormError, TextField } from "../../../_ui/form";

const FIELD_NAMES = ["title", "cbo", "sector", "workerCount"];
const DUPLICATE_MESSAGE =
  "Já existe uma função com esse nome nesta empresa. Se ela ainda não estiver no GES, escolha em Adicionar função.";
const WORKER_COUNT_MESSAGE = "Informe um número inteiro maior que zero.";

type FieldErrors = Record<string, string>;

function isValidWorkerCount(value: string): boolean {
  return /^\d+$/.test(value.trim()) && Number(value) > 0;
}

export function CreateJobRoleDialog({
  open,
  gesId,
  companyId,
  onClose,
  onCreated,
}: {
  open: boolean;
  gesId: string;
  companyId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [title, setTitle] = useState("");
  const [cbo, setCbo] = useState("");
  const [sector, setSector] = useState("");
  const [workerCount, setWorkerCount] = useState("1");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  function clear() {
    setTitle("");
    setCbo("");
    setSector("");
    setWorkerCount("1");
    setErrors({});
    setFormError(null);
    setDetails([]);
  }

  function cancel() {
    clear();
    onClose();
  }

  function confirm() {
    setFormError(null);
    setDetails([]);
    if (!isValidWorkerCount(workerCount)) {
      setErrors({ workerCount: WORKER_COUNT_MESSAGE });
      return;
    }
    setErrors({});
    startTransition(async () => {
      const result = await createJobRoleAction({
        companyId,
        title,
        cbo,
        sector,
        gesId,
        workerCount,
        isActive: "true",
      });
      if (result.ok) {
        clear();
        onClose();
        onCreated();
        return;
      }
      const fields = result.error.fields ?? {};
      const mapped: FieldErrors = {};
      for (const name of FIELD_NAMES) {
        if (fields[name]) mapped[name] = fields[name];
      }
      if (result.error.code === "DUPLICATE") mapped.title = DUPLICATE_MESSAGE;
      setErrors(mapped);
      const unmapped = Object.entries(fields)
        .filter(([name]) => !FIELD_NAMES.includes(name))
        .map(([, message]) => message);
      setDetails(unmapped);
      const explained = Object.keys(mapped).length > 0 || unmapped.length > 0;
      setFormError(explained ? null : result.error.message);
    });
  }

  return (
    <ConfirmModal
      open={open}
      variant="primary"
      title="Criar função"
      description="A função é criada na empresa deste GES e já fica vinculada a ele."
      confirmLabel="Criar e vincular"
      pending={pending}
      onConfirm={confirm}
      onCancel={cancel}
    >
      <div className="flex flex-col gap-3">
        <FormError message={formError} details={details} />
        <TextField
          label="Função"
          name="title"
          value={title}
          onChange={setTitle}
          required
          error={errors.title}
        />
        <TextField
          label="CBO"
          name="cbo"
          value={cbo}
          onChange={setCbo}
          placeholder="0000-00"
          error={errors.cbo}
        />
        <TextField
          label="Setor"
          name="sector"
          value={sector}
          onChange={setSector}
          error={errors.sector}
        />
        <TextField
          label="Nº de trabalhadores"
          name="workerCount"
          type="number"
          value={workerCount}
          onChange={setWorkerCount}
          error={errors.workerCount}
        />
      </div>
    </ConfirmModal>
  );
}
