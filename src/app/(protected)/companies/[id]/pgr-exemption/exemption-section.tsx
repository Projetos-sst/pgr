import Link from "next/link";

import {
  COMPANY_SIZE_LABELS,
  brDate,
  type ExemptionCondition,
  type ExemptionConditionKey,
} from "@/shared/domains/exemption/exemption-common";
import type { PgrExemptionScreen } from "@/shared/server/pgr/pgr-exemption-core";
import type { ActionResult } from "@/shared/server/result";

import { SectionLoadError } from "../../../_ui/section-load-error";
import { StatusBadge } from "../../../_ui/status-badge";
import { DeclarePgrExemptionForm, RevokePgrExemptionForm } from "./exemption-forms";

const DECLARED_KEYS: ReadonlySet<ExemptionConditionKey> = new Set([
  "size",
  "digital_declaration",
]);

function conditionBadge(c: ExemptionCondition) {
  if (c.met) return <StatusBadge tone="green" label="Atendida" />;
  if (DECLARED_KEYS.has(c.key)) return <StatusBadge tone="neutral" label="A declarar" />;
  return <StatusBadge tone="red" label="Não atendida" />;
}

export function PgrExemptionSection({
  companyId,
  result,
  canManage,
}: {
  companyId: string;
  result: ActionResult<PgrExemptionScreen>;
  canManage: boolean;
}) {
  return (
    <section
      id="pgr-exemption"
      className="glass-card flex flex-col gap-3 rounded-[20px] p-6"
    >
      <h2 className="text-text text-base font-extrabold tracking-tight">
        Dispensa do PGR (NR-01 1.8.4)
      </h2>
      {!result.ok ? (
        // P2-E (auditoria final): erro ≠ vazio, com "Tentar novamente" (padrão da F8 · P10).
        <SectionLoadError
          what="a dispensa do PGR"
          retryHref={`/companies/${encodeURIComponent(companyId)}#pgr-exemption`}
        />
      ) : (
        <PgrExemptionBody
          companyId={companyId}
          view={result.data}
          canManage={canManage}
        />
      )}
    </section>
  );
}

function PgrExemptionBody({
  companyId,
  view,
  canManage,
}: {
  companyId: string;
  view: PgrExemptionScreen;
  canManage: boolean;
}) {
  const declaredNow = view.current?.kind === "declared" && view.status !== "revoked";
  const failedAssessed = view.conditions.filter(
    (c) => !c.met && !DECLARED_KEYS.has(c.key),
  );
  return (
    <>
      <p
        role="status"
        className={`text-sm ${view.declared ? "text-text" : "text-amber-900"}`}
      >
        {view.label}
        {view.current?.kind === "declared"
          ? ` (declarada em ${brDate(view.current.declaredAt.slice(0, 10))}).`
          : "."}
      </p>
      <p className="text-text-muted max-w-prose text-xs">
        {view.otherNormsNote} O registro só informa: o PGR pode ser mantido e a avaliação
        psicossocial de cada GES continua sendo conferida.
      </p>
      <ul className="flex flex-col gap-2" aria-label="Condições do NR-01 1.8.4">
        {view.conditions.map((c) => (
          <li key={c.key} className="rounded-lg border border-white/50 p-3 text-sm">
            <p className="text-text flex flex-wrap items-center gap-2">
              {conditionBadge(c)}
              {c.label}
            </p>
            <p className="text-text-muted mt-1 text-xs">{c.state}</p>
          </li>
        ))}
      </ul>
      {canManage ? (
        <>
          {declaredNow ? <RevokePgrExemptionForm companyId={companyId} /> : null}
          {view.status !== "in_force" && failedAssessed.length === 0 ? (
            <DeclarePgrExemptionForm companyId={companyId} />
          ) : null}
          {view.status !== "in_force" && failedAssessed.length > 0 ? (
            <p role="note" className="text-text max-w-prose text-sm">
              A empresa não se enquadra na dispensa hoje:{" "}
              {failedAssessed
                .map((c) => `${c.label.toLowerCase()} (${c.state})`)
                .join("; ")}
              .{" "}
              <Link
                href={`/ges?companyId=${encodeURIComponent(companyId)}`}
                className="text-primary underline"
              >
                Ver os GES da empresa
              </Link>
            </p>
          ) : null}
        </>
      ) : (
        <p role="note" className="text-text-muted text-xs">
          Declarar ou revogar a dispensa é ato do empregador: só o responsável pelo
          escritório.
        </p>
      )}
      <h3 className="text-text text-sm font-semibold">Histórico</h3>
      {view.history.length === 0 ? (
        <p role="status" className="text-text-subtle text-sm">
          Nenhuma declaração registrada.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {view.history.map((e) => (
            <li key={e.id} className="rounded-lg border border-white/50 p-3 text-xs">
              <p className="text-text text-sm">
                {e.kind === "declared"
                  ? `Declarada (${e.companySize ? COMPANY_SIZE_LABELS[e.companySize] : "—"}, GR ${e.riskGradeSnapshot ?? "—"})`
                  : `Revogada: ${e.reason}`}
              </p>
              <p className="text-text-muted">
                Registrada em {brDate(e.declaredAt.slice(0, 10))} · por {e.declaredByName}
                {e.kind === "declared" && e.sizeEvidence
                  ? ` · evidência: ${e.sizeEvidence}`
                  : ""}
                {e.kind === "declared" && e.digitalDeclarationOn
                  ? ` · declaração digital em ${brDate(e.digitalDeclarationOn)}${e.digitalDeclarationReference ? ` (${e.digitalDeclarationReference})` : ""}`
                  : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
