import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { resolvePageParams } from "@/shared/pagination";
import {
  getMedicineOverviewAction,
  listMedicineEmployeesAction,
} from "@/shared/server/actions/medicine/overview";
import { medicineErrorLabel } from "@/shared/domains/medicine/error-messages";

import { EmptyState, PageHeader } from "../_ui/list";
import { ListCard, ListToolbar, ToolbarButton } from "../_ui/data-list";
import { ListErrorState, hrefWithParams } from "../_ui/list-error-state";
import { HealthExamIcon } from "../health-exams/_components/health-exam-icon";
import { MedicineCompanyFilter } from "./_components/medicine-company-filter";
import { MedicineEmployeeList } from "./_components/medicine-employee-list";
import { MedicineEmptyState } from "./_components/medicine-empty-state";
import { MedicineOverviewCards } from "./_components/medicine-overview-cards";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ companyId?: string; search?: string; page?: string }>;

/** Mensagem da lista por código de erro do contrato (erro ≠ vazio). */
const EMPLOYEE_LIST_ERROR: Record<string, { title: string; description: string }> = {
  FORBIDDEN: {
    title: "Medicina não habilitada para esta empresa",
    description:
      "Os funcionários só aparecem em empresas com a Medicina do Trabalho habilitada.",
  },
  NOT_FOUND: {
    title: "Empresa não encontrada",
    description: "A empresa selecionada não existe neste escritório.",
  },
  VALIDATION: {
    title: "Filtro inválido",
    description: "Selecione novamente a empresa no filtro acima.",
  },
};

export default async function MedicinePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const ctx = await requireOfficeStaffPage();
  const sp = await searchParams;
  const search = sp.search?.trim() || undefined;
  const requestedCompanyId = sp.companyId?.trim() || undefined;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const retryHref = hrefWithParams("/medicine", {
    companyId: requestedCompanyId,
    search,
    page: sp.page,
  });

  const header = (
    <PageHeader
      icon={<HealthExamIcon />}
      title="Medicina do Trabalho"
      description="Painel das empresas com Medicina habilitada"
      action={
        <div className="flex gap-2">
          <Link
            href="/medicine/procedures"
            className="glass-input text-text flex h-11 items-center rounded-xl px-[18px] text-[13px] font-bold"
          >
            Procedimentos (Tabela 27)
          </Link>
          <Link
            href="/medicine/ntep"
            className="glass-input text-text flex h-11 items-center rounded-xl px-[18px] text-[13px] font-bold"
          >
            Lista C (NTEP)
          </Link>
          <ToolbarButton href="/health-exams/new">Registrar exame</ToolbarButton>
        </div>
      }
    />
  );

  const overview = await getMedicineOverviewAction();

  if (!overview.ok) {
    return (
      <div className="flex flex-col gap-[22px] px-4 pt-8 pb-10 sm:px-[30px]">
        {header}
        <ListErrorState
          code={medicineErrorLabel(overview.error.code)}
          title="Não foi possível carregar o painel da Medicina"
          description="Isso não significa que não haja dados. Tente novamente em instantes."
          retryHref={retryHref}
        />
      </div>
    );
  }

  const { companies, totals, today, dueWindowDays } = overview.data;

  if (companies.length === 0) {
    return (
      <div className="flex flex-col gap-[22px] px-4 pt-8 pb-10 sm:px-[30px]">
        {header}
        <MedicineEmptyState role={ctx.role} />
      </div>
    );
  }

  // A empresa da URL só vale se estiver no painel (do tenant e com Medicina); o
  // servidor revalida de qualquer forma. Com uma empresa só, ela já vem selecionada.
  const selected = requestedCompanyId
    ? companies.find((c) => c.companyId === requestedCompanyId)
    : companies.length === 1
      ? companies[0]
      : undefined;
  const isUnknownCompany = requestedCompanyId !== undefined && !selected;

  const employees = selected
    ? await listMedicineEmployeesAction({
        companyId: selected.companyId,
        search,
        page,
        pageSize,
      })
    : null;

  return (
    <div className="flex flex-col gap-[22px] px-4 pt-8 pb-10 sm:px-[30px]">
      {header}

      <section aria-labelledby="medicine-summary-title" className="flex flex-col gap-3">
        <h2
          id="medicine-summary-title"
          className="text-text-subtle font-mono text-[11px] tracking-[0.14em] uppercase"
        >
          {selected ? `Resumo · ${selected.companyName}` : "Resumo · todas as empresas"}
        </h2>
        {selected ? (
          <p className="text-sm">
            <Link
              href={`/companies/${selected.companyId}/health-campaigns`}
              className="underline"
            >
              Campanhas de saúde de {selected.companyName}
            </Link>{" "}
            <span className="text-text-subtle">
              — plano anual e registro da realização (o calendário do Ministério da Saúde
              é só sugestão).
            </span>
          </p>
        ) : null}
        {selected ? (
          <p className="text-sm">
            <Link
              href={`/companies/${selected.companyId}/pgr-communications`}
              className="underline"
            >
              Comunicações ao PGR de {selected.companyName}
            </Link>{" "}
            <span className="text-text-subtle">
              — o coordenador informa os responsáveis pelo PGR; a equipe do PGR dá ciência
              e responde.
            </span>
          </p>
        ) : null}
        {selected ? (
          <p className="text-sm">
            <Link
              href={`/companies/${selected.companyId}/immunization`}
              className="underline"
            >
              Imunização ocupacional de {selected.companyName}
            </Link>{" "}
            <span className="text-text-subtle">
              — requisitos por GES do coordenador e pendências por GES, sem nomes.
            </span>
          </p>
        ) : null}
        {selected ? (
          <p className="text-sm">
            <Link
              href={`/companies/${selected.companyId}/pcmso-action-schedule`}
              className="underline"
            >
              Cronograma anual de ações de {selected.companyName}
            </Link>{" "}
            <span className="text-text-subtle">
              — programado × realizado do ciclo, com reprogramações e indicadores.
            </span>
          </p>
        ) : null}
        {selected ? (
          <p className="text-sm">
            <Link
              href={`/companies/${selected.companyId}/fatigue-program`}
              className="underline"
            >
              Programa de fadiga de {selected.companyName}
            </Link>{" "}
            <span className="text-text-subtle">
              — check-in de sono e jornada; a empresa vê só agregados com grupo mínimo.
            </span>
          </p>
        ) : null}
        <MedicineOverviewCards
          companies={totals.companies}
          employees={selected ? selected.employeeCount : totals.employees}
          validity={selected ? selected.validity : totals}
          dueWindowDays={dueWindowDays}
          companyName={selected?.companyName}
        />
      </section>

      <section aria-labelledby="medicine-employees-title">
        <h2 id="medicine-employees-title" className="sr-only">
          Funcionários e último exame
        </h2>
        <ListCard>
          <ListToolbar>
            <MedicineCompanyFilter
              companies={companies.map((c) => ({ id: c.companyId, name: c.companyName }))}
              companyId={selected?.companyId ?? requestedCompanyId}
              search={search}
            />
          </ListToolbar>

          {isUnknownCompany ? (
            <div className="p-6">
              <EmptyState
                isFlat
                title="Empresa inexistente ou sem Medicina habilitada"
                message="Selecione no filtro acima uma das empresas com Medicina do Trabalho habilitada."
              />
            </div>
          ) : !selected || !employees ? (
            <div className="p-6">
              <EmptyState
                isFlat
                title="Selecione uma empresa"
                message="Escolha uma empresa para ver os funcionários e a situação do último exame."
              />
            </div>
          ) : !employees.ok ? (
            <ListErrorState
              isFlat
              code={medicineErrorLabel(employees.error.code)}
              title={
                EMPLOYEE_LIST_ERROR[employees.error.code]?.title ??
                "Não foi possível carregar os funcionários"
              }
              description={
                EMPLOYEE_LIST_ERROR[employees.error.code]?.description ??
                "Isso não significa que a empresa não tenha funcionários. Tente novamente."
              }
              retryHref={retryHref}
            />
          ) : (
            <MedicineEmployeeList
              rows={employees.data.rows}
              total={employees.data.total}
              page={page}
              pageSize={pageSize}
              companyId={selected.companyId}
              search={search}
              today={today}
              dueWindowDays={dueWindowDays}
            />
          )}
        </ListCard>
      </section>
    </div>
  );
}
