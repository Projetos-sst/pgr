import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatCivilDate, formatInstantDate } from "@/shared/dates";
import {
  FATIGUE_CELL_STATUS_LABELS,
  FATIGUE_EMPTY_QUESTIONNAIRE_HELP,
  FATIGUE_QUESTION_KIND_LABELS,
  FATIGUE_SCOPE_LABELS,
  FATIGUE_VERSION_STATUS_LABELS,
  type FatigueAggregateCell,
} from "@/shared/domains/medicine/fatigue-program";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import {
  getFatigueAggregatesAction,
  getFatigueProgramAction,
  listFatigueVersionsAction,
} from "@/shared/server/actions/medicine/fatigue-program";

import { PageHeader } from "../../../_ui/list";
import { ProgramForm } from "./_components/program-form";
import { QuestionnaireEditor } from "./_components/questionnaire-editor";

export const dynamic = "force-dynamic";

const fmt = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

function CellView({ cell }: { cell: FatigueAggregateCell }) {
  if (cell.status !== "ok" || !cell.stats)
    return (
      <span className="text-text-subtle">{FATIGUE_CELL_STATUS_LABELS[cell.status]}</span>
    );
  const head = `n = ${cell.n} respostas · ${cell.workers} trabalhadores`;
  if (cell.stats.kind === "yes_no")
    return (
      <span>
        {head} · sim {cell.stats.yes} · não {cell.stats.no}
      </span>
    );
  return (
    <span className="flex flex-col gap-1">
      <span>
        {head} · média {fmt(cell.stats.mean)} · mediana {fmt(cell.stats.median)}
      </span>
      <span className="text-text-subtle text-xs">
        {cell.stats.buckets.map((b) => `${b.label}: ${b.count}`).join(" · ")}
      </span>
    </span>
  );
}

/**
 * Programa de fadiga da empresa (NOB-142, MED-23): configuração e questionário pelo médico
 * coordenador; o escritório vê a existência, a situação e só os agregados com grupo mínimo. Os
 * check-ins individuais ficam na área clínica (`./checkins`), só para a equipe de saúde.
 */
export default async function FatigueProgramPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ versionId?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const { versionId } = await searchParams;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const result = await getFatigueProgramAction(id);
  if (!result.ok)
    return (
      <div className="flex flex-col gap-3 p-6">
        <p role="alert">{result.error.message}</p>
      </div>
    );
  const { program, canConfigure, ges } = result.data;
  const [versions, aggregates] = await Promise.all([
    listFatigueVersionsAction(id),
    getFatigueAggregatesAction(id, versionId),
  ]);
  const versionList = versions.ok ? versions.data : [];
  const draft = versionList.find((v) => v.status === "draft") ?? null;
  const latestPublished = versionList.find((v) => v.status === "published") ?? null;
  const gesName = new Map(ges.map((g) => [g.id, g.name]));

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`Programa de fadiga — ${company.data.razaoSocial}`}
        backHref="/medicine"
        description="Check-in de sono e jornada. Estrutura configurada pelo médico coordenador; a empresa vê só números agregados, sem interpretação e sem dado individual."
      />

      <section className="glass-card flex flex-col gap-2 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Situação</h2>
        {program ? (
          <dl className="grid gap-1">
            <div>
              <dt className="inline font-semibold">Programa: </dt>
              <dd className="inline">{program.enabled ? "ativo" : "desligado"}</dd>
            </div>
            <div>
              <dt className="inline font-semibold">Objetivo: </dt>
              <dd className="inline whitespace-pre-line">{program.objective}</dd>
            </div>
            <div>
              <dt className="inline font-semibold">Período: </dt>
              <dd className="inline">
                {formatCivilDate(program.periodStart)} a{" "}
                {program.periodEnd ? formatCivilDate(program.periodEnd) : "em aberto"}
              </dd>
            </div>
            <div>
              <dt className="inline font-semibold">Público-alvo: </dt>
              <dd className="inline">
                {FATIGUE_SCOPE_LABELS[program.scope]}
                {program.scope === "ges"
                  ? ` (${program.targetGesIds.map((g) => gesName.get(g) ?? "GES").join(", ")})`
                  : ""}
              </dd>
            </div>
            <div>
              <dt className="inline font-semibold">Grupo mínimo dos agregados: </dt>
              <dd className="inline">{program.minGroupSize} trabalhadores</dd>
            </div>
            <div>
              <dt className="inline font-semibold">Responsável: </dt>
              <dd className="inline">{program.responsibleName ?? "—"}</dd>
            </div>
          </dl>
        ) : (
          <p role="status">
            Programa ainda não configurado. Só o médico coordenador do PCMSO desta empresa
            configura o programa e escreve o questionário.
          </p>
        )}
        <p className="text-text-subtle text-xs">
          Os check-ins individuais são registrados e lidos só pela equipe de saúde (médico
          examinador do trabalhador ou coordenador), na{" "}
          <Link href={`/companies/${id}/fatigue-program/checkins`} className="underline">
            área clínica do programa
          </Link>
          . Portal do trabalhador indisponível (NOB-122/123).
        </p>
      </section>

      {canConfigure ? (
        <ProgramForm
          companyId={id}
          ges={ges}
          initial={
            program
              ? {
                  enabled: program.enabled,
                  objective: program.objective,
                  scope: program.scope,
                  targetGesIds: program.targetGesIds,
                  periodStart: program.periodStart,
                  periodEnd: program.periodEnd,
                  minGroupSize: program.minGroupSize,
                }
              : null
          }
        />
      ) : null}

      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Questionário</h2>
        {versionList.length === 0 ? (
          <p role="status" className="text-text-subtle">
            {FATIGUE_EMPTY_QUESTIONNAIRE_HELP}
          </p>
        ) : (
          versionList.map((v) => (
            <article key={v.id} className="flex flex-col gap-1">
              <h3 className="font-semibold">
                Versão {v.version} · {FATIGUE_VERSION_STATUS_LABELS[v.status]}
                {v.publishedAt
                  ? ` · ${v.publishedByName ?? ""} · ${formatInstantDate(v.publishedAt)}`
                  : ""}
              </h3>
              <ol className="list-decimal pl-5">
                {v.questions.map((q) => (
                  <li key={q.id}>
                    {q.text}{" "}
                    <span className="text-text-subtle text-xs">
                      ({FATIGUE_QUESTION_KIND_LABELS[q.kind]}
                      {q.sourceNote ? ` · fonte: ${q.sourceNote}` : ""})
                    </span>
                  </li>
                ))}
              </ol>
            </article>
          ))
        )}
        {canConfigure && program ? (
          <QuestionnaireEditor
            key={draft?.id ?? "new"}
            companyId={id}
            draftId={draft?.id ?? null}
            initial={(draft ?? latestPublished)?.questions ?? []}
          />
        ) : null}
      </section>

      <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Agregados</h2>
        {!aggregates.ok ? (
          <p role="alert">{aggregates.error.message}</p>
        ) : !aggregates.data.version ? (
          <p role="status" className="text-text-subtle">
            Sem versão publicada do questionário: ainda não há agregados.
          </p>
        ) : (
          <>
            <p className="text-text-subtle text-xs">
              Versão {aggregates.data.version.version}, todo o período do programa. Grupo
              com menos de {aggregates.data.minGroupSize} trabalhadores aparece como
              “grupo insuficiente”; quando um GES é insuficiente, o detalhamento por GES
              daquela pergunta fica oculto para que o total da empresa não permita
              deduzi-lo. Texto livre não é agregado
              {aggregates.data.freeTextQuestions
                ? ` (${aggregates.data.freeTextQuestions} pergunta(s) de texto livre fora)`
                : ""}
              .
            </p>
            {aggregates.data.versions.length > 1 ? (
              <p className="flex flex-wrap gap-2 text-xs">
                Outras versões:
                {aggregates.data.versions.map((v) => (
                  <Link
                    key={v.id}
                    href={`/companies/${id}/fatigue-program?versionId=${v.id}`}
                    className="underline"
                  >
                    versão {v.version}
                  </Link>
                ))}
              </p>
            ) : null}
            {!aggregates.data.questions.some((q) => q.company) ? (
              <p role="status" className="text-text-subtle">
                Nenhum check-in registrado nesta versão.
              </p>
            ) : (
              aggregates.data.questions.map((q) => (
                <article key={q.questionId} className="flex flex-col gap-1">
                  <h3 className="font-semibold">
                    {q.position}. {q.text}
                  </h3>
                  <ul className="flex flex-col gap-1 pl-2">
                    {[q.company, ...q.breakdown]
                      .filter((c): c is FatigueAggregateCell => c !== null)
                      .map((c) => (
                        <li key={`${c.group}-${c.gesId ?? ""}`}>
                          <span className="font-semibold">{c.label}: </span>
                          <CellView cell={c} />
                        </li>
                      ))}
                  </ul>
                </article>
              ))
            )}
          </>
        )}
      </section>
    </div>
  );
}
