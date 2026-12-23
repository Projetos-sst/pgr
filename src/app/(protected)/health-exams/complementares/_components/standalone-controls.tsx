"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  RESULT_RECEIPT_DELIVERED_BY_KINDS,
  RESULT_RECEIPT_DELIVERED_BY_LABELS,
  RESULT_RECEIPT_EVIDENCE_KINDS,
  RESULT_RECEIPT_EVIDENCE_LABELS,
  RESULT_RECEIPT_EVIDENCE_WARNING,
  RESULT_RECEIPT_METHOD_LABELS,
  RESULT_RECEIPT_METHODS,
  STANDALONE_RESULT_STATUS_LABELS,
  STANDALONE_RESULT_STATUSES,
} from "@/shared/domains/medicine/standalone-procedures";
import {
  annulStandaloneProcedureAction,
  createStandaloneProcedureAction,
  getResultReceiptEvidenceAction,
  recordResultReceiptAction,
  updateStandaloneProcedureAction,
  voidResultReceiptAction,
} from "@/shared/server/actions/medicine/standalone-procedures";
import { searchEmployeeOptionsAction } from "@/shared/server/actions/pgr/employees";

import { Combobox, type ComboboxSearch } from "../../../_ui/combobox";

import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

// Complementar sem exame clínico e recibo de entrega do resultado (NOB-110, F2d; NR-7 7.5.19.3).
// Nada aqui guarda o resultado, interpreta, emite alerta, ASO ou aptidão.

type Option = { value: string; label: string };

const describeProcedure = pathDescriber({
  fields: {
    employeeId: "Trabalhador",
    code: "Código do procedimento",
    otherDescription: "Descrição",
    performedAt: "Data de realização",
    clinicId: "Clínica",
    resultStatus: "Situação do resultado",
    resultAvailableOn: "Data do resultado disponível",
  },
});

const describeReceipt = pathDescriber({
  fields: {
    kind: "O que registrar",
    occurredAt: "Data e hora",
    method: "Método",
    channelDescription: "Canal usado",
    deliveredByKind: "Quem entregou",
    deliveredByName: "Nome de quem entregou",
    evidenceKind: "Tipo do comprovante",
    reason: "Motivo",
  },
});

const PROCEDURE_SLOTS = [
  "employeeId",
  "code",
  "otherDescription",
  "performedAt",
  "clinicId",
  "resultStatus",
  "resultAvailableOn",
] as const;

const statusOptions: Option[] = STANDALONE_RESULT_STATUSES.map((value) => ({
  value,
  label: STANDALONE_RESULT_STATUS_LABELS[value],
}));

function text(fd: FormData, name: string): string | undefined {
  const value = fd.get(name);
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/**
 * §18: trabalhador com busca no servidor, só de empresas com a Medicina habilitada. Antes era
 * uma lista com `pageSize: 200`, cortada em silêncio em 100 (`PAGE_SIZE_MAX`).
 */
const searchMedicineEmployees: ComboboxSearch = (input) =>
  searchEmployeeOptionsAction({ ...input, module: "medicine" });

/** Registro do complementar feito sem exame clínico. Só datas e situação; nunca o resultado. */
export function StandaloneProcedureForm({
  clinics,
  employeeId,
}: {
  clinics: readonly Option[];
  employeeId?: string;
}) {
  const router = useRouter();
  const { pending, feedback, run } = useActionFeedback({ describe: describeProcedure });
  const fields = feedback.fields;
  const [resultStatus, setResultStatus] = useState("pending");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        createStandaloneProcedureAction({
          employeeId: fd.get("employeeId") ?? "",
          code: fd.get("code") ?? "",
          otherDescription: text(fd, "otherDescription"),
          performedAt: fd.get("performedAt") ?? "",
          clinicId: text(fd, "clinicId") ?? null,
          resultStatus,
          resultAvailableOn:
            resultStatus === "available" ? text(fd, "resultAvailableOn") : undefined,
        }),
      {
        slots: PROCEDURE_SLOTS,
        refresh: false,
        onOk: (result) =>
          router.push(
            `/health-exams/complementares/${(result.data as { id: string }).id}`,
          ),
      },
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <Combobox
        label="Trabalhador"
        name="employeeId"
        required
        search={searchMedicineEmployees}
        defaultValue={employeeId ?? ""}
        placeholder="Digite o nome ou a matrícula"
        emptyMessage="Nenhum trabalhador de empresa com o módulo Medicina habilitado."
        error={fields.employeeId}
      />
      <TextField
        label="Código do procedimento (Tabela 27; o exame clínico 0295 não entra aqui)"
        name="code"
        required
        isMono
        error={fields.code}
      />
      <TextField
        label="Descrição (só para o código 9999)"
        name="otherDescription"
        error={fields.otherDescription}
      />
      <TextField
        label="Data de realização"
        name="performedAt"
        type="date"
        required
        error={fields.performedAt}
      />
      <SelectField
        label="Clínica (opcional)"
        name="clinicId"
        emptyLabel="Sem clínica"
        options={[...clinics]}
        error={fields.clinicId}
      />
      <SelectField
        label="Situação do resultado"
        name="resultStatus"
        required
        value={resultStatus}
        onChange={setResultStatus}
        options={statusOptions}
        error={fields.resultStatus}
      />
      {resultStatus === "available" ? (
        <TextField
          label="Data em que o resultado ficou disponível"
          name="resultAvailableOn"
          type="date"
          required
          error={fields.resultAvailableOn}
        />
      ) : null}
      <SubmitButton pending={pending} label="Registrar complementar" />
    </form>
  );
}

/** Situação do resultado e clínica. Depois da entrega, a situação e a data não mudam. */
export function ResultStatusForm({
  id,
  resultStatus: initialStatus,
  resultAvailableOn,
  clinicId,
  clinics,
  resultLocked,
}: {
  id: string;
  resultStatus: string;
  resultAvailableOn: string | null;
  clinicId: string | null;
  clinics: readonly Option[];
  /** Entrega registrada: só a clínica pode mudar. */
  resultLocked: boolean;
}) {
  const { pending, feedback, succeeded, run } = useActionFeedback({
    describe: describeProcedure,
  });
  const fields = feedback.fields;
  const [resultStatus, setResultStatus] = useState(initialStatus);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const clinic = text(fd, "clinicId") ?? null;
    run(
      () =>
        updateStandaloneProcedureAction(
          id,
          resultLocked
            ? // Mesma situação e data (sem mudança): só a clínica muda.
              {
                resultStatus: initialStatus,
                resultAvailableOn: resultAvailableOn ?? undefined,
                clinicId: clinic,
              }
            : {
                resultStatus,
                resultAvailableOn:
                  resultStatus === "available"
                    ? text(fd, "resultAvailableOn")
                    : undefined,
                clinicId: clinic,
              },
        ),
      { slots: ["resultStatus", "resultAvailableOn", "clinicId"] },
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      {succeeded ? (
        <p role="status" className="text-[13px] text-emerald-800">
          Alteração registrada.
        </p>
      ) : null}
      <FormError message={feedback.formError} details={feedback.details} />
      {resultLocked ? (
        <p className="text-text-muted text-[13px]">
          O resultado já foi entregue: a situação e a data do resultado não mudam. Corrija
          a entrega antes, se ela foi registrada por engano.
        </p>
      ) : (
        <>
          <SelectField
            label="Situação do resultado"
            name="resultStatus"
            required
            value={resultStatus}
            onChange={setResultStatus}
            options={statusOptions}
            error={fields.resultStatus}
          />
          {resultStatus === "available" ? (
            <TextField
              label="Data em que o resultado ficou disponível"
              name="resultAvailableOn"
              type="date"
              required
              defaultValue={resultAvailableOn}
              error={fields.resultAvailableOn}
            />
          ) : null}
        </>
      )}
      <SelectField
        label="Clínica"
        name="clinicId"
        emptyLabel="Sem clínica"
        defaultValue={clinicId ?? ""}
        options={[...clinics]}
        error={fields.clinicId}
      />
      <SubmitButton
        pending={pending}
        label={
          !resultLocked && initialStatus === "pending" && resultStatus === "available"
            ? "Marcar resultado disponível"
            : "Salvar alteração"
        }
      />
    </form>
  );
}

type ReceiptKind = "delivered" | "physical_copy_requested" | "";

/**
 * Entrega do resultado ao trabalhador ou pedido de via física. A entrega só é oferecida com o
 * resultado disponível (o motivo aparece quando não é); o pedido pode ser registrado sempre.
 */
export function ResultReceiptForm({
  procedureId,
  deliveryBlockedReason,
}: {
  procedureId: string;
  deliveryBlockedReason: string | null;
}) {
  const { pending, feedback, succeeded, run } = useActionFeedback({
    describe: describeReceipt,
  });
  const fields = feedback.fields;
  const [kind, setKind] = useState<ReceiptKind>("");
  const [method, setMethod] = useState("");
  const delivery = kind === "delivered";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const slots = [
      "kind",
      "occurredAt",
      ...(delivery
        ? ["method", "deliveredByKind", "deliveredByName", "evidenceKind"]
        : []),
      ...(delivery && method === "digital_copy" ? ["channelDescription"] : []),
    ];
    run(() => recordResultReceiptAction(procedureId, data), {
      slots,
      onOk: () => {
        form.reset();
        setKind("");
        setMethod("");
      },
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      {succeeded ? (
        <p role="status" className="text-[13px] text-emerald-800">
          Registro incluído no histórico.
        </p>
      ) : null}
      <FormError message={feedback.formError} details={feedback.details} />
      {deliveryBlockedReason ? (
        <p className="text-[13px] text-amber-900">{deliveryBlockedReason}</p>
      ) : null}
      <SelectField
        label="O que registrar"
        name="kind"
        required
        value={kind}
        onChange={(v) => setKind(v as ReceiptKind)}
        options={[
          ...(deliveryBlockedReason
            ? []
            : [{ value: "delivered", label: "Entrega do resultado ao trabalhador" }]),
          {
            value: "physical_copy_requested",
            label: "Pedido de via física pelo trabalhador",
          },
        ]}
        error={fields.kind}
      />
      {delivery ? (
        <>
          <SelectField
            label="Método"
            name="method"
            required
            value={method}
            onChange={setMethod}
            options={RESULT_RECEIPT_METHODS.map((value) => ({
              value,
              label: RESULT_RECEIPT_METHOD_LABELS[value],
            }))}
            error={fields.method}
          />
          {method === "digital_copy" ? (
            <TextField
              label="Canal usado (ex.: e-mail pessoal informado pelo trabalhador)"
              name="channelDescription"
              required
              error={fields.channelDescription}
            />
          ) : null}
          <SelectField
            label="Quem entregou"
            name="deliveredByKind"
            required
            options={RESULT_RECEIPT_DELIVERED_BY_KINDS.map((value) => ({
              value,
              label: RESULT_RECEIPT_DELIVERED_BY_LABELS[value],
            }))}
            error={fields.deliveredByKind}
          />
          <TextField
            label="Nome de quem entregou"
            name="deliveredByName"
            required
            error={fields.deliveredByName}
          />
        </>
      ) : null}
      <TextField
        label="Data e hora (horário de Brasília)"
        name="occurredAt"
        type="datetime-local"
        required
        error={fields.occurredAt}
      />
      {delivery ? (
        <>
          <p className="text-[13px] font-semibold text-amber-900">
            {RESULT_RECEIPT_EVIDENCE_WARNING}
          </p>
          <SelectField
            label="Tipo do comprovante anexado (se houver)"
            name="evidenceKind"
            emptyLabel="Sem comprovante anexado"
            options={RESULT_RECEIPT_EVIDENCE_KINDS.map((value) => ({
              value,
              label: RESULT_RECEIPT_EVIDENCE_LABELS[value],
            }))}
            error={fields.evidenceKind}
          />
          <label className="text-text block text-sm font-semibold">
            Comprovante (PDF, JPEG ou PNG, até 10 MB)
            <input
              type="file"
              name="evidence"
              accept="application/pdf,image/jpeg,image/png"
              className="mt-1 block text-sm"
            />
          </label>
        </>
      ) : null}
      <SubmitButton pending={pending} label="Registrar" />
    </form>
  );
}

/** Corrige um registro anterior, com motivo; o original continua no histórico. */
export function VoidResultReceiptForm({
  procedureId,
  receiptId,
}: {
  procedureId: string;
  receiptId: string;
}) {
  const [open, setOpen] = useState(false);
  const { pending, feedback, run } = useActionFeedback({ describe: describeReceipt });
  if (!open)
    return (
      <button
        type="button"
        className="text-xs font-semibold text-amber-900 underline"
        onClick={() => setOpen(true)}
      >
        Corrigir registro
      </button>
    );
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const reason = new FormData(event.currentTarget).get("reason");
        run(() => voidResultReceiptAction(procedureId, receiptId, { reason }), {
          slots: ["reason"],
          onOk: () => setOpen(false),
        });
      }}
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <TextAreaField
        label="Motivo da correção"
        name="reason"
        required
        rows={2}
        error={feedback.fields.reason}
      />
      <SubmitButton pending={pending} label="Registrar correção" />
    </form>
  );
}

/** Abre o comprovante por URL assinada curta. */
export function ResultReceiptEvidenceButton({ id }: { id: string }) {
  const { pending, feedback, run } = useActionFeedback();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="text-primary text-xs font-semibold underline disabled:opacity-60"
        onClick={() =>
          run(() => getResultReceiptEvidenceAction(id), {
            refresh: false,
            onOk: (result) =>
              window.open(result.data.url, "_blank", "noopener,noreferrer"),
          })
        }
      >
        {pending ? "Abrindo…" : "Ver comprovante"}
      </button>
      {feedback.formError ? (
        <span role="alert" className="text-xs text-red-700">
          {feedback.formError}
        </span>
      ) : null}
    </span>
  );
}

/** Anulação auditada (no lugar da exclusão): com motivo; os recibos continuam no histórico. */
export function AnnulStandaloneForm({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const { pending, feedback, run } = useActionFeedback({
    describe: pathDescriber({ fields: { reason: "Motivo da anulação" } }),
  });
  if (!open)
    return (
      <button
        type="button"
        className="w-fit text-[13px] font-semibold text-red-700 underline"
        onClick={() => setOpen(true)}
      >
        Anular este registro
      </button>
    );
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const reason = new FormData(event.currentTarget).get("reason");
        run(() => annulStandaloneProcedureAction(id, { reason }), {
          slots: ["reason"],
          onOk: () => setOpen(false),
        });
      }}
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <p className="text-text-muted text-[13px]">
        A anulação não apaga nada: o registro e os recibos ficam no histórico, e nada novo
        é registrado nele.
      </p>
      <TextAreaField
        label="Motivo da anulação"
        name="reason"
        required
        rows={2}
        error={feedback.fields.reason}
      />
      <SubmitButton pending={pending} label="Anular registro" />
    </form>
  );
}
