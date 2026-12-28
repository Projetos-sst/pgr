"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { getPgrReadinessAction } from "@/shared/server/actions/pgr/pgr-readiness";

type Report = Extract<
  Awaited<ReturnType<typeof getPgrReadinessAction>>,
  { ok: true }
>["data"];

/**
 * Detalhe da etapa "Assinar o PGR" (§3.4): a conferência do PGR não é uma etapa com fato
 * próprio; aqui ela só é consultada (mesma Server Action do editor) e lista as pendências com
 * o link para corrigir. Não gera documento nem muda nada: a Trilha orienta e não executa.
 */
export function PgrReadinessCheck({ pgrId }: { pgrId: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function check() {
    setError(null);
    start(async () => {
      const result = await getPgrReadinessAction(pgrId);
      if (result.ok) setReport(result.data);
      else {
        setReport(null);
        setError(result.error.message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-2 border-t border-black/5 pt-3 sm:pl-12">
      <button
        type="button"
        onClick={check}
        disabled={pending}
        className="self-start rounded-xl border border-[#5b63f5]/40 px-3.5 py-1.5 text-xs font-bold text-[#5b63f5] disabled:opacity-50"
      >
        {pending ? "Conferindo…" : "Conferir o preenchimento do PGR"}
      </button>
      {error ? (
        <p role="alert" className="text-xs font-semibold text-red-800">
          Não foi possível conferir agora: {error}
        </p>
      ) : null}
      {report ? (
        <div className="flex flex-col gap-1.5 text-xs text-[#52576e]">
          <p role="status">
            {report.blockingCount === 0 && report.warningCount === 0
              ? "Nenhuma pendência de preenchimento encontrada."
              : `${report.blockingCount} pendência(s) de preenchimento · ${report.warningCount} aviso(s) para revisão.`}
          </p>
          {report.issues.length > 0 ? (
            <ul className="flex max-h-64 flex-col gap-1 overflow-auto">
              {report.issues.map((issue, index) => (
                <li key={`${issue.code}-${index}`}>
                  <strong>{issue.context}</strong>: {issue.message}{" "}
                  <Link className="underline" href={issue.href}>
                    Corrigir
                  </Link>{" "}
                  <span className="text-text-muted">
                    ({issue.severity === "blocking" ? "pendência" : "aviso"})
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
