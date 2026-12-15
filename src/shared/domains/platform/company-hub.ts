import {
  TRAIL_WAITING_LABELS,
  type TrailActor,
  type TrailFacts,
  type TrailTrack,
} from "./success-trail";
import { pgrApprovalStep, type TrailTrackState } from "./trail-tracks";

/**
 * Hub da empresa (F8 · P5, §5.5 do desenho) — domínio puro: o estado dos documentos da empresa
 * e o registro das seções de links (`companyHubSections`).
 *
 * Sigilo: só existência e estado. Nenhum dado clínico entra aqui.
 */

// ---------------------------------------------------------------------------------------
// Estado dos documentos (vocabulário do §7.2, ainda sem o componente único da P6)
// ---------------------------------------------------------------------------------------

/**
 * Estado de um documento da empresa. Os rótulos seguem o §7.2 ("Disponível" é a versão oficial
 * em vigor; "Vigente" e "Pendente" não são estados de documento). `none` = ainda não há
 * documento; `error` = a leitura falhou (nunca vira `none`).
 */
export type HubDocumentState =
  | "none"
  | "draft"
  | "preview"
  /** Parecer rejeitado: há apontamentos a corrigir antes de emitir (§7.2 "Em conferência"). */
  | "checking"
  | "awaiting_approval"
  | "awaiting_signature"
  | "signed"
  | "available"
  | "error";

/**
 * Estado de um documento com quem age nele. Na aprovação do PGR, `actor` e `detail` vêm de
 * `pgrApprovalStep` — a mesma fonte da etapa `pgr.approval` da trilha —, para o badge e o
 * próximo passo do mesmo cartão nunca se contradizerem.
 */
export type HubDocumentView = {
  state: HubDocumentState;
  /** Quem age agora (só nos estados que dependem de alguém: aprovação e correção). */
  actor: TrailActor | null;
  /** Texto da situação (o mesmo da etapa da trilha), ou `null` para o significado padrão. */
  detail: string | null;
};

/**
 * Estado do PGR e do PCMSO da empresa. `null` quando o serviço não está ativo para quem pede
 * (não habilitado, fora do acesso ou em erro): o hub não mostra estado de documento de um
 * serviço que ele não mostra.
 */
export type CompanyDocumentStates = {
  pgr: HubDocumentView | null;
  pcmso: HubDocumentView | null;
};

const view = (state: HubDocumentState): HubDocumentView => ({
  state,
  actor: null,
  detail: null,
});

const count = (facts: TrailFacts, key: string) => facts.counts[key] ?? 0;
const failed = (facts: TrailFacts, ...groups: string[]) =>
  groups.some((group) => facts.failed.includes(group));

/**
 * PGR de referência da empresa (o publicado mais recente; senão o mais recente), na ordem do
 * §7.3: publicado → Disponível; assinado → Assinado; pedido de assinatura em aberto → Aguardando
 * assinatura; aprovação exigida e ainda não válida para a versão atual → Aguardando aprovação;
 * senão Rascunho. Grupo que decide o estado e falhou → `error`.
 *
 * `facts` devem vir já com a conferência da aprovação aplicada (`withApprovalVersion`): parecer
 * favorável não conferido contra a versão atual marca `approval_version` como falha.
 */
export function pgrDocumentState(facts: TrailFacts): HubDocumentView {
  if (failed(facts, "pgr")) return view("error");
  if (count(facts, "pgrs") === 0) return view("none");
  if (count(facts, "refPublished") > 0) return view("available");
  if (count(facts, "refSigned") > 0) return view("signed");
  if (count(facts, "refSignaturePending") > 0) return view("awaiting_signature");
  if (failed(facts, "approval")) return view("error");
  if (count(facts, "approvalRequired") > 0 && count(facts, "approvalApproved") === 0) {
    if (failed(facts, "approval_version")) return view("error");
    // Sem revisor (owner designa), parecer pendente ou desatualizado (revisor) e rejeitado
    // (elaborador corrige): ator e texto da mesma regra da etapa `pgr.approval`.
    const step = pgrApprovalStep(facts);
    return {
      state: step.situation === "rejected" ? "checking" : "awaiting_approval",
      actor: step.actor,
      detail: step.description,
    };
  }
  return view("draft");
}

/**
 * PCMSO da empresa: um assinado vigente (não substituído) → Disponível; só prévias → Prévia (sem
 * valor de emissão); nada → `none`. Mais de um assinado vigente é o legado ambíguo (anterior à
 * 0082) que a tela do PCMSO também não escolhe: `error` ("não verificado"), nunca "Disponível".
 */
export function pcmsoDocumentState(facts: TrailFacts): HubDocumentView {
  if (failed(facts, "documents")) return view("error");
  const current = count(facts, "pcmsoCurrentSigned");
  if (current === 1) return view("available");
  if (current > 1) return view("error");
  return view(count(facts, "pcmsoPreviews") > 0 ? "preview" : "none");
}

/** Estados dos documentos, só para os serviços ativos para quem pede. */
export function companyDocumentStates(
  facts: TrailFacts,
  trackStates: Partial<Record<TrailTrack, TrailTrackState>>,
): CompanyDocumentStates {
  return {
    pgr: trackStates.pgr === "active" ? pgrDocumentState(facts) : null,
    pcmso: trackStates.medicine === "active" ? pcmsoDocumentState(facts) : null,
  };
}

export type HubDocumentTone = "green" | "amber" | "red" | "neutral" | "indigo" | "blue";

export const HUB_DOCUMENT_STATE_LABELS: Record<
  HubDocumentState,
  { label: string; tone: HubDocumentTone; meaning: string }
> = {
  none: { label: "Nenhum documento", tone: "neutral", meaning: "Ainda não foi criado." },
  draft: {
    label: "Rascunho",
    tone: "neutral",
    meaning: "Em edição; não vale como documento.",
  },
  preview: {
    label: "Prévia",
    tone: "blue",
    meaning: "Gerada para conferir; sem valor de emissão.",
  },
  checking: {
    label: "Em conferência",
    tone: "amber",
    meaning: "Há pendências a corrigir antes de emitir.",
  },
  awaiting_approval: {
    label: "Aguardando aprovação",
    tone: "amber",
    meaning: "Depende da decisão de outra pessoa.",
  },
  awaiting_signature: {
    label: "Aguardando assinatura",
    tone: "amber",
    meaning: "Pronto; falta a assinatura.",
  },
  signed: {
    label: "Assinado",
    tone: "indigo",
    meaning: "Assinatura registrada; ainda não está disponível.",
  },
  available: { label: "Disponível", tone: "green", meaning: "Versão oficial em vigor." },
  error: {
    label: "Não verificado",
    tone: "red",
    meaning: "Não foi possível ler o estado agora.",
  },
};

/** "Aguardando o revisor designado" → "revisor designado": o ator nos rótulos da Trilha. */
const actorName = (actor: TrailActor) =>
  TRAIL_WAITING_LABELS[actor].replace(/^Aguardando (?:o|a) /, "");

/**
 * Rótulo e significado do badge: "{estado} · {ator}" quando alguém precisa agir (§7.2) e o
 * texto da situação (o mesmo da etapa da trilha) como significado.
 */
export function hubDocumentLabel(doc: HubDocumentView): {
  label: string;
  tone: HubDocumentTone;
  meaning: string;
} {
  const base = HUB_DOCUMENT_STATE_LABELS[doc.state];
  return {
    label: doc.actor ? `${base.label} · ${actorName(doc.actor)}` : base.label,
    tone: base.tone,
    meaning: doc.detail ?? base.meaning,
  };
}

// ---------------------------------------------------------------------------------------
// Seções de links (`companyHubSections`)
// ---------------------------------------------------------------------------------------

export type HubLinkContext = {
  companyId: string;
  /** PGR de referência da empresa (o publicado mais recente; senão o mais recente). */
  pgrId: string | null;
  /**
   * A leitura do PGR falhou: não se sabe se a empresa já tem PGR. O link nunca oferece "criar"
   * nesse caso (evita PGR duplicado); abre a lista de PGRs.
   */
  pgrUnknown: boolean;
};

/**
 * Contexto dos links a partir da trilha da empresa. Sem PGR de referência e com o estado do PGR
 * em erro, a leitura do PGR falhou (com ela ok, o `pgrId` existe ou o estado é `none`).
 */
export function hubLinkContext(trail: {
  companyId: string;
  pgrId: string | null;
  documents: CompanyDocumentStates;
}): HubLinkContext {
  return {
    companyId: trail.companyId,
    pgrId: trail.pgrId,
    pgrUnknown: trail.pgrId === null && trail.documents.pgr?.state === "error",
  };
}

export type CompanyHubLink = {
  /** Estável: usado em testes. */
  key: string;
  label: string;
  href: (ctx: HubLinkContext) => string;
};

export type CompanyHubSection = {
  key: string;
  title: string;
  /** Âncora da seção no hub (`#medicina` é o destino do "PCMSO por empresa", M2). */
  anchor: string;
  /**
   * Serviço de que a seção depende. `null` = cadastros da própria empresa, que existem com ou
   * sem serviço. Com serviço: a seção só aparece com ele habilitado e dentro do acesso.
   */
  service: Exclude<TrailTrack, "office"> | null;
  links: CompanyHubLink[];
};

const enc = encodeURIComponent;
const sub = (path: string) => (c: HubLinkContext) =>
  `/companies/${enc(c.companyId)}${path}`;
const filtered = (path: string) => (c: HubLinkContext) =>
  `${path}?companyId=${enc(c.companyId)}`;

/**
 * Registro das seções do hub. Só rotas que existem e, nos links de lista, só páginas que leem
 * `?companyId=` (as outras abrem a lista inteira, sem filtro). A pilha da Medicina acrescenta as
 * seções dela aqui (M2: cronograma, textos, campanhas, fadiga, clínicas).
 */
export const companyHubSections: readonly CompanyHubSection[] = [
  {
    key: "registry",
    title: "Cadastros da empresa",
    anchor: "cadastros",
    service: null,
    links: [
      { key: "edit", label: "Dados da empresa", href: sub("/edit") },
      { key: "services", label: "Serviços da empresa", href: sub("/services") },
      { key: "work_units", label: "Unidades de obra", href: filtered("/work-units") },
      { key: "job_roles", label: "Funções", href: filtered("/job-roles") },
      { key: "ges", label: "GES", href: filtered("/ges") },
      { key: "employees", label: "Funcionários", href: filtered("/employees") },
    ],
  },
  {
    key: "pgr",
    title: "PGR / Segurança do Trabalho",
    anchor: "pgr",
    service: "pgr",
    links: [
      { key: "risks", label: "Riscos", href: filtered("/risks") },
      {
        key: "pgr",
        label: "PGR",
        href: (c) =>
          c.pgrId
            ? `/pgr/${enc(c.pgrId)}`
            : c.pgrUnknown
              ? "/pgr"
              : `/pgr/new?companyId=${enc(c.companyId)}`,
      },
      { key: "machines", label: "Máquinas e equipamentos", href: sub("/machines") },
      {
        key: "safety_inspections",
        label: "Inspeções de segurança",
        href: filtered("/safety-inspections"),
      },
    ],
  },
  {
    key: "medicine",
    title: "Medicina do Trabalho",
    anchor: "medicina",
    service: "medicine",
    links: [
      { key: "medicine_panel", label: "Painel da Medicina", href: filtered("/medicine") },
      { key: "health_exams", label: "Exames e ASO", href: filtered("/health-exams") },
      {
        key: "medical_risks",
        label: "Riscos para Medicina",
        href: sub("/medical-risks"),
      },
      {
        key: "pcmso_coordinator",
        label: "Coordenador do PCMSO",
        href: sub("/pcmso-coordinator"),
      },
      { key: "exam_proposal", label: "Proposta de exames", href: sub("/exam-proposal") },
      { key: "exam_plan", label: "Plano de exames", href: sub("/exam-plan") },
      {
        key: "interpretation_criteria",
        label: "Critérios de interpretação",
        href: sub("/interpretation-criteria"),
      },
      {
        key: "pcmso_readiness",
        label: "Conferência do PCMSO",
        href: sub("/pcmso-readiness"),
      },
      { key: "pcmso", label: "PCMSO", href: sub("/pcmso") },
      {
        key: "analytical_report",
        label: "Relatório analítico",
        href: sub("/analytical-report"),
      },
    ],
  },
];

/**
 * Seção do hub para quem pede:
 * - `visible`: os links aparecem;
 * - `error`: não foi possível saber se o serviço está habilitado — a seção mostra o erro (nunca
 *   some como se o serviço estivesse desabilitado);
 * - `hidden`: serviço não habilitado (o painel de serviços explica) ou fora do acesso de quem
 *   pede (o colaborador só vê as seções da área dele).
 */
export type HubSectionVisibility = "visible" | "error" | "hidden";

export function hubSectionVisibility(
  section: CompanyHubSection,
  trackStates: Partial<Record<TrailTrack, TrailTrackState>>,
): HubSectionVisibility {
  if (section.service === null) return "visible";
  switch (trackStates[section.service]) {
    case "active":
      return "visible";
    case "error":
      return "error";
    default:
      return "hidden";
  }
}

/** Estado de cada serviço da empresa, a partir das trilhas (`TrailTrackView.state`). */
export function trackStatesOf(
  tracks: readonly { key: TrailTrack; state: TrailTrackState }[],
): Partial<Record<TrailTrack, TrailTrackState>> {
  return Object.fromEntries(tracks.map((track) => [track.key, track.state]));
}
