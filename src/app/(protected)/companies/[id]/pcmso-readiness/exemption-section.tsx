import type { PcmsoExemptionView } from "@/shared/server/medicine/pcmso-exemption-core";
import { COMPANY_SIZE_LABELS } from "@/shared/domains/medicine/pcmso-exemption";
import type { ActionResult } from "@/shared/server/result";

import { DeclareExemptionForm, RevokeExemptionForm } from "./exemption-forms";

const brDate = (iso: string) =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Dispensa do PCMSO (NOB-110 F6c1, NR-01 1.8.6): condições vivas, declaração e histórico. Declarar
 * e revogar só aparecem para o owner; erro de leitura aparece como erro, nunca como "sem dados".
 */
export function ExemptionSection({
  companyId,
  result,
  canManage,
}: {
  companyId: string;
  result: ActionResult<PcmsoExemptionView>;
  canManage: boolean;
}) {
  return (
    <section id="dispensa" className="glass-card flex flex-col gap-3 rounded-xl p-5">
      <h2 className="text-text text-base font-semibold">
        Dispensa do PCMSO (NR-01 1.8.6)
      </h2>
      {!result.ok ? (
        <p role="alert" className="text-danger text-sm">
          Não foi possível conferir a dispensa do PCMSO: {result.error.message}
        </p>
      ) : (
        <ExemptionBody companyId={companyId} view={result.data} canManage={canManage} />
      )}
    </section>
  );
}

function ExemptionBody({
  companyId,
  view,
  canManage,
}: {
  companyId: string;
  view: PcmsoExemptionView;
  canManage: boolean;
}) {
  return (
    <>
      <p
        role="status"
        className={`text-sm ${view.exempt ? "text-text" : "text-amber-900"}`}
      >
        {view.label}
        {view.current?.kind === "declared" && view.current.validUntil
          ? ` (declarada em ${brDate(view.current.validFrom)}, válida até ${brDate(view.current.validUntil)}).`
          : "."}
      </p>
      <p className="text-text-subtle text-xs">
        {view.examsNote} Na dúvida, a empresa continua obrigada. A dispensa vale daqui em
        diante: nenhum exame, ASO, pendência ou PCMSO já registrado é apagado.
      </p>
      <ul className="flex flex-col gap-2" aria-label="Condições do NR-01 1.8.6">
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
        view.current?.kind === "declared" && view.status !== "revoked" ? (
          <RevokeExemptionForm companyId={companyId} />
        ) : null
      ) : (
        <p role="note" className="text-text-subtle text-xs">
          Declarar ou revogar a dispensa é ato do empregador: só o responsável pelo
          escritório.
        </p>
      )}
      {canManage && view.status !== "in_force" ? (
        <DeclareExemptionForm companyId={companyId} />
      ) : null}
      <h3 className="text-text text-sm font-semibold">Histórico</h3>
      {view.history.length === 0 ? (
        <p role="status" className="text-text-subtle text-sm">
          Nenhuma declaração registrada: a empresa é obrigada ao PCMSO.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {view.history.map((e) => (
            <li key={e.id} className="rounded-lg border border-white/50 p-3 text-xs">
              <p className="text-text text-sm">
                {e.kind === "declared"
                  ? `Declarada (${e.companySize ? COMPANY_SIZE_LABELS[e.companySize] : "—"}, GR ${e.riskGradeSnapshot ?? "—"}), válida de ${brDate(e.validFrom)} a ${e.validUntil ? brDate(e.validUntil) : "—"}`
                  : `Revogada em ${brDate(e.validFrom)}: ${e.reason}`}
              </p>
              <p className="text-text-subtle">
                Registrada em{" "}
                {new Date(e.declaredAt).toLocaleString("pt-BR", {
                  timeZone: "America/Sao_Paulo",
                })}
                {" · "}por {e.declaredBy}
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
