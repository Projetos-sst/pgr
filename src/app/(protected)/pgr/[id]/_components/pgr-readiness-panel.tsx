"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import type { PgrReadinessReport } from "@/shared/domains/pgr/pgr-readiness";
import type { PgrEmissionAction } from "@/shared/domains/pgr/pgr-emission";
import { downloadErrorMessage } from "@/shared/domains/pgr/pgr-download-error";

import { stripTrailingPunctuation } from "../../../_ui/confirm-delete-button";

const PRIMARY = "btn-primary shadow-primary rounded-lg px-4 py-2 text-white";
const SECONDARY =
  "glass-panel text-text-muted hover:text-text rounded-lg px-4 py-2 font-bold";

/**
 * Conferência para geração (F8 · P7). O relatório vem do servidor junto com a página (a mesma
 * leitura que decide o progresso do editor e o CTA do estado): "Conferir novamente" recarrega a
 * página, para o painel, o progresso e o cabeçalho nunca se contradizerem. Conferência que
 * falhou aparece como erro, nunca como "sem pendências".
 *
 * Só apresentação: a geração conferida continua sendo o `POST /api/v1/pgr/[id]/docx` com
 * `purpose: "issue"`, e o servidor refaz a conferência e os gates.
 */
export function PgrReadinessPanel({
  pgrId,
  report,
  primaryAction = null,
  issueBlock = null,
  finalIssue = false,
}: {
  pgrId: string;
  /** `null`: a conferência falhou nesta carga. */
  report: PgrReadinessReport | null;
  /** CTA primário do estado: só "check" e "issue" destacam um botão deste painel. */
  primaryAction?: PgrEmissionAction | null;
  /** Por que a geração conferida seria recusada agora (ex.: aprovação pendente). */
  issueBlock?: string | null;
  /** Aprovação exigida e vigente: a geração conferida registra a emissão final. */
  finalIssue?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function check() {
    setError(null);
    setNotice(null);
    start(() => router.refresh());
  }

  function generate(format: "docx" | "pdf") {
    if (!report) return;
    setError(null);
    setNotice(null);
    start(async () => {
      try {
        const response = await fetch(`/api/v1/pgr/${pgrId}/docx`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            format,
            purpose: "issue",
            expectedSourceSha256: report.sourceSha256,
          }),
        });
        if (!response.ok) {
          const body: unknown = await response.json();
          setError(downloadErrorMessage(body, "Não foi possível gerar o documento."));
          return;
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        const suggested = response.headers
          .get("Content-Disposition")
          ?.match(/filename="([^"]+)"/)?.[1];
        link.download = suggested ?? `pgr.${format}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        if (response.headers.get("X-Pgr-Issue-Id")) {
          setNotice("Emissão conferida registrada. O próximo passo é a assinatura.");
          // A emissão final muda o estado do PGR (o CTA passa a ser a assinatura).
          router.refresh();
        }
      } catch {
        setError("Falha de conexão ao gerar. Tente novamente.");
      }
    });
  }

  const issueLabel = (format: string) =>
    finalIssue ? `Gerar emissão conferida (${format})` : `Gerar ${format} conferido`;
  const canGenerate = report?.ready === true && !issueBlock;

  return (
    <div className="glass-panel flex flex-col gap-3 rounded-xl p-4">
      <h3 className="font-semibold">Conferência para geração</h3>
      <p className="text-sm">
        A conferência identifica pendências de preenchimento e inconsistências; não
        substitui revisão técnica nem assinatura. Os downloads diretos, mais abaixo, são
        prévias.
      </p>
      {report ? (
        <>
          <p role="status">
            {report.blockingCount === 0 && report.warningCount === 0
              ? "Nenhuma pendência de preenchimento encontrada."
              : `${report.blockingCount} pendência(s) de preenchimento · ${report.warningCount} aviso(s) para revisão.`}
          </p>
          {report.issues.length > 0 ? (
            <ul className="flex max-h-96 flex-col gap-2 overflow-auto">
              {report.issues.map((issue, index) => (
                <li
                  key={`${issue.code}-${index}`}
                  className="rounded-lg border p-3 text-sm"
                >
                  <strong>{stripTrailingPunctuation(issue.context)}</strong>:{" "}
                  {issue.message}{" "}
                  <Link className="underline" href={issue.href}>
                    {issue.linkLabel}
                  </Link>
                  <span className="ml-2">
                    {issue.severity === "blocking" ? "Impede geração conferida" : "Aviso"}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p role="alert" className="text-sm font-semibold text-red-800">
          Não foi possível conferir o preenchimento agora. Tente conferir novamente.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={check}
          disabled={pending}
          className={`${primaryAction === "check" ? PRIMARY : SECONDARY} disabled:opacity-50`}
        >
          {pending ? "Processando…" : "Conferir novamente"}
        </button>
        {canGenerate ? (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() => generate("docx")}
              className={primaryAction === "issue" ? PRIMARY : SECONDARY}
            >
              {issueLabel("DOCX")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => generate("pdf")}
              className={SECONDARY}
            >
              {issueLabel("PDF")}
            </button>
          </>
        ) : null}
      </div>
      {report?.ready && issueBlock ? (
        <p role="status" className="text-text-muted text-sm">
          {issueBlock}
        </p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? (
        <p
          role="alert"
          className="rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-xs font-semibold text-red-800"
        >
          {error}
        </p>
      ) : null}
      {report ? <p className="text-sm">{report.notice}</p> : null}
    </div>
  );
}
