import Link from "next/link";

import { formatInstantDate } from "@/shared/dates";
import { REPORT_PRESENTATION_STATE_LABELS } from "@/shared/domains/medicine/analytical-report-presentation";
import {
  formatPercentage,
  TRANSFERRED_RECORDS_LABELS,
  type Percentage,
} from "@/shared/domains/medicine/analytical-report-v5";
import { formatCnpj } from "@/shared/domains/medicine/aso-external-conference";
import type { AnalyticalReportView } from "@/shared/server/medicine/analytical-report-core";

/**
 * Uma versão do relatório analítico na tela (NOB-110, F4), SEMPRE da visualização protegida
 * (`getReportView`): v2/v3 com a proteção atual e aviso; v1–v5 com as seções que existirem no
 * conteúdo arquivado. Rótulos em texto (situação, denominador, "informação insuficiente"), tabelas
 * com cabeçalho e rolagem horizontal no celular.
 */

type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : []);
const has = (v: unknown) => v !== undefined && v !== null && v !== "";
const s = (v: unknown, fallback = "—") => (has(v) ? String(v) : fallback);
const value = (v: unknown) =>
  v === null || v === undefined ? "informação insuficiente" : String(v);
const pct = (v: unknown) => (has(v) ? formatPercentage(v as Percentage) : "—");
const monthYear = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}/.test(v)
    ? `${v.slice(5, 7)}/${v.slice(0, 4)}`
    : "—";

/**
 * Anexo do cronograma anual (conteúdo v6, F5b §8.2): situação e, por ciclo, os indicadores com o
 * denominador e os adiamentos com motivo. A grade mês a mês fica no PDF. Só agregado. Conteúdo
 * v1 a v5 (`not_included` ou ausente): nada.
 */
function ScheduleAnnex({ schedule }: { schedule: Rec }) {
  const status = schedule.status;
  if (status !== "included" && status !== "not_registered" && status !== "not_baselined")
    return null;
  return (
    <section className="flex flex-col gap-2" aria-label="Anexo do cronograma anual">
      <h3 className="text-text font-semibold">
        Anexo — Cronograma anual: programado × realizado
      </h3>
      {status !== "included" ? (
        <p className="text-text-subtle">
          Situação:{" "}
          {status === "not_registered"
            ? "ciclo não cadastrado"
            : "programação não aprovada"}
          . {s(schedule.note, "")}
        </p>
      ) : (
        <>
          <p className="text-text-subtle text-xs">
            Data de referência: {s(schedule.referenceLabel)}. {s(schedule.basis, "")}
          </p>
          {has(schedule.draftNote) ? (
            <p className="text-text-subtle text-xs">{s(schedule.draftNote)}</p>
          ) : null}
          {arr(schedule.cycles).map((cy) => (
            <div key={String(cy.startMonth)} className="flex flex-col gap-1">
              <p className="text-text font-semibold">
                Ciclo {monthYear(cy.startMonth)} a {monthYear(cy.endMonth)} ·{" "}
                {s(cy.statusLabel)}
              </p>
              <Table
                caption={`Indicadores até ${monthYear(cy.referenceMonth)}`}
                headers={["Indicador", "Resultado (numerador ÷ denominador)"]}
                rows={arr(cy.indicators).map((i) => [
                  `${s(i.key)} ${s(i.label)}`,
                  s(i.text),
                ])}
              />
              <Table
                caption="Observação de adiamentos"
                headers={["Ação", "De", "Para", "Motivo"]}
                rows={arr(cy.rows).flatMap((r) =>
                  arr(r.reschedules).map((x) => [
                    `${s(r.item)}. ${s(r.what)}`,
                    s(x.from),
                    s(x.to),
                    s(x.reason),
                  ]),
                )}
              />
            </div>
          ))}
          <p className="text-text-subtle text-xs">
            Mês a mês (programado × realizado, formato do Anexo IV): no PDF do relatório.
          </p>
        </>
      )}
    </section>
  );
}

export const ITEM_STATUS = {
  available: "Disponível",
  insufficient: "Informação insuficiente",
  partial: "Parcial: só resultados com interpretação registrada",
  not_required: "Não exigida (7.6.6)",
  registered_only: "Só CAT registradas no sistema",
  compared: "Comparado",
  no_previous: "Sem relatório anterior",
} as Record<string, string>;

function Table({
  caption,
  headers,
  rows,
}: {
  caption: string;
  headers: string[];
  rows: React.ReactNode[][];
}) {
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="text-text-subtle w-full min-w-[480px] text-left text-xs">
        <caption className="text-text py-1 text-left font-semibold">{caption}</caption>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col" className="py-1 pr-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-black/5">
              {r.map((c, j) => (
                <td key={j} className="py-1 pr-2 align-top">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Item({
  title,
  item,
  children,
}: {
  title: string;
  item: Rec;
  children?: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h3 className="text-text font-semibold">
        {title} — {ITEM_STATUS[String(item.status)] ?? s(item.status)}
      </h3>
      {item.status === "not_required" ? (
        <p className="text-text-subtle">{s(item.note)}</p>
      ) : (
        children
      )}
      {has(item.reference) ? (
        <p className="text-text-subtle text-xs">Referência: {s(item.reference)}</p>
      ) : null}
    </section>
  );
}

function Groups({ unit, kind }: { unit: Rec; kind: "exams" | "performed" | "results" }) {
  const label = has(unit.label) ? s(unit.label) : "Recorte";
  if (!unit.published)
    return (
      <p className="text-text-subtle text-xs">
        {label}: {s(unit.reason, "recorte não publicado.")}
      </p>
    );
  const rows = arr(unit.rows).map((r) => {
    const name = `${s(r.label)}${r.others ? " (soma de grupos abaixo do mínimo)" : ""}`;
    if (kind === "exams") return [name, s(r.exams), s(r.evaluated)];
    if (kind === "performed") return [name, s(r.performed)];
    return [
      name,
      s(r.performed),
      s(r.altered),
      s(r.normal),
      s(r.withoutInterpretation),
      s(r.resultPending),
      pct(r.alteredPercent),
    ];
  });
  const headers =
    kind === "exams"
      ? ["Grupo", "Exames clínicos", "Trabalhadores avaliados"]
      : kind === "performed"
        ? ["Grupo", "Realizados"]
        : [
            "Grupo",
            "Realizados",
            "Alterados",
            "Normais",
            "Sem interpretação",
            "Pendentes",
            "% de alterados",
          ];
  return (
    <>
      <Table caption={label} headers={headers} rows={rows} />
      {has(unit.warning) ? (
        <p className="text-xs text-amber-900">Atenção: {s(unit.warning)}</p>
      ) : null}
    </>
  );
}

export function ReportView({ view }: { view: AnalyticalReportView }) {
  const c = obj(view.content);
  const items = obj(c.items);
  const [a, b, rc, d, e, f] = ["a", "b", "c", "d", "e", "f"].map((k) => obj(items[k]));
  const period = obj(c.period);
  const author = obj(c.author);
  const company = obj(c.company);
  const workforce = obj(c.workforce);
  const simplification = obj(c.simplification);
  const exemption = obj(c.exemption);
  const forecast = obj(c.forecast);
  const transferred = obj(c.transferredRecords);
  const declaration = obj(transferred.declaration);
  const custody = obj(c.custodyTransfers);
  const registration = obj(c.registration);
  const revision = obj(c.revision);
  const pcmso = obj(c.pcmsoVersions);
  const dimension = obj(c.dimension);
  const documentInfo = obj(c.document);
  const report = view.report;
  return (
    <article
      className="glass-card flex flex-col gap-5 rounded-xl p-4 text-sm sm:p-5"
      aria-labelledby={`report-${report.id}`}
    >
      <p role="note" className="rounded-lg bg-amber-50 p-3 font-semibold text-amber-900">
        {s(c.notice, "PRÉVIA — relatório analítico sem assinatura digital.")}
      </p>
      {view.legacyNotice ? (
        <p className="rounded-lg border border-amber-300 p-3 text-amber-900">
          Atenção: {view.legacyNotice}
        </p>
      ) : null}
      {view.supersededBy ? (
        <p className="rounded-lg border border-amber-300 p-3 text-amber-900">
          Versão substituída pela versão {view.supersededBy.version} (retificação).{" "}
          <Link
            className="underline"
            href={`/companies/${report.companyId}/analytical-report/${view.supersededBy.id}`}
          >
            Ver a versão {view.supersededBy.version}
          </Link>
        </p>
      ) : null}
      {has(revision.reason) ? (
        <p className="text-text-subtle">
          {s(revision.note)} Motivo: {s(revision.reason)}
        </p>
      ) : null}
      <header className="flex flex-col gap-1">
        <h2 id={`report-${report.id}`} className="text-text text-base font-semibold">
          Relatório analítico · versão {report.version} · {s(period.start)} a{" "}
          {s(period.end)}
        </h2>
        <p className="text-text-subtle text-xs">
          {has(registration.label)
            ? `${s(registration.label)} ${
                !has(registration.number)
                  ? "não cadastrado"
                  : registration.type === "cnpj"
                    ? formatCnpj(String(registration.number))
                    : s(registration.number)
              }. `
            : ""}
          {s(period.basis, "")} {s(author.name)} ({s(author.registration)}). Gerada em{" "}
          {formatInstantDate(report.generatedAt)} · conteúdo v{view.schemaVersion} ·
          SHA-256 <span className="break-all">{report.contentSha256}</span>
        </p>
        <p className="text-text-subtle text-xs">
          Situação: {REPORT_PRESENTATION_STATE_LABELS[view.presentation.state]}
          {view.finalizedAt
            ? ` · finalizada em ${formatInstantDate(view.finalizedAt)}`
            : ""}
        </p>
        <p>
          <a
            className="text-text font-semibold underline"
            href={`/api/v1/analytical-reports/${report.id}/pdf`}
          >
            Baixar PDF da versão {report.version}
          </a>
        </p>
      </header>
      {has(documentInfo.separation) || has(dimension.label) ? (
        <section
          className="text-text-subtle flex flex-col gap-1 text-xs"
          aria-label="Documento"
        >
          {has(documentInfo.separation) ? <p>{s(documentInfo.separation)}</p> : null}
          {has(c.ownership) ? <p>{s(c.ownership)}</p> : null}
          {has(dimension.label) ? (
            <p>
              Recorte: {s(dimension.label)}. {s(dimension.basis, "")}
            </p>
          ) : null}
          {has(c.accessScope) ? <p>{s(c.accessScope)}</p> : null}
        </section>
      ) : null}

      {arr(workforce.figures).length ? (
        <section className="flex flex-col gap-2" aria-label="Efetivo">
          <h3 className="text-text font-semibold">Efetivo</h3>
          <Table
            caption="Efetivo (cada número com fonte e data)"
            headers={["Número", "Valor", "Fonte", "Data de referência", "Observação"]}
            rows={arr(workforce.figures).map((x) => [
              s(x.label),
              value(x.value),
              s(x.source),
              s(x.referenceDate),
              s(x.note, ""),
            ])}
          />
          <p className="text-text-subtle">
            Cobertura do exame clínico: {pct(workforce.coverage)}
          </p>
          {has(workforce.basis) ? (
            <p className="text-text-subtle text-xs">{s(workforce.basis)}</p>
          ) : null}
          {arr(workforce.divergences).length ? (
            <ul className="list-disc pl-5 text-xs text-amber-900">
              {(workforce.divergences as unknown[]).map((x, i) => (
                <li key={i}>{String(x)}</li>
              ))}
            </ul>
          ) : (
            <p className="text-text-subtle text-xs">
              Sem divergência entre as fontes do efetivo.
            </p>
          )}
        </section>
      ) : has(company.employees) ? (
        <p className="text-text-subtle">
          Empregados ativos e afastados no cadastro: {s(company.employees)}.
        </p>
      ) : null}

      <section className="flex flex-col gap-1" aria-label="Enquadramento">
        <h3 className="text-text font-semibold">Enquadramento (7.6.6 e 7.7.4)</h3>
        <p className="text-text-subtle text-xs">
          Simplificado: {simplification.eligible ? "elegível" : "não elegível"}
          {simplification.applied ? " · aplicado (só alíneas a e b)" : ""}.{" "}
          {s(simplification.basis, "")}
        </p>
        {arr(exemption.conditions).length ? (
          <Table
            caption="Condições da dispensa (nunca presumida)"
            headers={["Condição", "Estado", "Favorável?"]}
            rows={arr(exemption.conditions).map((x) => [
              s(x.label),
              s(x.state),
              x.favorable === true
                ? "sim"
                : x.favorable === false
                  ? "não"
                  : "sem conclusão",
            ])}
          />
        ) : null}
        <p className="text-text-subtle text-xs">{s(exemption.note, "")}</p>
      </section>

      <Item title="a) Exames clínicos realizados" item={a}>
        <p className="text-text-subtle">
          Total: {s(a.total)}
          {arr(a.byType).length
            ? ` (${arr(a.byType)
                .map((t) => `${s(t.label)}: ${s(t.count)}`)
                .join("; ")})`
            : ""}
          . Fora da contagem por origem não comprovada: {s(a.unverifiedOrigin, "0")}.
          Repetidos ignorados: {s(a.duplicatesIgnored, "0")}.
          {has(a.coverage) ? ` Cobertura: ${pct(a.coverage)}.` : ""}
        </p>
        {has(a.byGroup) ? (
          <Groups
            unit={{ label: "Exames clínicos por recorte", ...obj(a.byGroup) }}
            kind="exams"
          />
        ) : null}
        <p className="text-text-subtle text-xs">{s(a.criteria, "")}</p>
      </Item>

      <Item title="b) Exames complementares realizados" item={b}>
        <Table
          caption="Complementares por procedimento"
          headers={["Procedimento", "Realizados", "Dos quais avulsos"]}
          rows={[
            ...arr(b.byProcedure).map((p) => [
              `${s(p.procedureCode)} ${s(p.description)}`,
              s(p.count),
              s(p.standalone, "0"),
            ]),
            ["Total", s(b.total), s(b.standaloneTotal, "0")],
          ]}
        />
        {has(b.clinicalCodeIgnored) ? (
          <p className="text-text-subtle text-xs">
            0295 lançado como complementar (fora do total): {s(b.clinicalCodeIgnored)}.
          </p>
        ) : null}
        {arr(b.byGroup).map((u, i) => (
          <Groups key={i} unit={u} kind="performed" />
        ))}
        <p className="text-text-subtle text-xs">{s(b.criteria, "")}</p>
      </Item>

      <Item title="c) Resultados dos exames complementares" item={rc}>
        {rc.status === "partial" ? (
          <>
            <Table
              caption="Resultados por procedimento"
              headers={[
                "Exame",
                "Realizados",
                "Alterados",
                "Normais",
                "Sem interpretação",
                "Resultado pendente",
                "% de alterados",
                "Cobertura da interpretação",
              ]}
              rows={[
                ...arr(rc.byProcedure).map((p) => [
                  `${s(p.procedureCode)} ${s(p.description)}`,
                  s(p.performed),
                  s(p.altered),
                  s(p.normal),
                  s(p.withoutInterpretation),
                  s(p.resultPending),
                  pct(p.alteredPercent),
                  pct(p.interpretationCoverage),
                ]),
                [
                  "Total",
                  s(rc.performed, ""),
                  s(rc.altered),
                  s(rc.normal),
                  s(rc.withoutInterpretation),
                  s(rc.resultPending),
                  pct(rc.alteredPercent),
                  pct(rc.interpretationCoverage),
                ],
              ]}
            />
            {arr(rc.byGroup).map((u, i) => (
              <Groups key={i} unit={u} kind="results" />
            ))}
            <p className="text-text-subtle">{s(rc.note, "")}</p>
            {has(rc.standaloneNote) ? (
              <p className="text-text-subtle text-xs">{s(rc.standaloneNote)}</p>
            ) : null}
            <p className="text-text-subtle text-xs">
              Legenda: “&lt;3” = de 0 a 2; “*” = célula protegida (qualquer valor).{" "}
              {s(rc.suppression, "")}
            </p>
            <p className="text-text-subtle text-xs">{s(rc.criteria, "")}</p>
          </>
        ) : (
          <p className="text-text-subtle">{s(rc.note)}</p>
        )}
      </Item>

      <Item title="d) Doenças relacionadas ao trabalho" item={d}>
        <p className="text-text-subtle">{s(d.note)}</p>
        {has(d.doctorAssessment) ? (
          <p className="text-text-subtle whitespace-pre-line">
            {s(d.doctorAssessmentLabel, "Avaliação do médico")}: {s(d.doctorAssessment)}
          </p>
        ) : null}
      </Item>

      <Item title="e) CAT" item={e}>
        {e.status === "registered_only" ? (
          <p className="text-text-subtle">
            Total: {s(e.total)}
            {arr(e.byType).length
              ? ` (${arr(e.byType)
                  .map((t) => `${s(t.label)}: ${s(t.count)}`)
                  .join("; ")})`
              : ""}
            . Sem data de emissão: {s(e.withoutIssueDate, "0")}. {s(e.criteria, "")}
          </p>
        ) : (
          <p className="text-text-subtle">{s(e.note)}</p>
        )}
      </Item>

      <Item title="f) Comparação com o relatório anterior" item={f}>
        {f.status === "compared" ? (
          <>
            {has(f.previousNotice) ? (
              <p className="text-amber-900">Atenção: {s(f.previousNotice)}</p>
            ) : null}
            {has(f.criteriaNote) ? (
              <p className="text-amber-900">Mudança de critério: {s(f.criteriaNote)}</p>
            ) : null}
            <Table
              caption="Indicadores comparados"
              headers={["Indicador", "Anterior", "Atual", "Diferença"]}
              rows={arr(f.comparisons).map((r) => [
                s(r.indicator),
                s(r.previous),
                s(r.current),
                `${Number(r.difference) > 0 ? "+" : ""}${s(r.difference)}`,
              ])}
            />
            <Table
              caption="Percentuais da alínea c (só com as duas células publicadas)"
              headers={["Indicador", "Anterior", "Atual", "Diferença"]}
              rows={arr(f.percentComparisons).map((r) => [
                s(r.indicator),
                s(r.previous),
                s(r.current),
                s(r.difference),
              ])}
            />
            <p className="text-text-subtle whitespace-pre-line">
              Discussão ({s(f.discussionAuthor)}): {s(f.discussion)}
            </p>
          </>
        ) : (
          <p className="text-text-subtle">{s(f.note)}</p>
        )}
      </Item>

      {has(forecast.status) ? (
        <section
          className="flex flex-col gap-2"
          aria-label="Previstos para o período seguinte"
        >
          <h3 className="text-text font-semibold">
            Exames previstos para o período seguinte —{" "}
            {forecast.status === "available"
              ? "pelo cronograma nominal"
              : "informação insuficiente"}
          </h3>
          {forecast.status === "available" ? (
            <>
              <p className="text-text-subtle">
                Periódicos: {s(obj(forecast.periodic).total)} (exames clínicos:{" "}
                {s(obj(forecast.periodic).clinicalExams)}). “A definir”:{" "}
                {s(forecast.toDefineWorkers)} trabalhador(es). Atrasados (à parte):{" "}
                {s(forecast.overdue)}.
              </p>
              <Table
                caption="Complementares periódicos previstos"
                headers={["Procedimento", "Previstos"]}
                rows={arr(obj(forecast.periodic).complementary).map((r) => [
                  `${s(r.procedureCode)} ${s(r.description)}`,
                  s(r.count),
                ])}
              />
              <Table
                caption="Periódicos previstos por recorte"
                headers={["Grupo", "Previstos"]}
                rows={arr(obj(forecast.periodic).byGroup).map((r) => [
                  s(r.label),
                  s(r.count),
                ])}
              />
            </>
          ) : null}
          <Table
            caption="Exames sob demanda"
            headers={["Exame", "Previsão"]}
            rows={arr(forecast.onDemand).map((o) => {
              const est = obj(o.estimate);
              return [
                s(o.label),
                has(est.value)
                  ? `${s(o.text)} · ${s(est.label)}: ${s(est.value)}`
                  : s(o.text),
              ];
            })}
          />
          <p className="text-text-subtle text-xs">{s(forecast.note, "")}</p>
        </section>
      ) : null}

      <ScheduleAnnex schedule={obj(c.schedule)} />

      <section
        className="text-text-subtle flex flex-col gap-1 text-xs"
        aria-label="Notas"
      >
        {has(transferred.note) ? <p>{s(transferred.note)}</p> : null}
        {has(transferred.basis) ? <p>{s(transferred.basis)}</p> : null}
        {has(declaration.status) ? (
          <p>
            Declaração:{" "}
            {TRANSFERRED_RECORDS_LABELS[
              declaration.status as keyof typeof TRANSFERRED_RECORDS_LABELS
            ] ?? s(declaration.status)}
            {has(declaration.note) ? ` — ${s(declaration.note)}` : ""}
          </p>
        ) : null}
        {/* v7 (§13, resíduo 9): termos de transferência do período, só data e situação. */}
        {has(custody.status) ? (
          <div>
            <p>
              Termos de transferência de prontuários no período ({s(custody.reference)}):{" "}
              {s(custody.note)}
            </p>
            {arr(custody.items).length ? (
              <ul className="list-disc pl-5">
                {arr(custody.items).map((i, idx) => (
                  <li key={idx}>
                    Termo de {s(i.transferOn).split("-").reverse().join("/")} ·{" "}
                    {s(i.statusLabel)}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {has(obj(c.insufficiency).doctorNote) ? (
          <p className="whitespace-pre-line">
            Insuficiência informada pelo médico (7.6.4):{" "}
            {s(obj(c.insufficiency).doctorNote)}
          </p>
        ) : null}
        {has(pcmso.note) ? <p>{s(pcmso.note)}</p> : null}
        {arr(pcmso.items).length ? (
          <ul className="list-disc pl-5">
            {arr(pcmso.items).map((v, i) => (
              <li key={i}>
                PCMSO versão {s(v.version)} ({v.kind === "signed" ? "assinado" : "prévia"}
                ) · {s(v.date)} · SHA-256 <span className="break-all">{s(v.sha256)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <p>{s(obj(c.presentation).note, "")}</p>
      </section>
    </article>
  );
}
