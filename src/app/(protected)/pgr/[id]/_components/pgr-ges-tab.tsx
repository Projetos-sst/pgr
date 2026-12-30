"use client";

import { StatusBadge } from "@/app/(protected)/_ui/status-badge";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState, useTransition } from "react";

import {
  addGesToPgrAction,
  removeGesFromPgrAction,
} from "@/shared/server/actions/pgr/pgr-ges";
import type { PgrGesLinkItem } from "@/shared/domains/pgr/pgr-ges";
import type { ConsolidatedGes } from "@/shared/domains/pgr/pgr-consolidated";
import {
  psychosocialEvaluationStatus,
  psychosocialEvaluationStatusLabel,
} from "@/shared/domains/pgr/psychosocial-evaluation";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";

import { EmptyState, Table } from "../../../_ui/list";
import { FormError } from "../../../_ui/form";
import { Button } from "../../../_ui/button";
import { ConfirmModal } from "../../../_ui/confirm-modal";
import { Combobox, type ComboboxSearch } from "../../../_ui/combobox";
import { rowActionDangerClass } from "../../../_ui/row-actions";
import { ToolbarButton } from "../../../_ui/data-list";
import { withReturnTo } from "../../../_ui/return-to";
import { CopyGesToolbarLink } from "../../../ges/_components/copy-ges-link";
import { GesCopiedNotice } from "../../../ges/_components/ges-copied-notice";

const PSYCHOSOCIAL_LINK_LABELS = {
  missing: "Avaliar fatores psicossociais",
  not_identified: "Ver avaliação",
  identified: "Ver riscos psicossociais",
} as const;

export function PsychosocialStatusLink({
  group,
  href,
  readOnly,
}: {
  group: ConsolidatedGes | undefined;
  href: string;
  readOnly: boolean;
}) {
  if (!group) return null;
  const record = group.psychosocialEvaluation ?? null;
  const status = psychosocialEvaluationStatus(group, record);
  const linkLabel = readOnly ? "Ver avaliação" : PSYCHOSOCIAL_LINK_LABELS[status];
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs font-normal">
      <StatusBadge
        tone={status === "missing" ? "amber" : "green"}
        label={psychosocialEvaluationStatusLabel(status, record)}
        wrap
      />
      <Link href={href} className="text-primary underline">
        {linkLabel}
      </Link>
    </p>
  );
}

/** Alterações já confirmadas pelo servidor que a lista do servidor ainda não trouxe. */
export type LocalGesLinkChanges = {
  added: readonly PgrGesLinkItem[];
  removed: readonly string[];
};

/**
 * Lista exibida = a do servidor + os vínculos que a Server Action já confirmou (adicionados ou
 * removidos) e que a renderização do servidor ainda não refletiu. Auditoria final (29/12): na
 * homologação o servidor gravou o vínculo, mas a lista seguiu vazia até recarregar a página. Só
 * entra aqui o que o servidor respondeu `ok` — nunca uma alteração não confirmada. Quando a lista
 * do servidor chega com o vínculo, ela prevalece (sem duplicar).
 */
export function mergeGesLinks(
  server: readonly PgrGesLinkItem[],
  local: LocalGesLinkChanges,
): PgrGesLinkItem[] {
  const removed = new Set(local.removed);
  const kept = server.filter((link) => !removed.has(link.gesId));
  const extra = local.added.filter(
    (link) => !removed.has(link.gesId) && !kept.some((k) => k.gesId === link.gesId),
  );
  return [...kept, ...extra].sort((a, b) => a.gesName.localeCompare(b.gesName, "pt-BR"));
}

export function PgrGesTab({
  pgrId,
  companyId,
  links,
  consolidatedGes,
  companyGesCount,
  readOnly = false,
}: {
  pgrId: string;
  companyId: string;
  links: PgrGesLinkItem[];
  consolidatedGes?: ConsolidatedGes[];
  companyGesCount?: number;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  const [selectedLabel, setSelectedLabel] = useState("");
  const [local, setLocal] = useState<LocalGesLinkChanges>({ added: [], removed: [] });
  const shownLinks = useMemo(() => mergeGesLinks(links, local), [links, local]);
  const [removingGes, setRemovingGes] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const searchGes = useCallback<ComboboxSearch>(
    (input) => searchGesOptionsAction({ ...input, companyId, purpose: "pgr" }),
    [companyId],
  );

  function add() {
    if (!selected) return;
    setError(null);
    startTransition(async () => {
      const gesId = selected;
      const res = await addGesToPgrAction(pgrId, { gesId });
      if (res.ok) {
        const item: PgrGesLinkItem = {
          id: `local-${gesId}`,
          gesId,
          gesName: selectedLabel || "GES vinculado",
          isPreviousVersion: false,
          createdAt: new Date(),
        };
        setLocal((prev) => ({
          added: [...prev.added.filter((l) => l.gesId !== gesId), item],
          removed: prev.removed.filter((id) => id !== gesId),
        }));
        setSelected("");
        setSelectedLabel("");
        router.refresh();
        return;
      }
      setError(
        res.error.code === "DUPLICATE"
          ? "Este GES já está vinculado a este PGR."
          : res.error.message,
      );
    });
  }

  function remove(gesId: string) {
    setError(null);
    startTransition(async () => {
      const res = await removeGesFromPgrAction(pgrId, gesId);
      if (res.ok) {
        setLocal((prev) => ({
          added: prev.added.filter((l) => l.gesId !== gesId),
          removed: [...prev.removed.filter((id) => id !== gesId), gesId],
        }));
        router.refresh();
        return;
      }
      setError(res.error.message);
    });
  }

  function handleConfirmRemove() {
    if (!removingGes) return;
    const targetId = removingGes.id;
    setRemovingGes(null);
    remove(targetId);
  }

  const copyHref = `/ges/copy?pgrId=${encodeURIComponent(pgrId)}`;
  const gesTabHref = `/pgr/${encodeURIComponent(pgrId)}?tab=ges`;
  const newGesHref = `/ges/new?companyId=${encodeURIComponent(companyId)}&pgrId=${encodeURIComponent(pgrId)}`;
  const companyHasNoGes = companyGesCount === 0;
  const searchParams = useSearchParams();
  const copiedGesId = searchParams?.get("copied") ?? null;
  const copiedSkippedEpis = searchParams?.get("skippedEpis") ?? undefined;

  return (
    <section className="flex flex-col gap-6">
      <div className="glass-card flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-text text-base font-bold sm:text-lg">
            Vínculos de Grupos de Exposição Similar (GES)
          </h2>
          <p className="text-text-subtle mt-0.5 text-xs">
            Selecione e vincule os GES da empresa que compõem a análise deste documento
          </p>
        </div>
      </div>

      {copiedGesId ? (
        <GesCopiedNotice
          skippedEpis={copiedSkippedEpis}
          reviewHref={withReturnTo(
            `/ges/${encodeURIComponent(copiedGesId)}/edit#riscos`,
            gesTabHref,
          )}
          reviewLabel="Revisar o GES copiado"
        />
      ) : null}

      <FormError message={error} />

      {!readOnly && companyHasNoGes ? (
        <div className="glass-card flex flex-col gap-3 p-6">
          <p className="text-text text-sm font-semibold">
            Esta empresa ainda não tem GES.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <ToolbarButton href={newGesHref}>Criar GES</ToolbarButton>
            <CopyGesToolbarLink href={copyHref} label="Copiar GES de outro lugar" />
          </div>
        </div>
      ) : null}

      {!readOnly && !companyHasNoGes ? (
        <div className="glass-card flex flex-wrap items-end gap-4 p-6">
          <div className="min-w-[240px] flex-1">
            <Combobox
              label="Selecione o GES"
              name="gesId"
              search={searchGes}
              contextKey={companyId}
              value={selected}
              onChange={(value, option) => {
                setSelected(value);
                setSelectedLabel(option?.label ?? "");
              }}
              placeholder="Digite o nome do GES para buscar"
              emptyMessage="Nenhum GES desta empresa encontrado."
              disabled={pending}
            />
          </div>
          <Button
            label="Vincular GES"
            onClick={add}
            pending={pending}
            pendingLabel="Vincular GES"
            disabled={!selected}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </Button>
          <ToolbarButton href={newGesHref} variant="secondary">
            Criar GES
          </ToolbarButton>
          <CopyGesToolbarLink href={copyHref} label="Copiar GES de outro lugar" />
        </div>
      ) : null}

      {shownLinks.length === 0 ? (
        !companyHasNoGes ? (
          <EmptyState
            title="Nenhum GES vinculado"
            message="Nenhum Grupo de Exposição Similar (GES) foi vinculado a este documento PGR até o momento. Selecione e vincule ao menos um GES acima para compor o inventário."
          />
        ) : null
      ) : (
        <Table
          headers={
            readOnly
              ? ["Grupo de Exposição Similar (GES)"]
              : ["Grupo de Exposição Similar (GES)", "Ações"]
          }
        >
          {shownLinks.map((link) => (
            <tr
              key={link.id}
              className="border-t border-black/5 transition-colors hover:bg-white/20"
            >
              <td className="text-text px-6 py-3.5 text-sm font-bold">
                <div className="flex items-center gap-2.5">
                  <span className="text-primary bg-primary/10 rounded-[6px] px-2 py-0.5 font-mono text-xs font-bold">
                    GES
                  </span>
                  <Link
                    href={withReturnTo(
                      `/ges/${encodeURIComponent(link.gesId)}/edit`,
                      gesTabHref,
                    )}
                    className="focus-visible:outline-primary rounded-sm break-words underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    {link.gesName}
                  </Link>
                  {link.isPreviousVersion ? (
                    <StatusBadge tone="neutral" label="Versão anterior" />
                  ) : null}
                </div>
                <PsychosocialStatusLink
                  readOnly={readOnly}
                  group={consolidatedGes?.find((g) => g.id === link.gesId)}
                  href={withReturnTo(
                    `/pgr/${encodeURIComponent(pgrId)}/ges/${encodeURIComponent(link.gesId)}/psychosocial`,
                    gesTabHref,
                  )}
                />
              </td>
              {!readOnly ? (
                <td className="px-6 py-3.5">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      aria-label="Desvincular"
                      title={`Desvincular ${link.gesName}`}
                      onClick={() =>
                        setRemovingGes({ id: link.gesId, name: link.gesName })
                      }
                      disabled={pending}
                      className={`${rowActionDangerClass} disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M9 17H7A5 5 0 0 1 7 7h2" />
                        <path d="M15 7h2a5 5 0 0 1 4 8" />
                        <path d="M8 12h4" />
                        <path d="M3 3l18 18" />
                      </svg>
                    </button>
                  </div>
                </td>
              ) : null}
            </tr>
          ))}
        </Table>
      )}

      <ConfirmModal
        open={Boolean(removingGes)}
        title="Desvincular GES?"
        description={`Deseja remover o vínculo do Grupo de Exposição Similar "${removingGes?.name ?? ""}" deste documento PGR?`}
        confirmLabel="Desvincular"
        cancelLabel="Cancelar"
        variant="danger"
        pending={pending}
        onConfirm={handleConfirmRemove}
        onCancel={() => setRemovingGes(null)}
      />
    </section>
  );
}
