"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import type { Pgr } from "@/shared/domains/pgr/pgr";
import type { PgrGesLinkItem } from "@/shared/domains/pgr/pgr-ges";
import type { PgrRevisionListItem } from "@/shared/domains/pgr/pgr-revision";
import type { PgrConsolidated } from "@/shared/domains/pgr/pgr-consolidated";
import { isPgrEditLocked } from "@/shared/domains/pgr/pgr-lock";
import type { PgrSignatureView } from "@/shared/domains/pgr/pgr-signature";
import type { DocumentListItem } from "@/shared/domains/documents/documents";
import { documentStateLabel } from "@/shared/domains/documents/lifecycle";
import type { Nr18ChecklistSummary } from "@/shared/domains/documents/nr18";
import type { PgrEpiRelationItem } from "@/shared/domains/pgr/epi-relation";
import type { PgrReadinessReport } from "@/shared/domains/pgr/pgr-readiness";
import {
  pgrEmissionView,
  pgrStepChecked,
  type PgrEmissionApproval,
  type PgrEmissionCta,
} from "@/shared/domains/pgr/pgr-emission";
import { publishPgrAction } from "@/shared/server/actions/pgr/pgr";

import { DocumentStatusBadge } from "../../../_ui/document-status-badge";
import { PgrBasicInfoTab } from "./pgr-basic-info-tab";
import { PgrGesTab } from "./pgr-ges-tab";
import { PgrRevisionsTab } from "./pgr-revisions-tab";
import { PgrConsolidatedTab } from "./pgr-consolidated-tab";
import { PgrSignaturePanel } from "./pgr-signature-panel";
import { PgrDocumentsTab, type PgrFinalIssueItem } from "./pgr-documents-tab";
import { parseOpenRiskId, parsePgrEditorTab, type PgrEditorTab } from "./pgr-editor-tab";

type TabKey = PgrEditorTab;

interface StepItem {
  key: TabKey;
  label: string;
  subtitle: string;
  stepNumber: number;
  completed: boolean;
  /** Etapa opcional: aparece marcada e não entra na conta do progresso (D-4). */
  optional?: boolean;
  unlocked: boolean;
  lockReason?: string;
}

const PRIMARY_BUTTON =
  "btn-primary shadow-primary rounded-card flex w-fit shrink-0 items-center gap-2 px-4 py-2.5 text-xs font-bold text-white sm:text-sm";
const SECONDARY_BUTTON =
  "glass-panel text-text-muted hover:text-text rounded-card flex items-center gap-2 px-4 py-2 text-xs font-bold transition-all sm:text-sm";

function readinessSubtitle(readiness: PgrReadinessReport | null): string {
  if (!readiness) return "Conferência não verificada";
  if (readiness.blockingCount === 0) return "Conferência sem pendências";
  return readiness.blockingCount === 1
    ? "1 pendência de preenchimento"
    : `${readiness.blockingCount} pendências de preenchimento`;
}

export function PgrEditorTabs({
  pgrId,
  pgr,
  isPublished,
  companyName,
  workUnitName,
  gesLinks,
  companyGesCount,
  revisions,
  consolidated,
  signature,
  linkedDocuments,
  linkedDocumentsTotal,
  technicianDocuments,
  technicianDocumentsTotal,
  nr18Checklist,
  epiRelation,
  approval,
  finalIssues = [],
  readiness,
  initialTab = "basic",
}: {
  pgrId: string;
  pgr: Pgr;
  isPublished: boolean;
  companyName: string;
  workUnitName: string | null;
  gesLinks: PgrGesLinkItem[];
  companyGesCount?: number;
  revisions: PgrRevisionListItem[];
  consolidated: PgrConsolidated | null;
  signature?: PgrSignatureView;
  linkedDocuments: DocumentListItem[];
  linkedDocumentsTotal: number;
  technicianDocuments: DocumentListItem[];
  technicianDocumentsTotal: number;
  /** Checklist NR-18 (#48); `null` quando a unidade do PGR não é Obra/Canteiro. */
  nr18Checklist: Nr18ChecklistSummary | null;
  /** Relação de EPIs derivada do cadastro (#48) — nunca digitada. */
  epiRelation: PgrEpiRelationItem[];
  /** Fatos da aprovação deste PGR; `null` quando a leitura falhou (nunca "sem aprovação"). */
  approval: PgrEmissionApproval | null;
  /** Emissões finais já persistidas, da mais nova para a mais antiga. */
  finalIssues?: PgrFinalIssueItem[];
  /** Conferência de preenchimento; `null` quando falhou (nunca "sem pendências"). */
  readiness: PgrReadinessReport | null;
  /** Aba pedida pela URL (`?tab=`, já validada); bloqueada cai na Identificação. */
  initialTab?: TabKey;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // A aba vive na URL (G-18). O clique troca a aba na hora e reescreve `?tab=` com
  // `history.replaceState` — integrado ao roteador do Next (`useSearchParams` acompanha), sem
  // nova renderização no servidor, sem rolar a página e sem empilhar entradas: o "voltar" do
  // navegador sai do editor em vez de passear pelas abas. Se a URL mudar por fora (link com
  // `?tab=`, voltar/avançar), a aba acompanha; URL sem `?tab=` (ex.: link de pendência para
  // `/pgr/{id}`) é a Identificação, como no servidor (revisão P2-2).
  const urlTab = searchParams?.get("tab") ?? null;
  const [requested, setRequested] = useState<TabKey>(initialTab);
  const [seenUrlTab, setSeenUrlTab] = useState(urlTab);
  if (urlTab !== seenUrlTab) {
    setSeenUrlTab(urlTab);
    setRequested(parsePgrEditorTab(urlTab));
  }
  const [lockNotice, setLockNotice] = useState<string | null>(null);
  const [liveSignature, setLiveSignature] = useState<PgrSignatureView | undefined>(
    signature,
  );
  const [publishPending, startPublishTransition] = useTransition();

  // Mesma regra que o servidor impõe em toda escrita (`assertPgrEditable`) — aqui ela só
  // antecipa o bloqueio na tela; quem garante a invariante é a Server Action / o REST.
  const isLocked = isPgrEditLocked({
    signatureState: liveSignature?.state ?? "none",
    publishedAt: isPublished ? new Date() : null,
  });

  // Métricas de riscos reais derivadas da visão consolidada
  let totalRisks = 0;
  let criticalCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let pendingMeasuresCount = 0;

  if (consolidated && consolidated.ges) {
    for (const g of consolidated.ges) {
      for (const r of g.risks) {
        totalRisks++;
        const level = r.riskLevel;
        const res = r.result;

        if (
          res === "intolerable" ||
          res === "substantial" ||
          (level != null && level >= 15)
        ) {
          criticalCount++;
        } else if (res === "moderate" || (level != null && level >= 10)) {
          highCount++;
        } else if (res === "tolerable" || (level != null && level >= 5)) {
          mediumCount++;
        } else if (res === "trivial" || (level != null && level < 5)) {
          lowCount++;
        }

        for (const m of r.measures) {
          if (m.state === "without_plan" || m.state === "overdue") {
            pendingMeasuresCount++;
          }
        }
      }
    }
  }

  const unclassifiedCount =
    totalRisks - criticalCount - highCount - mediumCount - lowCount;

  // Liberação das abas: fatos do cadastro (inalterado), para navegar enquanto preenche.
  const signatureState = liveSignature?.state ?? "none";
  const stepBasicFilled = Boolean(pgr.companyId && pgr.issuedAt && pgr.validUntil);
  const stepGesLinked = gesLinks.length > 0;
  const signatureStarted =
    isPublished || signatureState === "pending" || signatureState === "signed";

  // Conclusão das etapas e progresso (G-19): a MESMA conferência do painel
  // (`getPgrReadinessAction`), etapa por etapa — o editor nunca dá como concluído o que a
  // conferência acusa, nem o contrário. Conferência indisponível → nada concluído por ela.
  const stepBasicDone = stepBasicFilled && pgrStepChecked("basic", readiness);
  const stepGesDone = stepGesLinked && pgrStepChecked("ges", readiness);
  const stepRisksDone = stepGesLinked && pgrStepChecked("consolidated", readiness);
  const stepCheckDone = readiness?.ready === true;
  // D-1: o PGR só está concluído publicado; assinado sem publicação ainda não.
  const stepSignatureDone = isPublished;

  // Estado do PGR e o ÚNICO CTA primário do momento (U-15). Só apresentação: os gates do
  // servidor decidem; aqui o CTA só aparece para quem pode executá-lo.
  const emission = pgrEmissionView(pgrId, {
    signature: signatureState,
    isPublished,
    approval,
    readiness,
  });

  // Regras de liberação gradual:
  // 1. Identificação -> sempre liberada
  // 2. Vínculos de GES -> liberado após Identificação
  // 3. Inventário de Riscos -> liberado após Vínculos de GES
  // 4. Revisões -> liberado após Identificação
  // 5. Conferência e documentos -> liberado após Identificação
  // 6. Assinatura -> após Identificação e GES, com riscos mapeados ou conferência sem
  //    pendências (a mesma que libera a geração); sempre liberada com pedido aberto, assinado
  //    ou publicado, para acompanhar e publicar.
  const isBasicUnlocked = true;
  const isGesUnlocked = stepBasicFilled;
  const isRisksUnlocked = stepBasicFilled && stepGesLinked;
  const isRevisionsUnlocked = stepBasicFilled;
  const isSignatureUnlocked =
    signatureStarted ||
    (stepBasicFilled && stepGesLinked && (totalRisks > 0 || stepCheckDone));
  const isDocumentsUnlocked = stepBasicFilled;

  const steps: StepItem[] = [
    {
      key: "basic",
      label: "Identificação",
      subtitle: workUnitName ?? "Empresa & obra",
      stepNumber: 1,
      completed: stepBasicDone,
      unlocked: isBasicUnlocked,
    },
    {
      key: "ges",
      label: "Vínculos de GES",
      subtitle: `${gesLinks.length} ${gesLinks.length === 1 ? "GES vinculado" : "GES vinculados"}`,
      stepNumber: 2,
      completed: stepGesDone,
      unlocked: isGesUnlocked,
      lockReason:
        "Preencha a data de emissão e validade na etapa 1 (Identificação) para liberar.",
    },
    {
      key: "consolidated",
      label: "Inventário de Riscos",
      subtitle: `${totalRisks} ${totalRisks === 1 ? "risco mapeado" : "riscos mapeados"} · ${pendingMeasuresCount} ${pendingMeasuresCount === 1 ? "medida pendente" : "medidas pendentes"}`,
      stepNumber: 3,
      completed: stepRisksDone,
      unlocked: isRisksUnlocked,
      lockReason:
        "Vincule ao menos um GES na etapa 2 (Vínculos de GES) para compor o inventário.",
    },
    {
      key: "revisions",
      label: "Revisões",
      subtitle: `Opcional · ${revisions.length} ${revisions.length === 1 ? "registrada" : "registradas"}`,
      stepNumber: 4,
      completed: revisions.length > 0,
      optional: true,
      unlocked: isRevisionsUnlocked,
      lockReason:
        "Preencha a etapa 1 (Identificação) para liberar o histórico de revisões.",
    },
    {
      key: "documents",
      label: "Conferência e documentos",
      subtitle: readinessSubtitle(readiness),
      stepNumber: 5,
      completed: stepCheckDone,
      unlocked: isDocumentsUnlocked,
      lockReason:
        "Para conferir e gerar o documento, preencha empresa, data de emissão e validade na etapa 1 (Identificação) e salve.",
    },
    {
      key: "signature",
      label: "Assinatura e publicação",
      // Rótulo do vocabulário único (§7.2): publicado → Disponível; assinado → Assinado.
      subtitle:
        liveSignature?.state === "signed"
          ? `${documentStateLabel(isPublished ? "available" : "signed")} · ${liveSignature.signerName ?? ""}`
          : liveSignature?.state === "pending"
            ? documentStateLabel("awaiting_signature")
            : "Responsável técnico",
      stepNumber: 6,
      completed: stepSignatureDone,
      unlocked: isSignatureUnlocked,
      lockReason:
        "Conclua a Identificação e os Vínculos de GES, e mapeie os riscos ou deixe a conferência sem pendências, para liberar a assinatura.",
    },
  ];

  // A mesma conta nos dois (G-19): o progresso conta as etapas obrigatórias que a tela mostra.
  const requiredSteps = steps.filter((s) => !s.optional);
  const completedStepsCount = requiredSteps.filter((s) => s.completed).length;
  const progressPercent = Math.round((completedStepsCount / requiredSteps.length) * 100);

  // A aba pedida (URL ou clique) só abre se estiver liberada; senão, a Identificação.
  const active: TabKey = steps.find((s) => s.key === requested)?.unlocked
    ? requested
    : "basic";

  function handlePublish() {
    startPublishTransition(async () => {
      const res = await publishPgrAction(pgrId);
      if (res.ok) {
        router.refresh();
      }
    });
  }

  function selectTab(key: TabKey) {
    setRequested(key);
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.set("tab", key);
    params.delete("risk");
    window.history.replaceState(null, "", `${pathname}?${params.toString()}`);
  }

  function handleSelectStep(step: StepItem) {
    if (!step.unlocked) {
      setLockNotice(
        step.lockReason ??
          "Esta etapa está bloqueada até a conclusão dos pré-requisitos.",
      );
      return;
    }
    setLockNotice(null);
    selectTab(step.key);
  }

  // O CTA primário do cabeçalho some quando a pessoa já está na aba dele: lá, o botão do painel
  // é o primário (um só por vez na tela).
  const primary: PgrEmissionCta | null = emission.primary;
  const primaryTab = primary && "tab" in primary.target ? primary.target.tab : null;
  const showHeaderCta = primary !== null && primaryTab !== active;

  // Lista de etapas jogáveis para o rodapé "Avançar" (a ordem da tela)
  const playableStepsKeys: TabKey[] = steps.map((s) => s.key);
  const currentStepIdx = playableStepsKeys.indexOf(active);
  const prevKey = currentStepIdx > 0 ? playableStepsKeys[currentStepIdx - 1] : null;
  const nextKey =
    currentStepIdx >= 0 && currentStepIdx < playableStepsKeys.length - 1
      ? playableStepsKeys[currentStepIdx + 1]
      : null;

  const nextStepObj = steps.find((s) => s.key === nextKey);

  const brDate = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

  return (
    <div className="flex flex-col gap-6">
      {/* Top Header Bar do documento */}
      <div className="glass-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <Link
            href="/pgr"
            className="glass-panel text-text-muted hover:text-text flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] transition-colors"
            aria-label="Voltar para listagem de PGRs"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </Link>
          <div className="bg-primary shadow-primary flex h-12 w-12 shrink-0 items-center justify-center rounded-[15px] text-white">
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-text text-xl font-extrabold tracking-tight sm:text-2xl">
                PGR — {companyName}
              </h1>
              {/* Estado com os fatos da assinatura, da aprovação e da conferência
                  (`pgrEmissionView`). Assinatura e aprovação seguem a regra do hub; a
                  conferência o hub não tem: com pendência bloqueante, o editor mostra "Em
                  conferência" (§7.3) e o hub, "Rascunho" (revisão P2-5). Leitura que falhou →
                  "Não verificado", nunca "Rascunho". */}
              <DocumentStatusBadge
                {...emission.lifecycle}
                // A situação aparece escrita logo abaixo; o `aria-label` não a repete.
                detail={null}
                subject="PGR"
                data-testid="pgr-header-state"
              />
            </div>
            <div className="text-text-subtle mt-1 font-mono text-xs">
              Doc. {pgr.id.slice(0, 8).toUpperCase()} ·{" "}
              {workUnitName ?? "Sem obra/contrato"} · Emitido em {brDate(pgr.issuedAt)}
            </div>
            {emission.lifecycle.detail ? (
              <p
                className="text-text-muted mt-1 text-xs font-medium"
                data-testid="pgr-header-situation"
              >
                {emission.lifecycle.detail}
              </p>
            ) : null}
          </div>
        </div>
        {showHeaderCta && primary ? (
          "href" in primary.target ? (
            <Link
              href={primary.target.href}
              className={PRIMARY_BUTTON}
              data-testid="pgr-primary-cta"
            >
              {primary.label}
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => {
                const target = steps.find((s) => s.key === primaryTab);
                if (target) handleSelectStep(target);
              }}
              className={PRIMARY_BUTTON}
              data-testid="pgr-primary-cta"
            >
              {primary.label}
            </button>
          )
        ) : null}
      </div>

      {/* Alerta de Etapa Bloqueada */}
      {lockNotice ? (
        <div
          role="alert"
          className="glass-card flex items-center justify-between rounded-[16px] border border-amber-400/40 bg-amber-500/10 p-4 text-xs text-amber-900"
        >
          <div className="flex items-center gap-2.5">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="shrink-0 text-amber-600"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span className="font-semibold">{lockNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setLockNotice(null)}
            className="text-[11px] font-bold text-amber-800 underline hover:text-amber-950"
          >
            Entendi
          </button>
        </div>
      ) : null}

      {/* Banner de documento bloqueado para edição */}
      {isLocked ? (
        <div className="glass-card flex items-center gap-3 rounded-[16px] border border-indigo-400/30 bg-indigo-500/8 px-5 py-3.5 text-xs">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="shrink-0 text-indigo-500"
          >
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span className="font-semibold text-indigo-800">
            {isPublished
              ? "Documento publicado — apenas leitura. Nenhuma edição é permitida."
              : "PGR assinado digitalmente — apenas leitura. A partir da assinatura o PGR não pode mais ser editado."}
          </span>
        </div>
      ) : null}

      {/* Editor Body Grid: Stepper + Area Principal */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[250px_1fr]">
        {/* Stepper Lateral Sticky */}
        <aside className="glass-panel flex flex-col gap-1.5 rounded-[20px] p-3 shadow-md lg:sticky lg:top-24">
          <nav
            className="flex flex-col gap-1"
            aria-label="Navegação por capítulos do PGR"
          >
            {steps.map((s) => {
              const isActive = active === s.key;
              const isLocked = !s.unlocked;

              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => handleSelectStep(s)}
                  title={isLocked ? s.lockReason : undefined}
                  aria-current={isActive ? "step" : undefined}
                  className={`flex items-center gap-3 rounded-[13px] p-3 text-left transition-all ${
                    isActive
                      ? "bg-primary shadow-primary text-white"
                      : isLocked
                        ? "text-text-subtle cursor-not-allowed opacity-50 hover:bg-black/5"
                        : "text-text-muted hover:text-text hover:bg-white/30"
                  }`}
                >
                  <span
                    className={`flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      isActive
                        ? "bg-white/25 text-white"
                        : s.completed
                          ? "bg-emerald-600 text-white"
                          : isLocked
                            ? "text-text-subtle bg-black/10"
                            : "text-text-subtle bg-black/10"
                    }`}
                  >
                    {s.completed && !isActive ? (
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                      >
                        <path d="M20 6L9 17l-5-5" />
                      </svg>
                    ) : isLocked && !isActive ? (
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                      >
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                      </svg>
                    ) : (
                      s.stepNumber
                    )}
                  </span>
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="flex items-center justify-between truncate text-xs font-bold sm:text-sm">
                      <span>{s.label}</span>
                    </div>
                    <div
                      className={`truncate text-[11px] ${
                        isActive
                          ? "text-white/80"
                          : s.completed
                            ? "font-medium text-emerald-700"
                            : "text-text-subtle"
                      }`}
                    >
                      {s.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Barra de Progresso */}
          <div
            className="mt-2 border-t border-black/5 px-2 pt-3 pb-1"
            data-testid="pgr-progress"
          >
            <div className="text-text-subtle mb-1.5 flex justify-between text-[11px] font-semibold">
              <span>Progresso</span>
              <span className="text-primary font-bold">{progressPercent}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-black/10">
              <div
                className="bg-primary h-full rounded-full transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <p className="text-text-subtle mt-1.5 text-[11px]">
              {completedStepsCount} de {requiredSteps.length} etapas obrigatórias
              {readiness ? null : (
                <span role="alert" className="mt-1 block font-semibold text-red-800">
                  Não foi possível conferir o preenchimento agora: as etapas não foram
                  verificadas.
                </span>
              )}
            </p>
          </div>
        </aside>

        {/* ÁREA PRINCIPAL */}
        <main className="flex min-w-0 flex-col gap-6">
          {/* KPI Summary Bar (Níveis de Risco Mapeados) */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
            <div className="glass-card flex flex-col rounded-[16px] p-4">
              <span className="text-2xl font-extrabold text-[#d33a3f] sm:text-3xl">
                {criticalCount}
              </span>
              <span className="text-text-subtle mt-0.5 text-xs font-medium">
                Risco crítico
              </span>
            </div>
            <div className="glass-card flex flex-col rounded-[16px] p-4">
              <span className="text-2xl font-extrabold text-[#c9820a] sm:text-3xl">
                {highCount}
              </span>
              <span className="text-text-subtle mt-0.5 text-xs font-medium">
                Risco alto
              </span>
            </div>
            <div className="glass-card flex flex-col rounded-[16px] p-4">
              <span className="text-primary text-2xl font-extrabold sm:text-3xl">
                {mediumCount}
              </span>
              <span className="text-text-subtle mt-0.5 text-xs font-medium">
                Risco moderado
              </span>
            </div>
            <div className="glass-card flex flex-col rounded-[16px] p-4">
              <span className="text-2xl font-extrabold text-[#0e9f6e] sm:text-3xl">
                {lowCount}
              </span>
              <span className="text-text-subtle mt-0.5 text-xs font-medium">
                Risco baixo
              </span>
            </div>
          </div>
          {unclassifiedCount > 0 ? (
            <p className="text-text-subtle -mt-3 text-xs font-medium">
              {unclassifiedCount === 1
                ? "1 risco sem classificação"
                : `${unclassifiedCount} riscos sem classificação`}
            </p>
          ) : null}

          {/* Conteúdo da Etapa Ativa */}
          {active === "basic" ? (
            <PgrBasicInfoTab
              pgrId={pgrId}
              pgr={pgr}
              companyName={companyName}
              workUnitName={workUnitName}
              technicianDocuments={technicianDocuments}
              technicianDocumentsTotal={technicianDocumentsTotal}
              readOnly={isLocked}
            />
          ) : null}
          {active === "ges" ? (
            <PgrGesTab
              pgrId={pgrId}
              companyId={pgr.companyId}
              links={gesLinks}
              consolidatedGes={consolidated?.ges}
              companyGesCount={companyGesCount}
              readOnly={isLocked}
            />
          ) : null}
          {active === "consolidated" ? (
            <PgrConsolidatedTab
              consolidated={consolidated}
              readOnly={isLocked}
              openRiskId={parseOpenRiskId(searchParams?.get("risk")) ?? null}
            />
          ) : null}
          {active === "revisions" ? (
            <PgrRevisionsTab pgrId={pgrId} revisions={revisions} readOnly={isLocked} />
          ) : null}
          {active === "signature" ? (
            <PgrSignaturePanel
              pgrId={pgrId}
              signature={liveSignature}
              onSignatureChange={setLiveSignature}
              isPublished={isPublished}
              onPublish={handlePublish}
              publishPending={publishPending}
              signPrimary={emission.primary?.action === "sign"}
              signatureBlock={emission.signatureBlock}
              reviewsHref={`/pgr/${pgrId}/reviews`}
            />
          ) : null}
          {active === "documents" ? (
            <PgrDocumentsTab
              pgrId={pgrId}
              pgrLabel={`PGR — ${companyName}`}
              linkedDocuments={linkedDocuments}
              linkedTotal={linkedDocumentsTotal}
              nr18Checklist={nr18Checklist}
              epiRelation={epiRelation}
              readiness={readiness}
              primaryAction={emission.primary?.action ?? null}
              issueBlock={emission.issueBlock}
              finalIssue={approval?.status === "approved"}
              finalIssues={finalIssues}
            />
          ) : null}

          {/* Rodapé de Navegação Guiada por Etapas (secundário: o primário é o do estado) */}
          <div className="glass-card flex items-center justify-between p-4">
            {prevKey ? (
              <button
                type="button"
                onClick={() => selectTab(prevKey)}
                className={SECONDARY_BUTTON}
              >
                &larr; Etapa anterior
              </button>
            ) : (
              <div />
            )}

            {nextKey && nextStepObj ? (
              <button
                type="button"
                onClick={() => {
                  handleSelectStep(nextStepObj);
                }}
                className={
                  nextStepObj.unlocked
                    ? SECONDARY_BUTTON
                    : "rounded-card text-text-subtle flex cursor-not-allowed items-center gap-2 bg-black/10 px-4 py-2 text-xs font-bold transition-all sm:text-sm"
                }
              >
                Próxima etapa: {nextStepObj.label} &rarr;
              </button>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}
