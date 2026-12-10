import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatInstantDate } from "@/shared/dates";
import { PCMSO_TEXT_SOURCE_LABELS } from "@/shared/domains/medicine/pcmso-text-template";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import {
  listPcmsoTextBlocksAction,
  pcmsoTextBlockHistoryAction,
} from "@/shared/server/actions/medicine/pcmso-text-blocks";

import { PageHeader } from "../../../_ui/list";
import { TextBlockForm } from "./text-block-form";

export const dynamic = "force-dynamic";

/**
 * Texto-base do PCMSO (NOB-109): blocos fixos do modelo e blocos editáveis pelo médico coordenador
 * em vigor, com versões. A equipe vê; o formulário só aparece para o coordenador (o servidor e a
 * RLS conferem de novo). `?historico=<bloco>` mostra todas as versões de um bloco.
 */
export default async function PcmsoTextPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ historico?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const { historico } = await searchParams;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const result = await listPcmsoTextBlocksAction(id);
  if (!result.ok)
    return (
      <div className="flex flex-col gap-3 p-6">
        <p role="alert">{result.error.message}</p>
      </div>
    );
  const { blocks, canEdit, templateVersion } = result.data;
  const history =
    historico && blocks.some((b) => b.key === historico && b.kind === "editable")
      ? await pcmsoTextBlockHistoryAction(id, historico)
      : null;
  const onDefault = blocks.filter((b) => b.source === "default").length;
  const outdated = blocks.filter((b) => b.source === "default_adopted_outdated").length;

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`Texto-base do PCMSO — ${company.data.razaoSocial}`}
        backHref={`/companies/${id}/pcmso`}
        description="Textos que compõem o PCMSO. Os blocos fixos são do modelo; os editáveis são revisados pelo médico responsável pelo PCMSO, com versões."
      />
      <section className="glass-card flex flex-col gap-2 rounded-xl p-5 text-sm">
        <p role="status">
          Modelo {templateVersion}:{" "}
          {onDefault
            ? `${onDefault} bloco(s) editável(is) ainda no texto padrão, sem revisão do médico responsável.`
            : "todos os blocos editáveis foram revisados pelo médico responsável."}
          {outdated
            ? ` ${outdated} bloco(s) com texto padrão adotado e modelo atualizado desde a adoção: o PCMSO mantém o texto adotado até nova revisão.`
            : ""}
        </p>
        <p className="text-text-subtle text-xs">
          {canEdit
            ? "Você é o médico responsável pelo PCMSO em vigor: pode registrar nova versão dos blocos editáveis. Cada registro é uma nova versão; as anteriores ficam no histórico."
            : "Só o médico responsável pelo PCMSO em vigor, com acesso vinculado e identidade verificada, registra textos. Owner, equipe do escritório e psicólogos só consultam."}
        </p>
      </section>
      {history?.ok ? (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
          <header className="flex flex-col gap-1">
            <h2 className="text-text text-base font-semibold">
              Histórico — {history.data.title}
            </h2>
            <Link href={`/companies/${id}/pcmso-text`} className="text-xs underline">
              Fechar histórico
            </Link>
          </header>
          {history.data.versions.length ? (
            <ol className="flex flex-col gap-3">
              {history.data.versions.map((v) => (
                <li key={v.version} className="flex flex-col gap-1">
                  <span className="text-text font-semibold">
                    Versão {v.version} · {v.authorName || "médico responsável"} ·{" "}
                    {formatInstantDate(v.authoredAt)} · modelo {v.templateVersion}
                  </span>
                  <span className="text-text-subtle whitespace-pre-line">
                    {v.revertedToDefault
                      ? `Adotou o texto padrão do modelo ${v.templateVersion}:
${v.body ?? ""}`
                      : v.body}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-text-subtle">
              Nenhuma versão registrada: o PCMSO usa o texto padrão do modelo.
            </p>
          )}
        </section>
      ) : history && !history.ok ? (
        <p role="alert">{history.error.message}</p>
      ) : null}
      {blocks.map((block) => (
        <article
          key={block.key}
          className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm"
        >
          <header className="flex flex-col gap-1">
            <h2 className="text-text text-base font-semibold">
              {block.title}
              {block.reference ? (
                <span className="text-text-subtle font-normal"> ({block.reference})</span>
              ) : null}
            </h2>
            <p
              className={
                block.source === "default" || block.source === "default_adopted_outdated"
                  ? "text-xs text-amber-900"
                  : "text-text-subtle text-xs"
              }
            >
              {block.kind === "fixed" ? "Bloco fixo" : "Bloco editável"} ·{" "}
              {PCMSO_TEXT_SOURCE_LABELS[block.source]}
              {block.version
                ? ` · versão ${block.version} · ${block.authorName ?? "médico responsável"}${
                    block.authoredAt ? ` · ${formatInstantDate(block.authoredAt)}` : ""
                  }`
                : ""}
              {block.kind === "editable" ? (
                <>
                  {" · "}
                  <Link
                    href={`/companies/${id}/pcmso-text?historico=${block.key}`}
                    className="underline"
                  >
                    ver histórico
                  </Link>
                </>
              ) : null}
            </p>
          </header>
          <p className="text-text-subtle whitespace-pre-line">{block.body}</p>
          {canEdit && block.kind === "editable" ? (
            <TextBlockForm
              companyId={id}
              blockKey={block.key}
              body={block.body}
              edited={block.source === "edited"}
            />
          ) : null}
        </article>
      ))}
    </div>
  );
}
