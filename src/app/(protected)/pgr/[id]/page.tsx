import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getPgrAction } from "@/shared/server/actions/pgr/pgr";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import { getWorkUnitAction } from "@/shared/server/actions/pgr/work-units";
import { listPgrGesAction } from "@/shared/server/actions/pgr/pgr-ges";
import { listGesAction } from "@/shared/server/actions/pgr/ges";
import { listPgrRevisionsAction } from "@/shared/server/actions/pgr/pgr-revisions";
import { getPgrConsolidatedAction } from "@/shared/server/actions/pgr/pgr-consolidated";
import { getPgrSignatureViewAction } from "@/shared/server/actions/pgr/pgr-signature";
import { listDocumentsAction } from "@/shared/server/actions/documents/documents";
import { getPgrNr18ChecklistAction } from "@/shared/server/actions/pgr/pgr-nr18";
import { getDocumentApprovalAction } from "@/shared/server/actions/pgr/document-approval";
import { getPgrReadinessAction } from "@/shared/server/actions/pgr/pgr-readiness";
import { hasCurrentIssueForVersion } from "@/shared/domains/pgr/pgr-emission";
import { isNr18ApplicableUnitType } from "@/shared/domains/documents/nr18";
import { derivePgrEpiRelation } from "@/shared/domains/pgr/epi-relation";
import { todayInSaoPaulo } from "@/shared/dates";

import { SectionLoadError } from "@/app/(protected)/_ui/section-load-error";

import { PgrEditorTabs } from "./_components/pgr-editor-tabs";
import { pgrEditorReadFailures } from "./_components/pgr-editor-read-failures";
import { parsePgrEditorTab } from "./_components/pgr-editor-tab";

export const dynamic = "force-dynamic";

export default async function PgrDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const ctx = await requireOfficeStaffPage();
  const [{ id }, sp] = await Promise.all([params, searchParams]);

  const pgrResult = await getPgrAction(id);
  if (!pgrResult.ok) notFound();
  const doc = pgrResult.data;

  // Uma rodada de leituras independentes para montar o editor em abas.
  const [
    companyResult,
    workUnitResult,
    gesLinks,
    companyGes,
    revisions,
    consolidated,
    signature,
    linkedDocuments,
    technicianDocuments,
    nr18Checklist,
    approval,
    readiness,
  ] = await Promise.all([
    getCompanyAction(doc.companyId),
    doc.workUnitId ? getWorkUnitAction(doc.workUnitId) : Promise.resolve(null),
    listPgrGesAction(id),
    listGesAction({ companyId: doc.companyId, pageSize: 1 }),
    listPgrRevisionsAction(id),
    getPgrConsolidatedAction(id),
    getPgrSignatureViewAction({ pgrId: id }),
    listDocumentsAction({
      relatedEntityType: "pgr",
      relatedEntityId: id,
      pageSize: 5,
    }),
    // Anexos da ART do Responsável Técnico (issue #36) — mesmo id do PGR, entidade sem
    // tabela própria (grupo de colunas em `pgr`).
    listDocumentsAction({
      relatedEntityType: "responsible_technician",
      relatedEntityId: id,
      pageSize: 5,
    }),
    // Checklist NR-18 (#48) — leitura derivada do GED; o painel só aparece quando a
    // unidade do PGR é Obra/Canteiro (filtro logo abaixo).
    getPgrNr18ChecklistAction(id),
    // Emissão sem ambiguidade (F8 · P7): o estado e o único CTA primário dependem da aprovação
    // (mesmo critério do gate da assinatura) e da conferência de preenchimento (a mesma do
    // painel). Leituras já existentes; falha → `null`, que o editor mostra como não verificado.
    getDocumentApprovalAction(id),
    getPgrReadinessAction(id),
  ]);

  const companyName = companyResult.ok ? companyResult.data.razaoSocial : doc.companyId;
  const workUnitName =
    workUnitResult && workUnitResult.ok ? workUnitResult.data.name : null;

  // NR-18 só faz sentido em canteiro de obra; nas demais unidades o painel some
  // inteiro em vez de exibir um checklist irrelevante.
  const workUnitType =
    workUnitResult && workUnitResult.ok ? workUnitResult.data.type : null;
  const nr18 =
    isNr18ApplicableUnitType(workUnitType) && nr18Checklist.ok
      ? nr18Checklist.data
      : null;

  // Relação de EPIs (#48): derivada da MESMA visão consolidada já carregada acima —
  // nenhuma query extra, nenhuma digitação paralela.
  const epiRelation = consolidated.ok
    ? derivePgrEpiRelation(consolidated.data, { today: todayInSaoPaulo() })
    : [];

  const emissionApproval = approval.ok
    ? {
        status: approval.data.status,
        canAssign: approval.data.permissions.canAssign,
        canDecide: approval.data.permissions.canDecide,
        hasAuthor: approval.data.authorUserId !== null,
        isAuthor:
          approval.data.authorUserId !== null &&
          approval.data.authorUserId === ctx.userId,
        currentIssueUpToDate: hasCurrentIssueForVersion(
          approval.data.issues,
          approval.data.version,
        ),
      }
    : null;
  // Só o que a linha do tempo das emissões mostra (nada da identidade do revisor no cliente).
  const finalIssues = approval.ok
    ? approval.data.issues.map(({ id: issueId, status, issuedAt }) => ({
        id: issueId,
        status,
        issuedAt,
      }))
    : [];

  // Erro ≠ vazio (auditoria final, P2-E): as abas recebem lista vazia quando a leitura falha, então a
  // página diz, acima delas, o que não carregou, em vez de deixar "nenhum GES vinculado" parecer real.
  const readFailures = pgrEditorReadFailures({
    gesLinks: gesLinks.ok,
    revisions: revisions.ok,
    linkedDocuments: linkedDocuments.ok,
    technicianDocuments: technicianDocuments.ok,
  });

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 sm:p-8">
      {readFailures ? (
        <SectionLoadError what={readFailures} retryHref={`/pgr/${doc.id}`} />
      ) : null}
      <PgrEditorTabs
        pgrId={doc.id}
        pgr={doc}
        isPublished={!!doc.publishedAt}
        companyName={companyName}
        workUnitName={workUnitName}
        gesLinks={gesLinks.ok ? gesLinks.data : []}
        companyGesCount={companyGes.ok ? companyGes.data.total : undefined}
        revisions={revisions.ok ? revisions.data : []}
        consolidated={consolidated.ok ? consolidated.data : null}
        signature={signature.ok ? signature.data : undefined}
        linkedDocuments={linkedDocuments.ok ? linkedDocuments.data.rows : []}
        linkedDocumentsTotal={linkedDocuments.ok ? linkedDocuments.data.total : 0}
        technicianDocuments={technicianDocuments.ok ? technicianDocuments.data.rows : []}
        technicianDocumentsTotal={
          technicianDocuments.ok ? technicianDocuments.data.total : 0
        }
        nr18Checklist={nr18}
        epiRelation={epiRelation}
        approval={emissionApproval}
        finalIssues={finalIssues}
        readiness={readiness.ok ? readiness.data : null}
        initialTab={parsePgrEditorTab(sp.tab)}
      />
    </div>
  );
}
