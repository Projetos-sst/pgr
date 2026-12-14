import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatInstantDate } from "@/shared/dates";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import {
  getAnalyticalReportContextAction,
  getAnalyticalReportViewAction,
  listAnalyticalReportsAction,
  listReportPresentationAction,
} from "@/shared/server/actions/medicine/analytical-reports";

import {
  CIPA_SITUATION_LABELS,
  REPORT_MODALITY_LABELS,
  REPORT_PARTICIPANT_ROLE_LABELS,
  REPORT_PRESENTATION_STATE_LABELS,
  effectiveReportEventIds,
  type ReportParticipantRole,
} from "@/shared/domains/medicine/analytical-report-presentation";
import { PageHeader } from "../../../_ui/list";
import {
  DiscussionForm,
  FinalizeReportForm,
  PresentationForm,
  VoidReportEventForm,
} from "./presentation-controls";
import { ReportForm } from "./report-form";
import { ReportView } from "./report-view";

export const dynamic = "force-dynamic";

type ContextData = {
  issues?: { message: string }[];
  eligibility?: { eligible: boolean; basis: string } | null;
  workforce?:
    | {
        key: string;
        label: string;
        value: number | null;
        referenceDate: string;
        note: string | null;
      }[]
    | null;
  coordinatorChange?: { changed: boolean; basis: string } | null;
  totals?: {
    clinicalExams: number;
    unverifiedOrigin: number;
    complementaryExams: number;
    clinicalCodeIgnored?: number;
    cats: number;
  } | null;
};

/** Conferência antes de gerar: só totais da empresa, efetivo e pendências (nunca alínea c). */
function Conference({ ctx }: { ctx: ContextData }) {
  if (!ctx.totals) return null;
  return (
    <section
      aria-label="Conferência do período"
      className="flex flex-col gap-2 rounded-lg border border-black/10 p-3"
    >
      <h3 className="text-text font-semibold">Conferência do período sugerido</h3>
      <ul className="text-text-subtle grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
        <li>Exames clínicos no período: {ctx.totals.clinicalExams}</li>
        <li>Sem origem comprovada (fora da contagem): {ctx.totals.unverifiedOrigin}</li>
        <li>Exames complementares no período: {ctx.totals.complementaryExams}</li>
        <li>
          0295 lançado como complementar (fora): {ctx.totals.clinicalCodeIgnored ?? 0}
        </li>
        <li>CAT registradas no período: {ctx.totals.cats}</li>
        {(ctx.workforce ?? []).map((f) => (
          <li key={f.key}>
            {f.label}: {f.value === null ? "informação insuficiente" : f.value} (
            {f.referenceDate})
          </li>
        ))}
      </ul>
      {ctx.eligibility ? (
        <p className="text-text-subtle text-xs">7.6.6: {ctx.eligibility.basis}</p>
      ) : null}
      {ctx.coordinatorChange ? (
        <p
          className={
            ctx.coordinatorChange.changed
              ? "text-xs text-amber-900"
              : "text-text-subtle text-xs"
          }
        >
          {ctx.coordinatorChange.changed
            ? "Houve troca de médico responsável no período: declare a situação dos prontuários. "
            : ""}
          {ctx.coordinatorChange.basis}
        </p>
      ) : null}
      {ctx.issues?.length ? (
        <ul
          className="list-disc pl-5 text-xs text-amber-900"
          aria-label="Pendências do período"
        >
          {ctx.issues.map((i) => (
            <li key={i.message}>{i.message}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * Relatório analítico anual do PCMSO (NOB-154, NOB-168). Elaborado pelo médico coordenador a partir
 * dos dados reais; a equipe vê os números consolidados e as prévias, nunca dados individuais. A
 * versão finalizada pelo médico é apresentada e discutida com SST/CIPA (NR-7 7.6.5).
 */
export default async function AnalyticalReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const [reports, context, presentation] = await Promise.all([
    listAnalyticalReportsAction(id),
    getAnalyticalReportContextAction(id),
    listReportPresentationAction(id),
  ]);
  if (!reports.ok)
    return (
      <div className="flex flex-col gap-3 p-6">
        <p role="alert">{reports.error.message}</p>
      </div>
    );
  const latest = reports.data[0]
    ? await getAnalyticalReportViewAction(reports.data[0].id)
    : null;
  const ctx = context.ok ? (context.data as typeof context.data & ContextData) : null;
  const pres = presentation.ok ? presentation.data : null;
  const voidedIds = new Set(
    (pres?.events ?? []).filter((e) => e.voidsId).map((e) => e.voidsId),
  );
  const effectiveIds = effectiveReportEventIds(pres?.events ?? []);
  const roles = (list: { role: string; name?: string }[] | null) =>
    (list ?? [])
      .map((p) =>
        p.name
          ? `${REPORT_PARTICIPANT_ROLE_LABELS[p.role as ReportParticipantRole] ?? p.role} (${p.name})`
          : (REPORT_PARTICIPANT_ROLE_LABELS[p.role as ReportParticipantRole] ?? p.role),
      )
      .join("; ");
  const KIND_LABELS = {
    finalized: "Versão finalizada pelo médico responsável",
    presented: "Apresentação realizada",
    discussed: "Discussão realizada",
    voided: "Correção de registro",
  } as const;

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`Relatório analítico — ${company.data.razaoSocial}`}
        backHref={`/companies/${id}/pcmso-readiness`}
        description="Relatório analítico anual do PCMSO (NR-7 7.6.2 a 7.6.6), a partir dos exames e CAT registrados. O médico coordenador elabora; o sistema não inventa números nem conclusões."
      />
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <p role="status">
          {ctx?.previous
            ? `Último relatório: versão ${ctx.previous.version}, ${ctx.previous.periodStart} a ${ctx.previous.periodEnd}. O próximo começa em ${ctx.suggestedPeriod?.periodStart}.`
            : "Nenhum relatório analítico anterior registrado: informe o período do primeiro relatório (até 12 meses)."}
        </p>
        <p className="text-text-subtle text-xs">
          Só a conta vinculada ao médico coordenador com designação em vigor hoje elabora
          o relatório. Resultados de exames e diagnósticos não são registrados no sistema;
          essas alíneas saem como informação insuficiente.
        </p>
        {!context.ok ? (
          <p role="alert" className="text-amber-900">
            Não foi possível carregar a conferência do período: {context.error.message}
          </p>
        ) : null}
        {ctx ? <Conference ctx={ctx} /> : null}
        <ReportForm
          companyId={id}
          suggested={ctx?.suggestedPeriod ?? null}
          hasPrevious={Boolean(ctx?.previous)}
          canSimplify={ctx?.eligibility?.eligible ?? false}
          coordinatorChanged={ctx?.coordinatorChange?.changed ?? false}
        />
      </section>
      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">
          Apresentação e discussão (NR-7 7.6.5)
        </h2>
        <p className="text-text-subtle">
          O relatório deve ser apresentado e discutido com os responsáveis por segurança e
          saúde no trabalho da organização, incluindo a CIPA, quando existente. Registre
          só o que já aconteceu: agendar, gerar ou baixar o arquivo não conta como
          apresentação. Só uma versão finalizada pelo médico responsável é apresentada.
          Medidas discutidas ficam como propostas, não como executadas.
        </p>
        {pres?.current ? (
          <>
            <p className="text-text font-semibold">
              Versão {pres.current.version} · {pres.current.periodStart} a{" "}
              {pres.current.periodEnd} · SHA-256 {pres.current.contentSha256.slice(0, 12)}
              … · {REPORT_PRESENTATION_STATE_LABELS[pres.summary.state]}
            </p>
            {pres.summary.cipaSituation ? (
              <p className={pres.summary.cipaRequirementMet ? "" : "text-amber-900"}>
                CIPA: {CIPA_SITUATION_LABELS[pres.summary.cipaSituation]}
                {pres.summary.cipaRequirementMet
                  ? ""
                  : " — não é possível declarar a participação da CIPA atendida."}
              </p>
            ) : null}
            {pres.summary.previousVersionPresented ? (
              <p className="text-amber-900">
                A versão anterior foi apresentada; esta versão precisa de apresentação
                própria.
              </p>
            ) : null}
            {pres.summary.state === "not_finalized" ? (
              <FinalizeReportForm companyId={id} reportId={pres.current.id} />
            ) : null}
            {pres.summary.state === "pending_presentation" ||
            pres.summary.state === "discussion_pending" ||
            pres.summary.state === "presented_and_discussed" ? (
              <details>
                <summary className="cursor-pointer font-semibold">
                  Registrar apresentação realizada
                </summary>
                <PresentationForm companyId={id} reportId={pres.current.id} />
              </details>
            ) : null}
            {pres.summary.state === "discussion_pending" ||
            pres.summary.state === "presented_and_discussed" ? (
              <details>
                <summary className="cursor-pointer font-semibold">
                  Registrar discussão realizada
                </summary>
                <DiscussionForm companyId={id} reportId={pres.current.id} />
              </details>
            ) : null}
          </>
        ) : (
          <p className="text-amber-900">Gere o relatório analítico antes.</p>
        )}
        {pres?.events.length ? (
          <ul className="flex flex-col gap-2">
            {pres.events.map((e) => (
              <li key={e.id} className="text-text-subtle flex flex-col gap-1">
                <span className="text-text font-semibold">
                  {KIND_LABELS[e.kind]}
                  {e.occurredOn ? ` · ${e.occurredOn}` : ""}
                  {e.reportId !== pres.current?.id ? " · versão anterior" : ""}
                  {voidedIds.has(e.id) ? " · corrigido" : ""}
                  {e.kind !== "voided" && !voidedIds.has(e.id) && !effectiveIds.has(e.id)
                    ? " · sem efeito (o ato de que dependia foi corrigido)"
                    : ""}
                </span>
                {e.modality ? <span>{REPORT_MODALITY_LABELS[e.modality]}</span> : null}
                {e.participants ? (
                  <span>Participantes: {roles(e.participants)}</span>
                ) : null}
                {e.cipaSituation ? (
                  <span>
                    CIPA: {CIPA_SITUATION_LABELS[e.cipaSituation]}
                    {e.cipaReference ? ` (${e.cipaReference})` : ""}
                  </span>
                ) : null}
                {e.summary ? <span>Síntese: {e.summary}</span> : null}
                {e.measures?.length ? (
                  <ul className="list-disc pl-5">
                    {e.measures.map((m, i) => (
                      <li key={i}>
                        {m.description}
                        {m.responsible ? ` · responsável: ${m.responsible}` : ""}
                        {m.dueDate ? ` · prazo: ${m.dueDate}` : ""} · proposta
                      </li>
                    ))}
                  </ul>
                ) : null}
                {e.evidenceReference ? (
                  <span>Evidência: {e.evidenceReference}</span>
                ) : null}
                {e.note ? <span>Observação: {e.note}</span> : null}
                {e.voidReason ? <span>Motivo: {e.voidReason}</span> : null}
                <span className="text-xs">
                  Registrado por {e.recordedBy} em {formatInstantDate(e.recordedAt)}
                </span>
                {e.kind !== "voided" && effectiveIds.has(e.id) ? (
                  <VoidReportEventForm companyId={id} eventId={e.id} />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      {latest && !latest.ok ? (
        <p role="alert" className="text-amber-900">
          Não foi possível abrir a versão mais recente: {latest.error.message}
        </p>
      ) : null}
      {latest?.ok ? <ReportView view={latest.data} /> : null}
      <section
        className="glass-card flex flex-col gap-2 rounded-xl p-5"
        aria-label="Histórico de versões"
      >
        <h2 className="text-text text-base font-semibold">Histórico de versões</h2>
        {reports.data.length ? (
          <ul className="text-text-subtle flex flex-col gap-1 text-sm">
            {reports.data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-2">
                <span>
                  Versão {r.version} · prévia · {r.periodStart} a {r.periodEnd} · gerada
                  em {formatInstantDate(r.generatedAt)} · conteúdo v{r.schemaVersion}
                  {r.supersedesReportId ? " · retificação" : ""}
                  {reports.data.some((x) => x.supersedesReportId === r.id)
                    ? " · substituída"
                    : ""}
                  {r.schemaVersion === 2 || r.schemaVersion === 3
                    ? " · regra de proteção anterior (vista com a proteção atual)"
                    : ""}{" "}
                  · SHA-256 {r.contentSha256.slice(0, 12)}…
                </span>
                <Link
                  className="text-text font-semibold underline"
                  href={`/companies/${id}/analytical-report/${r.id}`}
                >
                  Ver versão {r.version}
                </Link>
                <a
                  className="text-text underline"
                  href={`/api/v1/analytical-reports/${r.id}/pdf`}
                >
                  PDF
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-text-subtle text-sm">
            Nenhuma versão gerada ainda. A primeira prévia aparece aqui depois de
            elaborada pelo médico coordenador.
          </p>
        )}
      </section>
    </div>
  );
}
