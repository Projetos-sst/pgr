import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatCivilDate, formatInstantDateTime, todayInSaoPaulo } from "@/shared/dates";
import { FATIGUE_CHANNEL_LABELS } from "@/shared/domains/medicine/fatigue-program";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import {
  getFatigueCheckinContextAction,
  listFatigueCheckinsAction,
} from "@/shared/server/actions/medicine/fatigue-program";

import { PageHeader } from "../../../../_ui/list";
import { CheckinForm } from "./checkin-form";

export const dynamic = "force-dynamic";

const answerText = (value: number | boolean | string) =>
  typeof value === "boolean"
    ? value
      ? "sim"
      : "não"
    : typeof value === "number"
      ? value.toLocaleString("pt-BR")
      : value;

/**
 * Área clínica do programa de fadiga (NOB-142): check-ins individuais, só para a equipe de saúde
 * (médico examinador do trabalhador nesta empresa ou coordenador do PCMSO, conta vinculada e
 * verificada). Owner, colaborador e cliente recebem a recusa do servidor, sem dado.
 */
export default async function FatigueCheckinsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const header = (
    <PageHeader
      title={`Check-ins de fadiga — ${company.data.razaoSocial}`}
      backHref={`/companies/${id}/fatigue-program`}
      description="Área clínica: registros individuais de sono e jornada, só da equipe de saúde. Sem escore e sem conclusão clínica automática."
    />
  );
  const context = await getFatigueCheckinContextAction(id);
  if (!context.ok)
    return (
      <div className="flex flex-col gap-6 px-6 py-8">
        {header}
        <p role="alert" className="glass-card rounded-xl p-5 text-sm">
          {context.error.message}
        </p>
      </div>
    );
  const { program, version, employees } = context.data;
  const listed = await listFatigueCheckinsAction(id);
  const checkins = listed.ok ? listed.data.checkins : [];

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      {header}
      {!program ? (
        <p role="status" className="glass-card rounded-xl p-5 text-sm">
          O programa de fadiga desta empresa ainda não foi configurado pelo médico
          coordenador.
        </p>
      ) : !program.enabled ? (
        <p role="status" className="glass-card rounded-xl p-5 text-sm">
          Programa desligado: novos check-ins não são registrados. O histórico continua
          abaixo.
        </p>
      ) : !version ? (
        <p role="status" className="glass-card rounded-xl p-5 text-sm">
          O questionário ainda não foi publicado pelo médico coordenador.
        </p>
      ) : (
        <CheckinForm
          companyId={id}
          questions={version.questions}
          employees={employees.map((e) => ({ id: e.id, name: e.name }))}
          correctable={checkins
            .filter((c) => !c.supersededById)
            .map((c) => ({
              id: c.id,
              label: `${c.employeeName ?? "Trabalhador"} · ${formatCivilDate(c.checkinDate)}`,
            }))}
          today={todayInSaoPaulo()}
        />
      )}

      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Check-ins registrados</h2>
        {!listed.ok ? (
          <p role="alert">{listed.error.message}</p>
        ) : checkins.length === 0 ? (
          <p role="status" className="text-text-subtle">
            Nenhum check-in registrado.
          </p>
        ) : (
          checkins.map((c) => (
            <article key={c.id} className="flex flex-col gap-1">
              <h3 className="font-semibold">
                {c.employeeName ?? "Trabalhador"} · {formatCivilDate(c.checkinDate)} ·
                versão {c.version}
                {c.supersededById ? " · substituído por correção" : ""}
                {c.supersedesId ? " · correção" : ""}
              </h3>
              <p className="text-text-subtle text-xs">
                {FATIGUE_CHANNEL_LABELS[c.channel]} · {c.recordedByName ?? "—"} ·{" "}
                {formatInstantDateTime(c.recordedAt)}
              </p>
              <ul className="pl-2">
                {c.answers.map((a) => (
                  <li key={a.questionId}>
                    {a.position}. {a.text}: {answerText(a.value)}
                  </li>
                ))}
              </ul>
            </article>
          ))
        )}
      </section>
    </div>
  );
}
