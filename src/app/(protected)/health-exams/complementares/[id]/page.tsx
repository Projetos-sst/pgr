import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { medicineErrorLabel } from "@/shared/domains/medicine/error-messages";
import {
  RESULT_RECEIPT_DELIVERED_BY_LABELS,
  RESULT_RECEIPT_EVIDENCE_LABELS,
  RESULT_RECEIPT_METHOD_LABELS,
  STANDALONE_NO_ASO_NOTICE,
  STANDALONE_RESULT_STATUS_LABELS,
} from "@/shared/domains/medicine/standalone-procedures";
import { listClinicOptionsAction } from "@/shared/server/actions/medicine/clinics";
import { getStandaloneProcedureAction } from "@/shared/server/actions/medicine/standalone-procedures";

import { PageHeader } from "../../../_ui/list";
import { ListErrorState } from "../../../_ui/list-error-state";
import { HealthExamIcon } from "../../_components/health-exam-icon";
import {
  AnnulStandaloneForm,
  ResultReceiptEvidenceButton,
  ResultReceiptForm,
  ResultStatusForm,
  VoidResultReceiptForm,
} from "../_components/standalone-controls";
import {
  StandaloneStateBadge,
  formatDateBr,
  formatDateTimeBrSp,
} from "../_components/standalone-state";

export const dynamic = "force-dynamic";

const KIND_LABEL = {
  delivered: "Entrega do resultado",
  physical_copy_requested: "Pedido de via física",
  voided: "Correção de registro",
} as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="glass-card flex flex-col gap-3 rounded-[20px] p-6">
      <h2 className="text-text text-base font-extrabold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

/** Detalhe do complementar avulso: situação, entrega do resultado, recibos e anulação. */
export default async function StandaloneProcedurePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const [result, clinicsResult] = await Promise.all([
    getStandaloneProcedureAction(id),
    listClinicOptionsAction(),
  ]);
  const backHref = "/health-exams/complementares";

  if (!result.ok) {
    if (result.error.code === "NOT_FOUND" || result.error.code === "VALIDATION")
      notFound();
    return (
      <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
        <PageHeader
          backHref={backHref}
          icon={<HealthExamIcon />}
          title="Complementar sem exame clínico"
        />
        <ListErrorState
          code={medicineErrorLabel(result.error.code)}
          title={
            result.error.code === "FORBIDDEN"
              ? "Acesso restrito"
              : "Não foi possível carregar o registro"
          }
          description={
            result.error.code === "FORBIDDEN"
              ? "Só a equipe do escritório, com a Medicina habilitada na empresa, consulta este registro."
              : "Tente novamente."
          }
          retryHref={`${backHref}/${id}`}
        />
      </div>
    );
  }

  const p = result.data;
  const annulled = p.annulledAt !== null;
  const clinics = clinicsResult.ok
    ? clinicsResult.data.map((c) => ({ value: c.id, label: c.name }))
    : [];
  const voided = new Set(
    p.receipts.filter((r) => r.kind === "voided").map((r) => r.voidsId),
  );

  return (
    <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
      <PageHeader
        backHref={backHref}
        icon={<HealthExamIcon />}
        title={`${p.procedureCode} · ${p.procedureName}`}
        description={`${p.employeeName} — ${p.companyName}`}
        action={<StandaloneStateBadge state={p.summary.state} />}
      />

      <p className="rounded-field text-text border border-[rgba(120,120,150,0.18)] bg-white/50 px-4 py-3 text-[13px] font-semibold">
        {STANDALONE_NO_ASO_NOTICE} O resultado não é guardado nem interpretado aqui.
      </p>

      {annulled ? (
        <div
          role="status"
          className="rounded-field border border-red-300 bg-red-50/80 px-4 py-3 text-[13px] text-red-800"
        >
          <strong>Registro anulado em {formatDateTimeBrSp(p.annulledAt!)}.</strong>{" "}
          Motivo: {p.annulmentReason}. Os recibos continuam no histórico; nada novo é
          registrado.
        </div>
      ) : null}

      {p.summary.physicalCopyPending ? (
        <div
          role="status"
          className="rounded-field border border-amber-300 bg-amber-50/80 px-4 py-3 text-[13px] text-amber-900"
        >
          O trabalhador pediu a via física do resultado e ela ainda não foi entregue.
        </div>
      ) : null}

      <Section title="Registro">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
          <div>
            <dt className="text-text-subtle">Realizado em</dt>
            <dd className="text-text font-semibold">{formatDateBr(p.performedAt)}</dd>
          </div>
          <div>
            <dt className="text-text-subtle">Situação do resultado</dt>
            <dd className="text-text font-semibold">
              {STANDALONE_RESULT_STATUS_LABELS[p.resultStatus]}
              {p.resultAvailableOn ? ` desde ${formatDateBr(p.resultAvailableOn)}` : ""}
            </dd>
          </div>
          <div>
            <dt className="text-text-subtle">Clínica</dt>
            <dd className="text-text font-semibold">{p.clinicName ?? "—"}</dd>
          </div>
        </dl>
        {annulled ? null : (
          <ResultStatusForm
            id={p.id}
            resultStatus={p.resultStatus}
            resultAvailableOn={p.resultAvailableOn}
            clinicId={p.clinicId}
            clinics={clinics}
            resultLocked={p.summary.delivered}
          />
        )}
      </Section>

      {annulled ? null : (
        <Section title="Registrar entrega do resultado ou pedido de via física">
          <ResultReceiptForm
            procedureId={p.id}
            deliveryBlockedReason={p.summary.deliveryBlockedReason}
          />
        </Section>
      )}

      <Section title="Histórico de entrega">
        {p.receipts.length === 0 ? (
          <p className="text-text-muted text-[13px]">
            Nenhuma entrega ou pedido registrado.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {p.receipts.map((r) => {
              const corrected = voided.has(r.id);
              return (
                <li
                  key={r.id}
                  className="rounded-field flex flex-col gap-1 border border-[rgba(120,120,150,0.18)] px-4 py-3 text-[13px]"
                >
                  <span className="text-text font-semibold">
                    {KIND_LABEL[r.kind]} · {formatDateTimeBrSp(r.occurredAt)}
                    {corrected ? (
                      <span className="ml-2 text-amber-900">(corrigido)</span>
                    ) : null}
                  </span>
                  {r.kind === "delivered" ? (
                    <span className="text-text-muted">
                      {r.method ? RESULT_RECEIPT_METHOD_LABELS[r.method] : ""}
                      {r.channelDescription ? ` (${r.channelDescription})` : ""} ·
                      entregue por {r.deliveredByName}
                      {r.deliveredByKind
                        ? ` (${RESULT_RECEIPT_DELIVERED_BY_LABELS[r.deliveredByKind]})`
                        : ""}
                      {" · "}
                      {r.evidenceKind
                        ? RESULT_RECEIPT_EVIDENCE_LABELS[r.evidenceKind]
                        : "sem comprovante anexado"}
                    </span>
                  ) : null}
                  {r.kind === "voided" ? (
                    <span className="text-text-muted">Motivo: {r.voidReason}</span>
                  ) : null}
                  <span className="flex flex-wrap items-center gap-3">
                    {r.kind === "delivered" ? (
                      <a
                        href={`/api/v1/result-receipts/${r.id}/pdf`}
                        className="text-primary text-xs font-semibold underline"
                      >
                        Baixar recibo (PDF)
                      </a>
                    ) : null}
                    {r.hasEvidence ? <ResultReceiptEvidenceButton id={r.id} /> : null}
                    {!annulled && r.kind !== "voided" && !corrected ? (
                      <VoidResultReceiptForm procedureId={p.id} receiptId={r.id} />
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-text-subtle text-xs">
          O recibo em PDF traz uma linha para a assinatura à mão do trabalhador. Depois de
          assinado, anexe o recibo digitalizado à entrega (nunca o laudo).
        </p>
      </Section>

      {annulled ? null : (
        <Section title="Anulação">
          <AnnulStandaloneForm id={p.id} />
        </Section>
      )}
    </div>
  );
}
