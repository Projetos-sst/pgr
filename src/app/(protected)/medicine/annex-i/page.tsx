import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { resolvePageParams } from "@/shared/pagination";
import { searchAnnexIAction } from "@/shared/server/actions/medicine/annex-i";

import { EmptyState, PageHeader } from "../../_ui/list";
import {
  Cell,
  DataGrid,
  GridHeader,
  GridRow,
  ListCard,
  ListFooter,
  ListToolbar,
  ToolbarSearch,
} from "../../_ui/data-list";
import { ListErrorState, hrefWithParams } from "../../_ui/list-error-state";
import { ReferenceCatalogTabs } from "../_components/reference-catalog-tabs";

export const dynamic = "force-dynamic";

const TEMPLATE = "70px 1.2fr 1.4fr 110px 1fr 130px";

type SearchParams = Promise<{ search?: string; quadro?: string; page?: string }>;

/**
 * Anexo I da NR-7, Quadros 1 e 2 (NOB-110, F6c2, lacuna 7): consulta, sem cadastro nem edição.
 * Linhas não conferidas em cinza, com o selo "não conferido" e o motivo; valores só como texto.
 * Sem importação confiável, a tela diz "catálogo não importado" (nunca uma lista vazia).
 */
export default async function AnnexIPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const quadro = sp.quadro === "1" || sp.quadro === "2" ? sp.quadro : undefined;
  const result = await searchAnnexIAction(sp.search ?? "", quadro, { page });
  const retryHref = hrefWithParams("/medicine/annex-i", {
    search: sp.search,
    quadro,
    page: sp.page,
  });

  return (
    <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
      <PageHeader
        title="Anexo I da NR-7 (Quadros 1 e 2)"
        backHref="/medicine"
        description="Indicadores biológicos de exposição, importados do PDF oficial da norma. Somente consulta: nada é sugerido ao plano de exames, nenhum valor é comparado com resultado e nenhuma linha pode ser escolhida antes da conferência."
      />
      <ReferenceCatalogTabs current="/medicine/annex-i" />

      {!result.ok ? (
        <ListErrorState
          code={result.error.code}
          title="Não foi possível carregar o Anexo I"
          description="Tente novamente."
          retryHref={retryHref}
        />
      ) : result.data.source.status === "not_imported" ? (
        <section
          role="status"
          className="glass-card flex flex-col gap-2 rounded-xl border border-amber-200 p-5 text-sm"
        >
          <h2 className="text-base font-semibold text-amber-900">
            Catálogo não importado
          </h2>
          <p>{result.data.source.note}</p>
          <ul className="list-disc pl-5 text-xs text-amber-900">
            {result.data.source.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p className="text-text-subtle text-xs break-all">
            Fonte: {result.data.source.source} · {result.data.source.url} · SHA-256{" "}
            {result.data.source.sha256} · tentativa em {result.data.source.importedOn}.
          </p>
        </section>
      ) : (
        <ListCard>
          <ListToolbar>
            <ToolbarSearch
              basePath="/medicine/annex-i"
              placeholder="Buscar por agente, CAS ou indicador…"
              defaultValue={sp.search}
              hidden={{ quadro }}
            />
            <nav aria-label="Quadro" className="flex gap-2 text-xs">
              {[undefined, "1", "2"].map((q) => (
                <a
                  key={q ?? "all"}
                  href={hrefWithParams("/medicine/annex-i", {
                    search: sp.search,
                    quadro: q,
                  })}
                  aria-current={q === quadro ? "page" : undefined}
                  className={`rounded-full px-3 py-1 font-semibold ${q === quadro ? "bg-[#5b63f5] text-white" : "bg-white/50"}`}
                >
                  {q ? `Quadro ${q}` : "Todos"}
                </a>
              ))}
            </nav>
          </ListToolbar>
          {result.data.rows.length === 0 ? (
            <div className="p-6">
              <EmptyState isFlat message="Nenhuma linha encontrada para a busca." />
            </div>
          ) : (
            <>
              <DataGrid minWidth={900}>
                <GridHeader
                  template={TEMPLATE}
                  columns={[
                    { header: "Quadro" },
                    { header: "Agente (CAS)" },
                    { header: "Indicador" },
                    { header: "Momento" },
                    { header: "Valor (texto da norma)" },
                    { header: "Conferência" },
                  ]}
                />
                {result.data.rows.map((row, i) => (
                  <GridRow key={row.id} template={TEMPLATE} striped={i % 2 === 1}>
                    <Cell>{row.quadro}</Cell>
                    <Cell className={row.selectable ? "text-text" : "text-slate-400"}>
                      {row.agent}
                      {row.cas ? ` (${row.cas})` : ""}
                    </Cell>
                    <Cell className={row.selectable ? "text-text" : "text-slate-400"}>
                      {row.indicator}
                    </Cell>
                    <Cell>{row.collectionMoment ?? "—"}</Cell>
                    <Cell>{row.referenceValueText}</Cell>
                    <Cell>
                      <span title={row.unverifiedReason ?? undefined}>
                        {row.verificationLabel}
                      </span>
                    </Cell>
                  </GridRow>
                ))}
              </DataGrid>
              <ListFooter
                basePath="/medicine/annex-i"
                page={page}
                pageSize={pageSize}
                total={result.data.total}
                params={{ search: sp.search, quadro }}
              />
            </>
          )}
          <p className="text-text-subtle px-5 pb-4 text-xs break-all">
            Fonte: {result.data.source.source} · SHA-256 {result.data.source.sha256} ·
            importado em {result.data.source.importedOn}.
          </p>
        </ListCard>
      )}
    </div>
  );
}
