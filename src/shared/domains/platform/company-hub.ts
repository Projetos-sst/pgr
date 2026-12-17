import {
  describeDocumentState,
  type DocumentLifecycle,
  type DocumentTone,
} from "@/shared/domains/documents/lifecycle";

import type { TrailActor, TrailFacts, TrailTrack } from "./success-trail";
import { pgrApprovalStep, type TrailTrackState } from "./trail-tracks";

/**
 * Hub da empresa (F8 · P5, §5.5 do desenho) — domínio puro: o estado dos documentos da empresa
 * e o registro das seções de links (`companyHubSections`).
 *
 * Sigilo: só existência e estado. Nenhum dado clínico entra aqui.
 */

// ---------------------------------------------------------------------------------------
// Estado dos documentos (vocabulário do §7.2: `domains/documents/lifecycle.ts`, P6)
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
 * Diferença conhecida com o editor do PGR (F8 · P7, revisão P2-5): o §7.3 põe "conferência com
 * bloqueio" em Em conferência, mas o hub não tem a conferência de preenchimento — ela exige o
 * snapshot de geração de cada PGR (`getPgrGenerationSnapshot`), uma leitura pesada por empresa
 * que os fatos da trilha não carregam. Aqui, pendência de preenchimento fica em Rascunho; o
 * editor (`pgrEmissionView`), que carrega a conferência, mostra Em conferência. Os dois
 * concordam em todos os outros estados (assinatura e aprovação: mesma regra).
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

export type HubDocumentTone = DocumentTone;

/**
 * O estado do hub no vocabulário único (`lifecycle.ts`, P6): os estados do §7.2 passam direto,
 * `none` é "Nenhum documento" e `error` é "Não verificado" (nunca vira `none`). Ator e texto da
 * situação seguem os de `pgrApprovalStep`.
 */
export function hubDocumentLifecycle(doc: HubDocumentView): DocumentLifecycle {
  return {
    state: doc.state === "error" ? "unverified" : doc.state,
    actor: doc.actor,
    detail: doc.detail,
  };
}

/**
 * Rótulo e significado do badge: "{estado} · {ator}" quando alguém precisa agir (§7.2) e o
 * texto da situação (o mesmo da etapa da trilha) como significado.
 */
export function hubDocumentLabel(doc: HubDocumentView): {
  label: string;
  tone: HubDocumentTone;
  meaning: string;
} {
  return describeDocumentState(hubDocumentLifecycle(doc));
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
  /**
   * F8 · M2: quem pede pode registrar na área Saúde (`loadEffectiveCapabilities`, §10). Só decide
   * se os links de CADASTRO aparecem; os de leitura dependem da seção (serviço e área).
   */
  canWriteHealth?: boolean;
};

/**
 * Contexto dos links a partir da trilha da empresa. Sem PGR de referência e com o estado do PGR
 * em erro, a leitura do PGR falhou (com ela ok, o `pgrId` existe ou o estado é `none`).
 */
export function hubLinkContext(
  trail: {
    companyId: string;
    pgrId: string | null;
    documents: CompanyDocumentStates;
  },
  options: { canWriteHealth?: boolean } = {},
): HubLinkContext {
  return {
    companyId: trail.companyId,
    pgrId: trail.pgrId,
    pgrUnknown: trail.pgrId === null && trail.documents.pgr?.state === "error",
    canWriteHealth: options.canWriteHealth ?? false,
  };
}

export type CompanyHubLink = {
  /** Estável: usado em testes. */
  key: string;
  label: string;
  href: (ctx: HubLinkContext) => string;
  /**
   * Link de cadastro numa área (F8 · M2): só aparece quando a capacidade efetiva confirma a
   * escrita nela. Sem o campo, é link de leitura.
   */
  write?: "health";
  /**
   * Página do escritório inteiro, sem filtro de empresa pela URL (cadastros de médicos e clínicas,
   * formulário de exame que escolhe o funcionário). Todo outro link leva à própria empresa.
   */
  officeWide?: true;
};

/** Links da seção para quem pede: os de cadastro só com a escrita confirmada na área. */
export function hubSectionLinks(
  section: CompanyHubSection,
  ctx: HubLinkContext,
): CompanyHubLink[] {
  return section.links.filter((link) => !link.write || ctx.canWriteHealth === true);
}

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
 * `?companyId=` (as outras abrem a lista inteira, sem filtro). As seções da Medicina (F8 · M2)
 * dependem do serviço e da área Saúde de quem pede (a mesma regra da trilha).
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
  /*
   * Medicina (F8 · M2): só telas que já existem, agrupadas pela jornada. Nenhum link leva a
   * prontuário, diagnóstico ou dado clínico individual: afastamentos, CAT e imunização individual
   * ficam na ficha do funcionário (com o gate dela), e a fadiga só tem dado agregado.
   */
  {
    key: "medicine",
    title: "Medicina do Trabalho · PCMSO",
    anchor: "medicina",
    service: "medicine",
    links: [
      { key: "medicine_panel", label: "Painel da Medicina", href: filtered("/medicine") },
      {
        key: "pcmso_coordinator",
        label: "Coordenação do PCMSO",
        href: sub("/pcmso-coordinator"),
      },
      {
        key: "medical_risks",
        label: "Riscos para Medicina",
        href: sub("/medical-risks"),
      },
      { key: "exam_proposal", label: "Proposta de exames", href: sub("/exam-proposal") },
      { key: "exam_plan", label: "Plano de exames", href: sub("/exam-plan") },
      {
        key: "interpretation_criteria",
        label: "Critérios de interpretação e condutas",
        href: sub("/interpretation-criteria"),
      },
      { key: "pcmso_text", label: "Texto-base do PCMSO", href: sub("/pcmso-text") },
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
  {
    key: "medicine_exams",
    title: "Medicina do Trabalho · Exames e ASO",
    anchor: "medicina-exames",
    service: "medicine",
    links: [
      {
        key: "health_exams",
        label: "Exames, ASO e aptidões específicas",
        href: filtered("/health-exams"),
      },
      {
        key: "health_exam_new",
        label: "Registrar exame",
        href: () => "/health-exams/new",
        write: "health",
        officeWide: true,
      },
      {
        key: "complementary",
        label: "Exames complementares e recibos",
        href: filtered("/health-exams/complementares"),
      },
      { key: "clinics", label: "Clínicas", href: () => "/clinics", officeWide: true },
      { key: "medicos", label: "Médicos", href: () => "/medicos", officeWide: true },
    ],
  },
  {
    key: "medicine_schedules",
    title: "Medicina do Trabalho · Cronogramas e ações de saúde",
    anchor: "medicina-cronogramas",
    service: "medicine",
    links: [
      {
        key: "pcmso_schedule",
        label: "Cronograma nominal de exames",
        href: sub("/pcmso-schedule"),
      },
      {
        key: "pcmso_action_schedule",
        label: "Cronograma anual de ações",
        href: sub("/pcmso-action-schedule"),
      },
      {
        key: "health_campaigns",
        label: "Campanhas de saúde",
        href: sub("/health-campaigns"),
      },
      {
        key: "immunization",
        label: "Imunização ocupacional",
        href: sub("/immunization"),
      },
      {
        key: "fatigue_program",
        label: "Programa de fadiga (dados agregados)",
        href: sub("/fatigue-program"),
      },
    ],
  },
  {
    key: "medicine_workers",
    title: "Medicina do Trabalho · Acompanhamento",
    anchor: "medicina-acompanhamento",
    service: "medicine",
    links: [
      {
        key: "employee_health",
        label: "Afastamentos, CAT pendentes e imunização (na ficha do funcionário)",
        href: filtered("/employees"),
      },
      {
        key: "pgr_communications",
        label: "Comunicações ao PGR",
        href: sub("/pgr-communications"),
      },
      {
        key: "custody_transfers",
        label: "Transferência de prontuários (na coordenação)",
        href: sub("/pcmso-coordinator"),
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
