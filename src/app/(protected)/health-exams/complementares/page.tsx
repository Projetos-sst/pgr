import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { medicineErrorLabel } from "@/shared/domains/medicine/error-messages";
import {
  STANDALONE_NO_ASO_NOTICE,
  STANDALONE_STATE_LABELS,
  STANDALONE_STATES,
} from "@/shared/domains/medicine/standalone-procedures";
import { resolvePageParams } from "@/shared/pagination";
import { listStandaloneProceduresAction } from "@/shared/server/actions/medicine/standalone-procedures";

import {
  Cell,
  DataGrid,
  GridHeader,
  GridRow,
  ListCard,
  ListFooter,
  ListToolbar,
  ToolbarButton,
  ViewIcon,
} from "../../_ui/data-list";
import { EmptyState, PageHeader } from "../../_ui/list";
import { ListErrorState, hrefWithParams } from "../../_ui/list-error-state";
import { HealthExamIcon } from "../_components/health-exam-icon";
import { StandaloneStateBadge, formatDateBr } from "./_components/standalone-state";

export const dynamic = "force-dynamic";

const BASE = "/health-exams/complementares";
const TEMPLATE = "1.4fr 1.8fr 1fr 1.6fr 64px";

type SearchParams = Promise<{
  employeeId?: string;
  companyId?: string;
  status?: string;
  includeAnnulled?: string;
  page?: string;
}>;

const LIST_ERROR: Record<string, { title: string; description: string }> = {
  VALIDATION: {
    title: "Filtro inválido",
    description:
      "Um dos filtros da URL não é válido. Limpe os filtros e tente novamente.",
  },
  FORBIDDEN: {
    title: "Acesso restrito",
    description: "Só a equipe do escritório consulta os complementares e os recibos.",
  },
};

/** Complementares feitos sem exame clínico e a entrega do resultado (NR-7 7.5.19.3). */
export default async function StandaloneProceduresPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const employeeId = sp.employeeId?.trim() || undefined;
  const companyId = sp.companyId?.trim() || undefined;
  const status = sp.status?.trim() || undefined;
  const includeAnnulled = sp.includeAnnulled === "true" ? "true" : undefined;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const result = await listStandaloneProceduresAction({
    employeeId,
    companyId,
    status,
    includeAnnulled,
    page,
  });
  const filterParams = { employeeId, companyId, status, includeAnnulled };
  const retryHref = hrefWithParams(BASE, { ...filterParams, page: sp.page });
  const annulledToggleHref = hrefWithParams(BASE, {
    employeeId,
    companyId,
    status,
    includeAnnulled: includeAnnulled ? undefined : "true",
  });
  const filtered = Boolean(employeeId || companyId || status);

  return (
    <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
      <PageHeader
        backHref="/health-exams"
        icon={<HealthExamIcon />}
        title="Complementares sem exame clínico"
        description="Entrega do resultado ao trabalhador e recibo (NR-7, item 7.5.19.3)"
      />
      <p className="rounded-field text-text border border-[rgba(120,120,150,0.18)] bg-white/50 px-4 py-3 text-[13px] font-semibold">
        {STANDALONE_NO_ASO_NOTICE} O resultado não é guardado aqui: só a data, a situação
        e a entrega.
      </p>

      <ListCard>
        <ListToolbar>
          <form method="get" action={BASE} className="flex flex-wrap items-center gap-2">
            {employeeId ? (
              <input type="hidden" name="employeeId" value={employeeId} />
            ) : null}
            {companyId ? (
              <input type="hidden" name="companyId" value={companyId} />
            ) : null}
            {includeAnnulled ? (
              <input type="hidden" name="includeAnnulled" value="true" />
            ) : null}
            <label className="text-text-muted text-[13px] font-semibold">
              Situação{" "}
              <select
                name="status"
                defaultValue={status ?? ""}
                className="glass-input rounded-field ml-1 h-9 px-2 text-[13px]"
              >
                <option value="">Todas</option>
                {STANDALONE_STATES.filter((s) => includeAnnulled || s !== "annulled").map(
                  (s) => (
                    <option key={s} value={s}>
                      {STANDALONE_STATE_LABELS[s]}
                    </option>
                  ),
                )}
              </select>
            </label>
            <button
              type="submit"
              className="text-primary text-[13px] font-semibold hover:underline"
            >
              Filtrar
            </button>
          </form>
          <a
            href={annulledToggleHref}
            className="text-primary text-[13px] font-semibold hover:underline"
          >
            {includeAnnulled
              ? "Ocultar registros anulados"
              : "Mostrar registros anulados"}
          </a>
          <ToolbarButton href={hrefWithParams(`${BASE}/new`, { employeeId })}>
            Novo complementar
          </ToolbarButton>
        </ListToolbar>

        {filtered ? (
          <div className="bg-primary/5 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[rgba(120,120,150,0.1)] px-5 py-3 text-[13px]">
            <span className="text-text font-semibold">Lista filtrada</span>
            <a
              href={hrefWithParams(BASE, { includeAnnulled })}
              className="text-primary font-bold hover:underline"
            >
              Limpar filtros
            </a>
          </div>
        ) : null}

        {!result.ok ? (
          <ListErrorState
            isFlat
            code={medicineErrorLabel(result.error.code)}
            title={
              LIST_ERROR[result.error.code]?.title ??
              "Não foi possível carregar os complementares"
            }
            description={
              LIST_ERROR[result.error.code]?.description ??
              "Isso não significa que não haja registros. Tente novamente."
            }
            retryHref={retryHref}
          />
        ) : result.data.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              isFlat
              message={
                filtered
                  ? "Nenhum complementar encontrado para os filtros."
                  : "Nenhum complementar sem exame clínico registrado."
              }
            />
          </div>
        ) : (
          <>
            <DataGrid minWidth={820}>
              <GridHeader
                template={TEMPLATE}
                columns={[
                  { header: "Trabalhador" },
                  { header: "Procedimento" },
                  { header: "Realizado" },
                  { header: "Situação" },
                  { header: "Abrir", align: "right" },
                ]}
              />
              {result.data.rows.map((row, i) => (
                <GridRow key={row.id} template={TEMPLATE} striped={i % 2 === 1}>
                  <Cell className="text-text font-semibold">
                    {row.employeeName}
                    <span className="text-text-subtle block text-xs font-normal">
                      {row.companyName}
                    </span>
                  </Cell>
                  <Cell>
                    <span className="text-primary font-mono">{row.procedureCode}</span>{" "}
                    {row.procedureName}
                  </Cell>
                  <Cell className="text-text-muted font-semibold">
                    {formatDateBr(row.performedAt)}
                  </Cell>
                  <Cell>
                    <StandaloneStateBadge state={row.state} />
                  </Cell>
                  <Cell align="right">
                    <a
                      href={`${BASE}/${row.id}`}
                      aria-label="Abrir complementar"
                      title="Abrir"
                      className="text-primary flex h-8 w-8 items-center justify-center rounded-[9px] transition-colors hover:bg-white/50"
                    >
                      <ViewIcon />
                    </a>
                  </Cell>
                </GridRow>
              ))}
            </DataGrid>
            <ListFooter
              basePath={BASE}
              page={page}
              pageSize={pageSize}
              total={result.data.total}
              params={filterParams}
            />
          </>
        )}
      </ListCard>
    </div>
  );
}
