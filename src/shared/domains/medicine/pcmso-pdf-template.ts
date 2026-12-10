import { escapeHtml, formatCnpj, formatDateBr, safeLogo } from "./aso-pdf-template";
import { riskAgentTypeLabel, riskAgentTypeSchema } from "../pgr/risks";
import { PCMSO_TEXT_SOURCE_LABELS, type PcmsoTextSource } from "./pcmso-text-template";

/**
 * HTML do PDF da PRÉVIA do PCMSO (NOB-109), montado só a partir do conteúdo ARQUIVADO da prévia
 * (imutável, com SHA-256). Puro: sem rede, sem banco; o logo chega pronto como data URI (ou não
 * chega). Aceita prévias v1–v6: campos ausentes são omitidos, nunca inventados — em especial, o
 * texto-base (v4), o plano por tipo e o cronograma nominal (v5) e as campanhas de saúde da empresa
 * (v6) só aparecem se estiverem no conteúdo arquivado. O PCMSO não tem dado clínico
 * individual, e o template só lê os campos conhecidos do conteúdo.
 *
 * O PDF é prévia, não PCMSO assinado: faixa e marca d'água "PRÉVIA", rodapé com a faixa em toda
 * página e linha de assinatura em branco. Nunca imprime assinatura ou imagem de assinatura.
 * O mesmo conteúdo arquivado gera sempre o mesmo HTML (determinístico).
 */

export const PCMSO_PDF_PREVIEW_BANNER = "PRÉVIA — sem validade como PCMSO assinado";

type ArchivedTextBlock = {
  key?: string;
  kind?: string;
  title?: string;
  reference?: string | null;
  body?: string;
  source?: string;
  version?: number | null;
  authorName?: string | null;
  authoredAt?: string | null;
};

/** Conteúdo arquivado como lido do banco (qualquer versão do esquema, 1 a 6). */
export type ArchivedPcmsoContent = {
  schemaVersion?: number;
  notice?: string;
  planningCycle?: { start?: string; end?: string; basis?: string };
  revision?: { triggers?: string[]; administrativeUpdate?: string };
  analyticalReport?: {
    frequency?: string;
    status?: string;
    reportId?: string;
    version?: number;
    periodStart?: string;
    periodEnd?: string;
    contentSha256?: string;
    finalizedOn?: string | null;
    note?: string;
  };
  company?: {
    razaoSocial?: string;
    cnpj?: string;
    cnae?: string;
    mainActivity?: string;
    riskGrade?: number;
    activeEmployees?: number;
    logo?: { path?: string } | null;
  };
  coordinator?: {
    name?: string;
    crm?: string;
    registrationUf?: string | null;
    rqe?: string | null;
    rqeExceptionReason?: string | null;
    startsOn?: string;
    reference?: string;
  };
  riskBasis?: {
    origin?: string;
    reference?: string;
    sources?: {
      id?: string;
      kind?: string;
      origin?: string;
      title?: string;
      version?: string;
      reference?: string;
      documentDate?: string | null;
      preparedBy?: string | null;
      validatedRisks?: number;
      lastValidatedOn?: string | null;
    }[];
  };
  examPlan?: {
    id?: string;
    version?: number;
    approvedAt?: string;
    approvedBy?: string;
    reference?: string;
  };
  /** NOB-110: só existe quando o plano aprovado declara atividade crítica. */
  criticalActivities?: {
    reference?: string;
    basis?: string;
    items?: {
      exposureGroup?: string;
      jobRole?: string;
      label?: string;
      reference?: string;
    }[];
  };
  clinicalExam?: { text?: string; reference?: string };
  interpretation?: {
    reference?: string;
    authorship?: string;
    items?: {
      procedureCode?: string;
      description?: string;
      status?: string;
      criteria?: string;
      conduct?: string;
      author?: string;
      version?: number;
      authoredAt?: string;
      note?: string;
    }[];
  };
  groups?: {
    exposureGroup?: string;
    jobRole?: string;
    risks?: {
      description?: string;
      agentType?: string;
      possibleInjuries?: string | null;
    }[];
    exams?: { procedureCode?: string; description?: string; periodicity?: string }[];
  }[];
  examiners?: { name?: string; registration?: string }[];
  pendingSections?: { code?: string; message?: string; reference?: string }[];
  textTemplate?: { version?: string; blocks?: ArchivedTextBlock[] };
  /** v5: plano aprovado por tipo de exame ocupacional. */
  examPlanByType?: {
    reference?: string;
    types?: {
      type?: string;
      label?: string;
      procedures?: {
        procedureCode?: string;
        description?: string;
        periodicity?: string;
        clinic?: string;
        groups?: string;
      }[];
    }[];
    toDefine?: {
      procedureCode?: string;
      description?: string;
      groups?: string;
      clinic?: string;
    }[];
  };
  /** v5: cronograma nominal congelado na data da prévia (`null` = não composto). */
  schedule?: {
    cycle?: { start?: string; end?: string };
    referenceDate?: string;
    rows?: {
      kind?: string;
      status?: string;
      functionAndGes?: string;
      exam?: string;
      typeLabel?: string;
      periodicity?: string;
      worker?: string;
      monthLabel?: string;
      clinic?: string;
    }[];
    warnings?: string[];
    summary?: Record<string, number>;
    note?: string;
  } | null;
  /** v6: campanhas de saúde planejadas pela empresa no ciclo (NOB-108). */
  healthCampaigns?: {
    reference?: string;
    basis?: string;
    items?: {
      catalogCode?: string | null;
      origin?: string;
      theme?: string;
      periodStart?: string;
      periodEnd?: string;
      targetAudience?: string;
      responsibleName?: string;
      status?: string;
      statusLabel?: string;
    }[];
  };
};

export type PcmsoPdfOptions = {
  /** Logo da empresa como data URI, lido ao imprimir; `null` = sem logo. */
  logoDataUrl?: string | null;
  version: number;
  contentSha256: string;
  /** Instante (ISO) em que a prévia foi arquivada = data de emissão da prévia. */
  generatedAt: string;
  /** Só o cronograma nominal (impressão avulsa do cronograma da prévia), sem capa nem sumário. */
  scheduleOnly?: boolean;
};

function text(value: string | null | undefined, fallback = "—"): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? escapeHtml(trimmed) : fallback;
}

/** Parágrafos (linha em branco separa) com quebras de linha simples preservadas. */
function paragraphs(value: string | null | undefined): string {
  const body = typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
  if (!body) return "";
  return body
    .split(/\n{2,}/)
    .map((p) => `<p class="body">${escapeHtml(p.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function registration(c: ArchivedPcmsoContent["coordinator"]): string {
  if (!c?.crm?.trim()) return "—";
  return `CRM ${escapeHtml(c.crm.trim())}${c.registrationUf?.trim() ? `/${escapeHtml(c.registrationUf.trim())}` : ""}`;
}

function agentLabel(value: string | undefined): string | null {
  const parsed = riskAgentTypeSchema.safeParse(value);
  return parsed.success ? riskAgentTypeLabel(parsed.data) : null;
}

function textBlock(block: ArchivedTextBlock, withTitle: boolean): string {
  const source = block.source as PcmsoTextSource | undefined;
  const label = source && PCMSO_TEXT_SOURCE_LABELS[source];
  const provenance =
    source === "edited" ||
    source === "default_adopted" ||
    source === "default_adopted_outdated"
      ? `${label} · ${text(block.authorName, "médico responsável")} · versão ${
          typeof block.version === "number" ? block.version : "—"
        } · ${formatDateBr(block.authoredAt ?? null)}`
      : label
        ? escapeHtml(label)
        : "";
  const reference = block.reference?.trim()
    ? ` <span class="ref">(${escapeHtml(block.reference.trim())})</span>`
    : "";
  return `<div class="text-block">${
    withTitle ? `<h3>${text(block.title)}${reference}</h3>` : ""
  }${paragraphs(block.body)}${
    provenance
      ? `<p class="provenance${
          source === "default" || source === "default_adopted_outdated" ? " default" : ""
        }">${provenance}</p>`
      : ""
  }</div>`;
}

type Section = { id: string; title: string; html: string };

function companySection(content: ArchivedPcmsoContent): string {
  const c = content.company;
  if (!c) return "";
  const grade = typeof c.riskGrade === "number" && c.riskGrade > 0 ? c.riskGrade : null;
  return `<table class="def"><tbody>
<tr><td class="k">Razão social</td><td>${text(c.razaoSocial)}</td></tr>
<tr><td class="k">CNPJ</td><td>${formatCnpj(c.cnpj)}</td></tr>
<tr><td class="k">CNAE</td><td>${text(c.cnae)}</td></tr>
<tr><td class="k">Atividade principal</td><td>${text(c.mainActivity)}</td></tr>
<tr><td class="k">Grau de risco</td><td>${grade ?? "—"}</td></tr>
<tr><td class="k">Empregados</td><td>${
    typeof c.activeEmployees === "number" ? c.activeEmployees : "—"
  } (ativos e afastados na data da prévia)</td></tr>
</tbody></table>`;
}

function coordinatorSection(content: ArchivedPcmsoContent): string {
  const c = content.coordinator;
  if (!c) return "";
  const rqe = c.rqe?.trim()
    ? escapeHtml(c.rqe.trim())
    : `Sem RQE em Medicina do Trabalho (NR-7 7.5.2): ${text(c.rqeExceptionReason, "justificativa não informada")}`;
  return `<table class="def"><tbody>
<tr><td class="k">Nome</td><td>${text(c.name)}</td></tr>
<tr><td class="k">Registro</td><td>${registration(c)}</td></tr>
<tr><td class="k">RQE</td><td>${rqe}</td></tr>
<tr><td class="k">Designado desde</td><td>${formatDateBr(c.startsOn ?? null)}</td></tr>
</tbody></table>${c.reference ? `<p class="ref">Referência: ${escapeHtml(c.reference)}</p>` : ""}`;
}

function cycleSection(content: ArchivedPcmsoContent): string {
  const cycle = content.planningCycle;
  const revision = content.revision;
  if (!cycle && !revision) return "";
  return `${
    cycle
      ? `<p class="body"><strong>Ciclo de planejamento:</strong> ${formatDateBr(cycle.start ?? null)} a ${formatDateBr(cycle.end ?? null)}.</p>${paragraphs(cycle.basis)}`
      : ""
  }${
    revision?.triggers?.length
      ? `<p class="body"><strong>Gatilhos de revisão:</strong></p><ul>${revision.triggers
          .map((t) => `<li>${text(t)}</li>`)
          .join("")}</ul>`
      : ""
  }${revision?.administrativeUpdate ? paragraphs(revision.administrativeUpdate) : ""}`;
}

function riskBasisSection(content: ArchivedPcmsoContent): string {
  const basis = content.riskBasis;
  if (!basis) return "";
  const sources = basis.sources ?? [];
  return `${basis.origin ? `<p class="body"><strong>Origem dos riscos:</strong> ${text(basis.origin)}</p>` : ""}${
    sources.length
      ? `<table class="grid"><thead><tr><th>Fonte</th><th>Documento</th><th>Versão</th><th>Data</th><th>Elaborado por</th><th class="num">Riscos validados</th></tr></thead><tbody>${sources
          .map(
            (s) =>
              `<tr><td>${text(s.origin)}</td><td>${text(s.title)}${
                s.kind === "external" && s.reference?.trim()
                  ? `<br><span class="small muted">${text(s.reference)}</span>`
                  : ""
              }</td><td>${text(s.version)}</td><td class="date">${formatDateBr(
                s.documentDate ?? null,
              )}</td><td>${text(s.preparedBy)}</td><td class="num">${
                typeof s.validatedRisks === "number" ? s.validatedRisks : "—"
              }</td></tr>`,
          )
          .join("")}</tbody></table>`
      : `<p class="muted">Nenhuma fonte de riscos registrada na prévia.</p>`
  }${basis.reference ? `<p class="ref">Referência: ${escapeHtml(basis.reference)}</p>` : ""}`;
}

function groupsSection(content: ArchivedPcmsoContent): string {
  const plan = content.examPlan;
  const groups = content.groups ?? [];
  const planLine = plan
    ? `<p class="body">Plano de exames versão ${
        typeof plan.version === "number" ? plan.version : "—"
      }, aprovado por ${text(plan.approvedBy, "médico coordenador")} em ${formatDateBr(
        plan.approvedAt ?? null,
      )}${plan.reference ? ` <span class="ref">(${escapeHtml(plan.reference)})</span>` : ""}. O exame clínico integra todos os exames ocupacionais; a tabela lista os complementares.</p>`
    : "";
  if (!groups.length)
    return `${planLine}<p class="muted">Nenhum grupo de exposição na prévia.</p>`;
  const rows = groups
    .map((g) => {
      const risks = (g.risks ?? []).length
        ? `<ul class="cell">${(g.risks ?? [])
            .map(
              (r) =>
                `<li>${text(r.description)}${
                  agentLabel(r.agentType)
                    ? ` <span class="muted">(${escapeHtml(agentLabel(r.agentType)!)})</span>`
                    : ""
                }${
                  r.possibleInjuries?.trim()
                    ? `<br><span class="small">Possíveis agravos: ${text(r.possibleInjuries)}</span>`
                    : ""
                }</li>`,
            )
            .join("")}</ul>`
        : `<span class="muted">—</span>`;
      const exams = (g.exams ?? []).length
        ? `<ul class="cell">${(g.exams ?? [])
            .map(
              (e) =>
                `<li><strong>${text(e.procedureCode, "")}</strong> ${text(e.description)}<br><span class="small">${text(e.periodicity)}</span></li>`,
            )
            .join("")}</ul>`
        : `<span class="muted">Somente exame clínico.</span>`;
      return `<tr><td><strong>${text(g.exposureGroup)}</strong>${
        g.jobRole?.trim() ? `<br>${text(g.jobRole)}` : ""
      }</td><td>${risks}</td><td>${exams}</td></tr>`;
    })
    .join("");
  return `${planLine}<table class="grid groups"><thead><tr><th class="ges">GES / função</th><th>Riscos (PGR) e possíveis agravos</th><th>Exames complementares e periodicidade</th></tr></thead><tbody>${rows}</tbody></table>${criticalActivitiesBlock(content)}`;
}

/** Atividades críticas do plano (NOB-110): vazio sem a chave, então PCMSO antigo não muda. */
function criticalActivitiesBlock(content: ArchivedPcmsoContent): string {
  const block = content.criticalActivities;
  const items = block?.items ?? [];
  if (!block || !items.length) return "";
  return `<h3>Atividades críticas e aptidões específicas no ASO</h3>${
    block.basis ? `<p class="body">${escapeHtml(block.basis)}</p>` : ""
  }<table class="grid"><thead><tr><th class="ges">GES / função</th><th>Atividade crítica</th><th>Referência da aptidão</th></tr></thead><tbody>${items
    .map(
      (a) =>
        `<tr><td><strong>${text(a.exposureGroup)}</strong>${
          a.jobRole?.trim()
            ? `<br>${text(a.jobRole)}`
            : `<br><span class="small muted">todas as funções</span>`
        }</td><td>${text(a.label)}</td><td>${text(a.reference)}</td></tr>`,
    )
    .join("")}</tbody></table>${
    block.reference ? `<p class="ref">Referência: ${escapeHtml(block.reference)}</p>` : ""
  }`;
}

function examPlanByTypeSection(content: ArchivedPcmsoContent): string {
  const byType = content.examPlanByType;
  if (!byType) return "";
  const types = (byType.types ?? []).map((t) => {
    const procedures = t.procedures ?? [];
    return `<h3>${text(t.label)}</h3>${
      procedures.length
        ? `<table class="grid bytype"><thead><tr><th class="code">Código</th><th class="ex">Exame</th><th class="per">Periodicidade</th><th class="clinic">Clínica/local</th><th>GES / função</th></tr></thead><tbody>${procedures
            .map(
              (p) =>
                `<tr><td class="code">${text(p.procedureCode, "")}</td><td>${text(p.description)}</td><td class="per">${text(p.periodicity)}</td><td class="clinic">${text(p.clinic)}</td><td class="small">${text(p.groups)}</td></tr>`,
            )
            .join("")}</tbody></table>`
        : `<p class="muted">Nenhum exame previsto para este tipo no plano aprovado.</p>`
    }`;
  });
  const toDefine = byType.toDefine ?? [];
  return `<p class="body">Exames do plano aprovado em cada tipo de exame ocupacional. O exame clínico (0295) integra todos os tipos.</p>${types.join("")}${
    toDefine.length
      ? `<h3>Tipos a definir</h3><p class="body pending-note">Exames do plano sem tipos de exame definidos (plano anterior ao cronograma por tipo):</p><ul>${toDefine
          .map(
            (t) =>
              `<li><strong>${text(t.procedureCode, "")}</strong> ${text(t.description)} <span class="small muted">(${text(t.groups)})</span></li>`,
          )
          .join("")}</ul>`
      : ""
  }${byType.reference ? `<p class="ref">Referência: ${escapeHtml(byType.reference)}</p>` : ""}`;
}

const SCHEDULE_STATUS_LABEL: Record<string, string> = {
  overdue: "atrasado",
  in_cycle: "",
  out_of_cycle: "fora do ciclo",
  on_demand: "",
  to_define: "",
  warning: "",
};

function scheduleSection(content: ArchivedPcmsoContent): string {
  const schedule = content.schedule;
  if (!schedule) return "";
  const rows = schedule.rows ?? [];
  const summary = schedule.summary ?? {};
  const intro = `<p class="body">Cronograma na data de referência ${formatDateBr(
    schedule.referenceDate ?? null,
  )}, para o ciclo de ${formatDateBr(schedule.cycle?.start ?? null)} a ${formatDateBr(
    schedule.cycle?.end ?? null,
  )}: ${typeof summary.employees === "number" ? summary.employees : "—"} trabalhador(es) ativo(s), ${
    typeof summary.planned === "number" ? summary.planned : "—"
  } exame(s) com mês previsto${
    summary.overdue ? `, ${summary.overdue} atrasado(s)` : ""
  }.</p>${paragraphs(schedule.note)}`;
  const warnings = (schedule.warnings ?? []).length
    ? `<ul class="warn">${(schedule.warnings ?? []).map((w) => `<li>${text(w)}</li>`).join("")}</ul>`
    : "";
  if (!rows.length)
    return `${intro}${warnings}<p class="muted">Nenhum trabalhador ativo com exame previsto.</p>`;
  const body = rows
    .map((r) => {
      const status = SCHEDULE_STATUS_LABEL[r.status ?? ""] ?? "";
      const cls =
        r.kind === "warning"
          ? ' class="row-warning"'
          : r.status === "overdue"
            ? ' class="row-overdue"'
            : "";
      return `<tr${cls}><td>${text(r.functionAndGes)}</td><td>${text(r.exam)}</td><td>${text(
        r.typeLabel,
      )}</td><td>${text(r.periodicity)}</td><td>${text(r.worker)}</td><td class="month">${text(
        r.monthLabel,
      )}${status ? `<br><span class="flag">${escapeHtml(status)}</span>` : ""}</td><td>${text(
        r.clinic,
      )}</td></tr>`;
    })
    .join("");
  return `${intro}${warnings}<table class="grid schedule"><thead><tr><th class="fg">Função + GES</th><th class="ex">Exame</th><th class="ty">Tipo</th><th class="pe">Periodicidade</th><th class="wk">Trabalhador</th><th class="month">Mês previsto</th><th class="cl">Clínica/local</th></tr></thead><tbody>${body}</tbody></table>`;
}

function healthCampaignsSection(content: ArchivedPcmsoContent): string {
  const campaigns = content.healthCampaigns;
  if (!campaigns) return "";
  const items = campaigns.items ?? [];
  const period = (start?: string, end?: string) =>
    start && end && start !== end
      ? `${formatDateBr(start)} a ${formatDateBr(end)}`
      : formatDateBr(start ?? end ?? null);
  return `<h3>Campanhas de saúde do ciclo</h3>${paragraphs(campaigns.basis)}${
    items.length
      ? `<table class="grid campaigns"><thead><tr><th class="th">Tema</th><th class="pe">Período</th><th>Público-alvo</th><th class="re">Responsável</th><th class="st">Situação</th></tr></thead><tbody>${items
          .map(
            (c) =>
              `<tr><td><strong>${text(c.theme)}</strong>${
                c.origin?.trim()
                  ? `<br><span class="small muted">${text(c.origin)}</span>`
                  : ""
              }</td><td class="pe">${period(c.periodStart, c.periodEnd)}</td><td>${text(
                c.targetAudience,
              )}</td><td>${text(c.responsibleName)}</td><td>${text(c.statusLabel)}</td></tr>`,
          )
          .join("")}</tbody></table>`
      : `<p class="muted">Nenhuma campanha de saúde planejada pela empresa para este ciclo.</p>`
  }${campaigns.reference ? `<p class="ref">Referência: ${escapeHtml(campaigns.reference)}</p>` : ""}`;
}

function interpretationSection(content: ArchivedPcmsoContent): string {
  const i = content.interpretation;
  if (!i) return "";
  const items = i.items ?? [];
  return `${i.authorship ? `<p class="small muted">${text(i.authorship)}</p>` : ""}${
    items.length
      ? items
          .map((item) =>
            item.status === "defined"
              ? `<div class="criterion"><h4>${text(item.procedureCode, "")} ${text(item.description)}</h4>
<p class="body"><strong>Critérios de interpretação:</strong></p>${paragraphs(item.criteria)}
<p class="body"><strong>Condutas:</strong></p>${paragraphs(item.conduct)}
<p class="provenance">${text(item.author, "médico coordenador")} · versão ${
                  typeof item.version === "number" ? item.version : "—"
                } · ${formatDateBr(item.authoredAt ?? null)}</p></div>`
              : `<div class="criterion pending"><h4>${text(item.procedureCode, "")} ${text(item.description)}</h4><p class="body">${text(item.note, "Pendente de definição pelo médico coordenador.")}</p></div>`,
          )
          .join("")
      : `<p class="muted">Nenhum exame complementar no plano aprovado.</p>`
  }${i.reference ? `<p class="ref">Referência: ${escapeHtml(i.reference)}</p>` : ""}`;
}

function analyticalSection(content: ArchivedPcmsoContent): string {
  const r = content.analyticalReport;
  if (!r) return "";
  const citation =
    r.status === "available"
      ? `<table class="def"><tbody>
<tr><td class="k">Relatório</td><td>${text(r.reportId)}</td></tr>
<tr><td class="k">Versão</td><td>${typeof r.version === "number" ? r.version : "—"}</td></tr>
<tr><td class="k">Período</td><td>${formatDateBr(r.periodStart ?? null)} a ${formatDateBr(r.periodEnd ?? null)}</td></tr>
${r.finalizedOn ? `<tr><td class="k">Finalizado em</td><td>${formatDateBr(r.finalizedOn)}</td></tr>` : ""}
<tr><td class="k">SHA-256</td><td class="hash">${text(r.contentSha256)}</td></tr>
</tbody></table>`
      : /^pendente/i.test(r.note ?? "")
        ? ""
        : `<p class="body pending-note"><strong>Pendente.</strong></p>`;
  return `${citation}${paragraphs(r.note)}${r.frequency ? `<p class="small muted">Periodicidade: ${text(r.frequency)}</p>` : ""}`;
}

function examinersSection(content: ArchivedPcmsoContent): string {
  const list = content.examiners ?? [];
  if (!list.length) return "";
  return `<table class="grid"><thead><tr><th>Médico</th><th>Registro</th></tr></thead><tbody>${list
    .map((e) => `<tr><td>${text(e.name)}</td><td>${text(e.registration)}</td></tr>`)
    .join("")}</tbody></table>`;
}

function pendingSection(content: ArchivedPcmsoContent): string {
  const list = content.pendingSections ?? [];
  if (!list.length) return "";
  return `<p class="body">Etapas que o sistema ainda não registra. Constam como pendentes, sem texto simulado.</p><ul>${list
    .map(
      (p) =>
        `<li>${text(p.message)}${p.reference ? ` <span class="ref">(${escapeHtml(p.reference)})</span>` : ""}</li>`,
    )
    .join("")}</ul>`;
}

function signatureSection(content: ArchivedPcmsoContent): string {
  const c = content.coordinator;
  return `<div class="signature">
<div class="sign-line"></div>
<p class="sign-name">${text(c?.name, "Médico responsável pelo PCMSO")}</p>
<p class="sign-caption">${registration(c)}${c?.rqe?.trim() ? ` · RQE ${escapeHtml(c.rqe.trim())}` : ""}</p>
<p class="sign-caption">Médico responsável pelo PCMSO — assinatura</p>
<p class="sign-place">Local e data: ______________________________________</p>
<p class="small muted">Esta prévia não foi assinada. A versão oficial é a prévia assinada pelo médico responsável e registrada no sistema.</p>
</div>`;
}

/** Seções em ordem; as vazias (ausentes no conteúdo arquivado) saem e a numeração se ajusta. */
function sections(content: ArchivedPcmsoContent): Section[] {
  const blocks = content.textTemplate?.blocks ?? [];
  const used = new Set<string>();
  const block = (key: string, withTitle = false) => {
    const found = blocks.find((b) => b.key === key);
    if (!found) return "";
    used.add(key);
    return textBlock(found, withTitle);
  };
  const list: Section[] = [
    { id: "objetivo", title: "Objetivo do programa", html: block("objective") },
    {
      id: "empresa",
      title: "Identificação da empresa e abrangência",
      html: `${companySection(content)}${block("program_scope", true)}`,
    },
    {
      id: "coordenador",
      title: "Médico responsável pelo PCMSO",
      html: coordinatorSection(content),
    },
    {
      id: "responsabilidades",
      title: "Responsabilidades",
      html: `${block("responsibilities_employer", true)}${block("responsibilities_physician", true)}`,
    },
    {
      id: "ciclo",
      title: "Ciclo de planejamento e revisão do programa",
      html: `${cycleSection(content)}${block("program_review", true)}`,
    },
    {
      id: "metodologia",
      title: "Metodologia e base de riscos do PGR",
      html: `${block("methodology")}${riskBasisSection(content)}`,
    },
    {
      id: "grupos",
      title: "Riscos, exames e periodicidade por GES e função",
      html: groupsSection(content),
    },
    {
      id: "exames-por-tipo",
      title: "Exames por tipo de exame ocupacional",
      html: examPlanByTypeSection(content),
    },
    {
      id: "exame-clinico",
      title: "Diretrizes do exame clínico",
      html: `${block("clinical_exam_guidelines")}${
        content.clinicalExam?.text
          ? `${paragraphs(content.clinicalExam.text)}${
              content.clinicalExam.reference
                ? `<p class="ref">Referência: ${escapeHtml(content.clinicalExam.reference)}</p>`
                : ""
            }`
          : ""
      }`,
    },
    {
      id: "criterios",
      title: "Critérios de interpretação e planejamento das condutas",
      html: `${block("interpretation_reference")}${interpretationSection(content)}`,
    },
    {
      id: "acoes",
      title: "Planejamento das ações de saúde",
      html: `${block("health_actions")}${healthCampaignsSection(content)}`,
    },
    {
      id: "primeiros-socorros",
      title: "Primeiros socorros e encaminhamentos",
      html: block("first_aid"),
    },
    {
      id: "prontuario",
      title: "Prontuário médico e sigilo",
      html: block("medical_records"),
    },
    {
      id: "relatorio",
      title: "Relatório analítico",
      html: `${block("analytical_report_scope")}${analyticalSection(content)}`,
    },
    {
      id: "examinadores",
      title: "Médicos examinadores",
      html: examinersSection(content),
    },
    {
      id: "cronograma",
      title: "Cronograma nominal de exames",
      html: scheduleSection(content),
    },
    { id: "pendencias", title: "Seções pendentes", html: pendingSection(content) },
  ];
  // Bloco de versão futura do catálogo sem lugar definido: aparece, nunca some.
  const extra = blocks
    .filter((b) => b.key && !used.has(b.key))
    .map((b) => textBlock(b, true))
    .join("");
  if (extra) list.push({ id: "outros", title: "Textos complementares", html: extra });
  list.push({
    id: "assinatura",
    title: "Responsável pelo programa",
    html: signatureSection(content),
  });
  return list.filter((s) => s.html.trim());
}

const STYLE = `
@page { size: A4; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; font-size: 10.5px; line-height: 1.4; overflow-wrap: anywhere; word-break: normal; }
.watermark { position: fixed; top: 40%; left: 0; right: 0; text-align: center; font-size: 110px; font-weight: 700; color: rgba(180, 40, 40, 0.07); transform: rotate(-30deg); z-index: 0; pointer-events: none; }
/* 1px de folga: a borda direita das tabelas (border-collapse) não é cortada na área impressa. */
.content { position: relative; z-index: 1; padding: 0 1px; }
.banner { border: 2px solid #b42828; color: #b42828; background: #fff4f4; font-weight: 700; text-align: center; padding: 6px 8px; font-size: 12px; letter-spacing: 0.3px; margin-bottom: 10px; }
.cover { break-after: page; page-break-after: always; display: flex; flex-direction: column; min-height: 250mm; }
.cover .logo { margin-top: 18mm; min-height: 20mm; }
.cover .logo img { max-height: 28mm; max-width: 70mm; object-fit: contain; }
.cover h1 { font-size: 30px; margin: 14mm 0 2mm; color: #1e293b; letter-spacing: 1px; }
.cover .subtitle { font-size: 15px; color: #334155; margin: 0 0 12mm; border-bottom: 3px solid #5b63f5; padding-bottom: 4mm; }
.cover .company { font-size: 15px; font-weight: 700; margin: 0 0 2mm; }
.cover table.def td.k { width: 150px; }
.cover .spacer { flex: 1; }
.cover .meta { font-size: 8.5px; color: #666; }
.toc { break-after: page; page-break-after: always; }
.toc ol { padding-left: 18px; font-size: 11.5px; }
.toc li { margin: 4px 0; border-bottom: 1px dotted #bbb; padding-bottom: 2px; }
h2 { font-size: 12.5px; margin: 14px 0 6px; padding: 4px 8px; background: #eef0f6; border-left: 3px solid #5b63f5; break-after: avoid; page-break-after: avoid; }
h3 { font-size: 11px; margin: 8px 0 3px; color: #1e293b; break-after: avoid; page-break-after: avoid; }
h4 { font-size: 10.5px; margin: 6px 0 2px; break-after: avoid; page-break-after: avoid; }
section.doc { break-inside: auto; }
.section-head { break-inside: avoid; page-break-inside: avoid; }
.text-block { margin-bottom: 6px; break-inside: avoid; page-break-inside: avoid; }
p { margin: 2px 0; }
p.body { margin: 3px 0 4px; text-align: justify; orphans: 3; widows: 3; }
.provenance { font-size: 8.5px; color: #555; font-style: italic; margin-top: 2px; break-before: avoid; page-break-before: avoid; }
.provenance.default { color: #92400e; }
.ref { font-size: 8.5px; color: #666; font-weight: normal; }
ul { margin: 3px 0 5px; padding-left: 18px; }
li { margin: 1px 0; }
table { border-collapse: collapse; width: 100%; }
thead { display: table-header-group; }
tfoot { display: table-footer-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
table.def td { padding: 3px 6px; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
table.def td.k { width: 140px; color: #555; font-weight: 600; }
table.grid { margin: 4px 0 6px; }
table.grid th, table.grid td { border: 1px solid #d0d0d0; padding: 3px 5px; text-align: left; vertical-align: top; }
table.grid thead th { background: #f5f5f8; font-size: 9.5px; }
table.groups th.ges { width: 24%; }
ul.cell { margin: 0; padding-left: 12px; }
td.date { white-space: nowrap; width: 72px; }
table.grid td.num, table.grid th.num { text-align: right; width: 60px; }
td.hash { font-family: "Courier New", monospace; font-size: 8.5px; }
.criterion { border-left: 2px solid #d0d4f7; padding: 2px 0 2px 8px; margin: 6px 0; break-inside: avoid; page-break-inside: avoid; }
.criterion.pending { border-left-color: #f59e0b; }
.small { font-size: 9px; }
.muted { color: #666; }
.signature { margin-top: 10px; break-inside: avoid; page-break-inside: avoid; }
.sign-line { border-bottom: 1px solid #333; height: 48px; width: 60%; margin: 18px auto 4px; }
.sign-name { text-align: center; font-weight: 700; }
.sign-caption { text-align: center; font-size: 9.5px; color: #444; }
.sign-place { margin-top: 14px; }
table.bytype { font-size: 9.5px; }
table.bytype td.code, table.bytype th.code { width: 42px; white-space: nowrap; }
table.bytype th.ex { width: 150px; }
table.bytype th.per { width: 80px; }
table.bytype th.clinic { width: 110px; }
section#cronograma, section.schedule-only { font-size: 8.5px; }
table.schedule { font-size: 8px; line-height: 1.25; table-layout: fixed; }
table.schedule th, table.schedule td { padding: 2px 3px; }
table.schedule thead th { font-size: 8px; }
table.schedule th.fg { width: 19%; }
table.schedule th.ex { width: 21%; }
table.schedule th.ty { width: 10%; }
table.schedule th.pe { width: 9%; }
table.schedule th.wk { width: 17%; }
table.schedule th.month { width: 9%; }
table.schedule th.cl { width: 15%; }
table.schedule td.month { white-space: nowrap; }
table.schedule tr.row-overdue td.month { color: #b42828; font-weight: 700; }
table.schedule tr.row-warning td { background: #fff8e6; color: #7c4a03; }
table.schedule .flag { font-size: 7px; text-transform: uppercase; letter-spacing: 0.2px; }
ul.warn { color: #7c4a03; font-size: 8.5px; }
.schedule-head { border-bottom: 2px solid #5b63f5; margin-bottom: 6px; padding-bottom: 4px; }
.schedule-head h1 { font-size: 16px; margin: 4px 0 2px; color: #1e293b; }
.schedule-head p { margin: 0; font-size: 10px; color: #334155; }
`;

/**
 * Estilo da tabela de campanhas (v6). Só entra quando o conteúdo arquivado tem a seção: prévias
 * v1–v5 geram exatamente o mesmo HTML de antes da NOB-108.
 */
const CAMPAIGNS_STYLE = `
table.campaigns { font-size: 9.5px; }
table.campaigns th.th { width: 30%; }
table.campaigns th.pe { width: 17%; }
table.campaigns td.pe { white-space: nowrap; }
table.campaigns th.re { width: 16%; }
table.campaigns th.st { width: 11%; }
`;

const styleFor = (content: ArchivedPcmsoContent) =>
  content.healthCampaigns ? `${STYLE}${CAMPAIGNS_STYLE}` : STYLE;

export function buildPcmsoPdfHtml(
  content: ArchivedPcmsoContent,
  options: PcmsoPdfOptions,
): string {
  const logo = safeLogo(options.logoDataUrl);
  const company = content.company ?? {};
  const coordinator = content.coordinator;
  if (options.scheduleOnly) return scheduleOnlyHtml(content, options, logo);
  const list = sections(content);
  const cycle = content.planningCycle;
  const body = list
    .map((s, index) => {
      const number = index + 1;
      return `<section class="doc" id="${s.id}"><h2>${number}. ${escapeHtml(s.title)}</h2>${s.html}</section>`;
    })
    .join("\n");
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>PCMSO ${text(company.razaoSocial)} — prévia v${options.version}</title>
<style>${styleFor(content)}</style></head><body>
<div class="watermark" aria-hidden="true">PRÉVIA</div>
<div class="content">
<div class="cover">
  <div class="banner" role="note">${escapeHtml(PCMSO_PDF_PREVIEW_BANNER)}</div>
  <div class="logo">${logo ? `<img src="${logo}" alt="Logo da empresa">` : ""}</div>
  <h1>PCMSO</h1>
  <p class="subtitle">Programa de Controle Médico de Saúde Ocupacional (NR-7)</p>
  <p class="company">${text(company.razaoSocial)}</p>
  <table class="def"><tbody>
    <tr><td class="k">CNPJ</td><td>${formatCnpj(company.cnpj)}</td></tr>
    <tr><td class="k">Médico responsável</td><td>${text(coordinator?.name)} · ${registration(coordinator)}${
      coordinator?.rqe?.trim() ? ` · RQE ${escapeHtml(coordinator.rqe.trim())}` : ""
    }</td></tr>
    <tr><td class="k">Ciclo de planejamento</td><td>${formatDateBr(cycle?.start ?? null)} a ${formatDateBr(cycle?.end ?? null)}</td></tr>
    <tr><td class="k">Data de emissão da prévia</td><td>${formatDateBr(options.generatedAt)}</td></tr>
    <tr><td class="k">Versão da prévia</td><td>${options.version}</td></tr>
  </tbody></table>
  <div class="spacer"></div>
  <p class="meta">${text(content.notice, "")}</p>
  <p class="meta">Gerado do conteúdo arquivado da prévia · SHA-256 do conteúdo ${escapeHtml(options.contentSha256)}${
    content.textTemplate?.version
      ? ` · modelo de texto ${escapeHtml(content.textTemplate.version)}`
      : ""
  } · esquema v${typeof content.schemaVersion === "number" ? content.schemaVersion : 1}.</p>
</div>
<nav class="toc"><h2>Sumário</h2><ol>${list
    .map((s) => `<li>${escapeHtml(s.title)}</li>`)
    .join("")}</ol></nav>
${body}
</div>
</body></html>`;
}

/**
 * Impressão avulsa do cronograma nominal da prévia (mesmo conteúdo arquivado): cabeçalho curto com
 * empresa, médico responsável e ciclo, a faixa de prévia e a tabela; sem capa nem sumário.
 */
function scheduleOnlyHtml(
  content: ArchivedPcmsoContent,
  options: PcmsoPdfOptions,
  logo: string | null,
): string {
  const company = content.company ?? {};
  const coordinator = content.coordinator;
  const cycle = content.planningCycle;
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Cronograma nominal do PCMSO ${text(company.razaoSocial)} — prévia v${options.version}</title>
<style>${STYLE}</style></head><body>
<div class="watermark" aria-hidden="true">PRÉVIA</div>
<div class="content">
<div class="banner" role="note">${escapeHtml(PCMSO_PDF_PREVIEW_BANNER)}</div>
<div class="schedule-head">
  ${logo ? `<img src="${logo}" alt="Logo da empresa" style="max-height:12mm;max-width:40mm;object-fit:contain">` : ""}
  <h1>Cronograma nominal de exames — PCMSO</h1>
  <p><strong>${text(company.razaoSocial)}</strong> · CNPJ ${formatCnpj(company.cnpj)}</p>
  <p>Médico responsável: ${text(coordinator?.name)} · ${registration(coordinator)} · ciclo de planejamento ${formatDateBr(
    cycle?.start ?? null,
  )} a ${formatDateBr(cycle?.end ?? null)} · prévia v${options.version}</p>
</div>
<section class="doc schedule-only" id="cronograma">${scheduleSection(content) || `<p class="muted">Esta prévia não tem cronograma nominal (versão do esquema anterior à 5).</p>`}</section>
<p class="meta small muted">Gerado do conteúdo arquivado da prévia · SHA-256 do conteúdo ${escapeHtml(options.contentSha256)}.</p>
</div>
</body></html>`;
}

/**
 * Rodapé de toda página (Gotenberg/Chromium preenche `pageNumber` e `totalPages`). Documento HTML
 * à parte, sem folhas externas; repete a faixa de prévia.
 */
export function buildPcmsoPdfFooterHtml(
  content: ArchivedPcmsoContent,
  options: Pick<PcmsoPdfOptions, "version">,
): string {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body { margin: 0; }
.footer { box-sizing: border-box; width: 100%; margin: 0; padding: 0 12mm; font-family: Arial, Helvetica, sans-serif; font-size: 8px; color: #555; }
.bar { display: flex; justify-content: space-between; gap: 8px; border-top: 1px solid #ccc; padding-top: 3px; }
.left { color: #b42828; font-weight: 700; white-space: nowrap; }
.mid { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: center; }
.right { white-space: nowrap; }
</style></head><body>
<div class="footer"><div class="bar"><span class="left">${escapeHtml(PCMSO_PDF_PREVIEW_BANNER)}</span><span class="mid">PCMSO · ${text(
    content.company?.razaoSocial,
    "",
  )} · prévia v${options.version}</span><span class="right">Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div></div>
</body></html>`;
}

/** Margens e papel do PCMSO no Gotenberg (A4; rodapé cabe na margem inferior). */
export const PCMSO_PDF_PAGE = {
  paperWidth: "8.27",
  paperHeight: "11.7",
  marginTop: "0.55",
  marginBottom: "0.7",
  marginLeft: "0.6",
  marginRight: "0.6",
} as const;
