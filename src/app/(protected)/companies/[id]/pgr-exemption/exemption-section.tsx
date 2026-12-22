import { COMPANY_SIZE_LABELS, brDate } from "@/shared/domains/exemption/exemption-common";
import type { PgrExemptionView } from "@/shared/server/pgr/pgr-exemption-core";
import type { ActionResult } from "@/shared/server/result";

import { DeclarePgrExemptionForm, RevokePgrExemptionForm } from "./exemption-forms";

export function PgrExemptionSection({
  companyId,
  result,
  canManage,
}: {
  companyId: string;
  result: ActionResult<PgrExemptionView>;
  canManage: boolean;
}) {
  return (
    <section id="pgr-exemption" className="glass-card flex flex-col gap-3 rounded-xl p-5">
      <h2 className="text-text text-base font-semibold">Dispensa do PGR (NR-01 1.8.4)</h2>
      {!result.ok ? (
        <p role="alert" className="text-danger text-sm">
          Não foi possível conferir a dispensa do PGR: {result.error.message}
        </p>
      ) : (
        <PgrExemptionBody companyId={companyId} view={result.data} canManage={canManage} />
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
  view: PgrExemptionView;
  canManage: boolean;
}) {
  const declaredNow = view.current?.kind === "declared" && view.status !== "revoked";
  return (
    <>
      <p role="status" className={`text-sm ${view.declared ? "text-text" : "text-amber-900"}`}>
        {view.label}
        {view.current?.kind === "declared"
          ? ` (declarada em ${brDate(view.current.declaredAt.slice(0, 10))}).`
          : "."}
      </p>
      <p className="text-text-subtle text-xs">
        {view.otherNormsNote} O registro só informa: o PGR pode ser mantido e a avaliação
        psicossocial de cada GES continua sendo conferida.
      </p>
      <ul className="flex flex-col gap-2" aria-label="Condições do NR-01 1.8.4">
        {view.conditions.map((c) => (
          <li key={c.key} className="rounded-lg border border-white/50 p-3 text-sm">
            <p className="text-text">
              <span className={c.met ? "text-text" : "text-danger"}>
                {c.met ? "Atendida" : "Não confirmada"}
              </span>
              {" · "}
              {c.label}
            </p>
            <p className="text-text-subtle text-xs">{c.state}</p>
          </li>
        ))}
      </ul>
      {canManage ? (
        <>
          {declaredNow ? <RevokePgrExemptionForm companyId={companyId} /> : null}
          {view.status !== "in_force" ? (
            <DeclarePgrExemptionForm companyId={companyId} />
          ) : null}
        </>
      ) : (
        <p role="note" className="text-text-subtle text-xs">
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
              <p className="text-text-subtle">
                Registrada em {brDate(e.declaredAt.slice(0, 10))} · por {e.declaredBy}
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
