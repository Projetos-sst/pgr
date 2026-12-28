import { DownloadDocumentButton } from "../../../documents/_components/download-document-button";
import Link from "next/link";
import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listReviewSamplesAction } from "@/shared/server/actions/pgr/document-reviews";
import { getDocumentApprovalAction } from "@/shared/server/actions/pgr/document-approval";
import { listTeamMembers } from "@/shared/server/actions/platform/team";
import { resolvePageParams } from "@/shared/pagination";
import { PageHeader } from "../../../_ui/list";
import { OptionsLoadError } from "../../../_ui/options-load-error";
import { NewSampleForm } from "./forms";
import { DocumentApprovalPanel } from "./document-approval-panel";
export const dynamic = "force-dynamic";
const TEAM_PAGE = 100;
export default async function ReviewSamplesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const { page } = resolvePageParams({ page: Number((await searchParams).page) });
  const result = await listReviewSamplesAction(id, { page });
  const approval = await getDocumentApprovalAction(id);
  const team = await listTeamMembers({ pageSize: TEAM_PAGE });
  // F8 · P11: o seletor de revisores lê uma página só (sem paginação no seletor). Com mais
  // membros do que cabem, avisa que a lista foi truncada em vez de esconder quem ficou fora.
  const teamTruncated = team.ok && team.data.total > team.data.rows.length;
  const members = (team.ok ? team.data.rows : [])
    .filter((member) => member.role !== "client")
    .map((member) => ({ value: member.userId, label: member.name }));
  if (!result.ok)
    return (
      <p role="alert" className="p-6">
        {result.error.message}
      </p>
    );
  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Amostras e revisão técnica do PGR"
        backHref={`/pgr/${id}`}
        description="Preserve a versão analisada, registre pareceres recebidos e acompanhe correções e revalidações."
      />
      <OptionsLoadError results={[["os membros da equipe", team]]} />
      {teamTruncated ? (
        <p role="status" className="text-text-muted text-sm">
          A lista de revisores mostra os {team.data.rows.length} primeiros membros da
          equipe, de {team.data.total}. Se a pessoa não aparecer, fale com o
          administrador.
        </p>
      ) : null}
      {approval.ok ? (
        <DocumentApprovalPanel pgrId={id} view={approval.data} members={members} />
      ) : (
        <p role="alert">{approval.error.message}</p>
      )}
      <NewSampleForm pgrId={id} />
      {result.data.rows.length === 0 && <p>Nenhuma amostra registrada.</p>}
      {result.data.rows.map((s) => (
        <article key={s.id} className="glass-card rounded-xl p-5">
          <Link className="font-semibold underline" href={`/pgr/${id}/reviews/${s.id}`}>
            Amostra de{" "}
            {new Date(s.createdAt).toLocaleString("pt-BR", {
              timeZone: "America/Sao_Paulo",
            })}
          </Link>
          <p>{s.reason}</p>
          <p>
            {s.latestDecision
              ? s.latestDecision.status === "accepted"
                ? "Parecer favorável registrado"
                : "Correções solicitadas"
              : "Aguardando parecer"}{" "}
            ·{" "}
            {s.sourceChanged
              ? "Dados ou textos atuais diferem da amostra"
              : "Dados e textos correspondem à amostra"}
          </p>
          <DownloadDocumentButton documentId={s.documentId} />
        </article>
      ))}
      <nav className="flex gap-4" aria-label="Páginas das amostras">
        {page > 1 && <Link href={`?page=${page - 1}`}>Anterior</Link>}
        {page * 20 < result.data.total && <Link href={`?page=${page + 1}`}>Próxima</Link>}
      </nav>
    </div>
  );
}
