import { escapeHtml, formatCnpj, formatDateBr, safeLogo } from "./aso-pdf-template";
import { riskAgentTypeLabel, riskAgentTypeSchema } from "../pgr/risks";
import { PCMSO_TEXT_SOURCE_LABELS, type PcmsoTextSource } from "./pcmso-text-template";

/**
 * HTML do PDF da PRÉVIA do PCMSO (NOB-109), montado só a partir do conteúdo ARQUIVADO da prévia
 * (imutável, com SHA-256). Puro: sem rede, sem banco; o logo chega pronto como data URI (ou não
 * chega). Aceita prévias v1–v6: campos ausentes são omitidos, nunca inventados — em especial, o
 * texto-base (v4), o plano por tipo e o cronograma nominal (v5) e as campanhas de saúde da empresa
 * (v6) só aparecem se estiverem no conteúdo arquivado. v8 (F5b): o cronograma anual do ciclo
 * cadastrado (só o programado) e o plano 5W1H; v1 a v7 saem exatamente como antes. O PCMSO não tem dado clínico
 * individual, e o template só lê os campos conhecidos do conteúdo.
 *
 * Variante `preview` (padrão, HTML byte a byte igual ao de antes): prévia, não PCMSO assinado —
 * faixa e marca d'água "PRÉVIA", rodapé com a faixa em toda página e linha de assinatura em branco.
 * Variante `signing` (NOB-110, P1-01; só leiaute definitivo, v7+): o MESMO conteúdo arquivado
 * (mesmo SHA-256 do conteúdo), preparado para a assinatura do médico responsável: sem "PRÉVIA" e
 * sem "sem validade", com aviso próprio de que só vale depois de assinado; não se declara assinado.
 * Nunca imprime assinatura ou imagem de assinatura.
 * O mesmo conteúdo arquivado gera sempre o mesmo HTML (determinístico), por variante.
 */

export const PCMSO_PDF_PREVIEW_BANNER = "PRÉVIA — sem validade como PCMSO assinado";

/** Aviso da versão para assinatura (estado 2): não é prévia, não está assinada. */
export const PCMSO_PDF_SIGNING_NOTICE =
  "VERSÃO PARA ASSINATURA — este PCMSO só tem validade depois de assinado pelo médico responsável";
/** Forma curta do aviso, no rodapé de toda página. */
export const PCMSO_PDF_SIGNING_FOOTER =
  "VERSÃO PARA ASSINATURA — vale só depois de assinada";

export type PcmsoPdfVariant = "preview" | "signing";

/** Textos que mudam entre a prévia e a versão para assinatura (a prévia fica como era). */
function vocabulary(options: Pick<PcmsoPdfOptions, "variant">) {
  return options.variant === "signing"
    ? {
        signing: true,
        title: "versão para assinatura",
        versionLabel: "Versão do documento",
        emissionLabel: "Data de emissão (conteúdo congelado)",
        origin: "Gerado do conteúdo arquivado e congelado desta versão",
        currentRevision: (v: number) => `Versão ${v} (para assinatura)`,
        currentRevisionNature:
          "Versão conferida e congelada, aguardando assinatura do médico responsável",
        signNote:
          "Documento preparado para a assinatura do médico responsável: sem a assinatura dele, não tem validade.",
        short: (v: number) => `versão ${v} para assinatura`,
      }
    : {
        signing: false,
        title: "prévia",
        versionLabel: "Versão da prévia",
        emissionLabel: "Data de emissão da prévia",
        origin: "Gerado do conteúdo arquivado da prévia",
        currentRevision: (v: number) => `Prévia v${v}`,
        currentRevisionNature:
          "Prévia emitida, aguardando assinatura do médico responsável",
        signNote:
          "Esta prévia não foi assinada. A versão oficial é a prévia assinada pelo médico responsável e registrada no sistema.",
        short: (v: number) => `prévia v${v}`,
      };
}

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

/** Conteúdo arquivado como lido do banco (qualquer versão do esquema, 1 a 8). */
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
    /**
     * NOB-110 (F6c1): só presentes quando a empresa escolheu o CAEPF (empregador pessoa física).
     * Ausentes = CNPJ, exatamente como antes (conteúdo e PDF de empresa com CNPJ não mudam).
     */
    registrationType?: string;
    registration?: string;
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
  // ── v7: PCMSO definitivo ──
  identification?: {
    nomeFantasia?: string | null;
    address?: string | null;
    phone?: string | null;
  };
  establishments?: {
    reference?: string;
    items?: {
      name?: string;
      typeLabel?: string | null;
      statusLabel?: string;
      location?: string | null;
    }[];
  } | null;
  workSchedules?: {
    reference?: string;
    items?: { ges?: string; jobRole?: string; schedule?: string | null }[];
    missing?: number;
  } | null;
  headcount?: {
    referenceDate?: string | null;
    basis?: string;
    sources?: {
      key?: string;
      label?: string;
      value?: number | null;
      source?: string;
      referenceDate?: string | null;
    }[];
    byUnit?: { unit?: string; active?: number | null; onLeave?: number | null }[];
    rows?: {
      ges?: string;
      unit?: string | null;
      jobRole?: string;
      planned?: number | null;
      active?: number | null;
      onLeave?: number | null;
    }[];
    unclassified?: {
      withoutGes?: { active?: number | null; onLeave?: number | null };
      withoutJobRole?: { active?: number | null; onLeave?: number | null };
    };
    totalPlanned?: number;
    totalActive?: number | null;
    totalOnLeave?: number | null;
    total?: number | null;
    withoutGes?: number | null;
    withoutJobRole?: number | null;
    divergences?: string[];
  } | null;
  gesAnnexes?: {
    reference?: string;
    basis?: string;
    items?: {
      ges?: string;
      unit?: string | null;
      source?: string;
      jobRoles?: string[];
      noRisks?: boolean;
      /** Só com a inexistência de riscos declarada formalmente (A). */
      noRisksText?: string;
      /** Situação do inventário de riscos do GES (A–E ou `validated`). */
      riskStatus?: string;
      riskStatusLabel?: string;
      riskStatusDetails?: string[];
      riskCategories?: {
        category?: string;
        label?: string;
        risks?: {
          description?: string;
          /** Funções do GES com o risco; `null` = todas as funções do GES. */
          jobRoles?: string | null;
          possibleInjuries?: string | null;
        }[];
      }[];
      exams?: {
        type?: string;
        label?: string;
        procedures?: {
          procedureCode?: string;
          description?: string;
          periodicity?: string;
          jobRoles?: string;
        }[];
      }[];
      examsToDefine?: { procedureCode?: string; description?: string }[];
      noExamsNote?: string;
    }[];
    pendingGes?: { ges?: string; status?: string; label?: string }[];
  };
  revisionHistory?: {
    reference?: string;
    note?: string;
    items?: {
      previewVersion?: number;
      signedOn?: string;
      nature?: string;
      reason?: string | null;
      signer?: string;
    }[];
  };
  recordRetention?: { floorMonths?: number; reference?: string; text?: string };
  annualActionSchedule?: {
    /** v8: ciclo cadastrado ou programação derivada (ausente nas prévias v7). */
    source?: "registered_cycle" | "derived" | string;
    notice?: string | null;
    startMonth?: string;
    endMonth?: string;
    cycleStatus?: string;
    cycleStatusLabel?: string;
    baselinedAt?: string | null;
    baselineSha256?: string | null;
    basis?: string | null;
    months?: { key?: string; label?: string }[];
    rows?: {
      item?: number;
      category?: string;
      action?: string;
      responsible?: string;
      cells?: string[] | null;
      text?: string | null;
      status?: string | null;
    }[];
    plan5w1h?: {
      item?: number;
      category?: string;
      what?: string;
      who?: string;
      how?: string;
      where?: string;
      why?: string;
      when?: string;
      addedAfterBaseline?: boolean;
    }[];
    legend?: string;
    overdueNote?: string | null;
  };
  analyticalReportOwnership?: string;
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
  /**
   * v7: página de cada entrada do sumário (id da seção → página), lida dos destinos nomeados do
   * PDF da primeira passagem. Ausente = sumário sem número de página.
   */
  tocPages?: Readonly<Record<string, number>> | null;
  /** Padrão `preview`; `signing` só no leiaute definitivo (v7+). */
  variant?: PcmsoPdfVariant;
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

/** Rótulo e número da inscrição: CAEPF só quando registrado no conteúdo; senão o CNPJ de antes. */
function companyRegistration(c: ArchivedPcmsoContent["company"] | undefined): {
  label: string;
  value: string;
} {
  if (c?.registrationType === "caepf")
    return { label: "CAEPF", value: text(c.registration?.replace(/\D/g, "")) };
  return { label: "CNPJ", value: formatCnpj(c?.cnpj) };
}

function companySection(content: ArchivedPcmsoContent): string {
  const c = content.company;
  if (!c) return "";
  const grade = typeof c.riskGrade === "number" && c.riskGrade > 0 ? c.riskGrade : null;
  return `<table class="def"><tbody>
<tr><td class="k">Razão social</td><td>${text(c.razaoSocial)}</td></tr>
<tr><td class="k">${companyRegistration(c).label}</td><td>${companyRegistration(c).value}</td></tr>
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

/**
 * Cronograma nominal no PCMSO definitivo (v7): só o necessário à finalidade (trabalhador, função e
 * GES, exame, tipo, periodicidade, mês previsto, situação e local), lido de uma lista fechada de
 * campos do conteúdo arquivado. Nenhum diagnóstico, resultado, aptidão, dado de prontuário ou dado
 * pessoal além do nome (sem CPF, nascimento ou contato). Cabeçalhos sem quebra no meio da palavra.
 */
function definitiveScheduleSection(content: ArchivedPcmsoContent): string {
  const schedule = content.schedule;
  if (!schedule) return "";
  const rows = schedule.rows ?? [];
  const summary = schedule.summary ?? {};
  const intro = `<p class="body">Cronograma na data de referência ${formatDateBr(
    schedule.referenceDate ?? null,
  )}, para o ciclo de ${formatDateBr(schedule.cycle?.start ?? null)} a ${formatDateBr(
    schedule.cycle?.end ?? null,
  )}: ${count(summary.employees)} trabalhador(es) ativo(s), ${count(
    summary.planned,
  )} exame(s) com mês previsto${summary.overdue ? `, ${summary.overdue} atrasado(s)` : ""}.</p>${paragraphs(
    schedule.note,
  )}`;
  const warnings = (schedule.warnings ?? []).length
    ? `<ul class="warn">${(schedule.warnings ?? []).map((w) => `<li>${text(w)}</li>`).join("")}</ul>`
    : "";
  if (!rows.length)
    return `${intro}${warnings}<p class="muted">Nenhum trabalhador ativo com exame previsto.</p>`;
  const body = rows
    .map((r) => {
      const cls =
        r.kind === "warning"
          ? ' class="row-warning"'
          : r.status === "overdue"
            ? ' class="row-overdue"'
            : "";
      return `<tr${cls}><td>${text(r.worker)}</td><td>${text(r.functionAndGes)}</td><td>${text(
        r.exam,
      )}</td><td>${text(r.typeLabel)}</td><td>${text(r.periodicity)}</td><td class="month">${text(
        r.monthLabel,
      )}</td><td class="st">${text(SCHEDULE_STATUS_LABEL_V7[r.status ?? ""], "—")}</td><td>${text(
        r.clinic,
      )}</td></tr>`;
    })
    .join("");
  return `${intro}${warnings}<table class="grid schedule schedule-v7"><thead><tr><th class="wk">Trabalhador</th><th class="fg">Função + GES</th><th class="ex">Exame</th><th class="ty">Tipo</th><th class="pe">Periodicidade</th><th class="month">Mês previsto</th><th class="st">Situação</th><th class="cl">Local</th></tr></thead><tbody>${body}</tbody></table>`;
}

/** Situação da linha do cronograma (v7), em texto: nunca só cor. */
const SCHEDULE_STATUS_LABEL_V7: Record<string, string> = {
  overdue: "Atrasado",
  in_cycle: "No ciclo",
  out_of_cycle: "Fora do ciclo",
  on_demand: "Sob demanda",
  to_define: "A definir",
  warning: "Aviso",
};

/** Estilo do cronograma nominal v7 (no PDF definitivo e na impressão avulsa de uma prévia v7). */
const SCHEDULE_V7_STYLE = `
table.schedule-v7 th { overflow-wrap: normal; word-break: keep-all; hyphens: none; }
table.schedule-v7 th.wk { width: 14%; }
table.schedule-v7 th.fg { width: 17%; }
table.schedule-v7 th.ex { width: 20%; }
table.schedule-v7 th.ty { width: 8%; }
table.schedule-v7 th.pe { width: 10%; white-space: nowrap; }
table.schedule-v7 th.month { width: 8%; }
table.schedule-v7 th.st { width: 9%; }
table.schedule-v7 th.cl { width: 14%; }
table.schedule-v7 td.st { white-space: nowrap; }
table.schedule-v7 tr.row-overdue td.st { color: #b42828; font-weight: 700; }
`;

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

// ── v7: PCMSO definitivo (estrutura da matriz dos modelos do médico, seção 6) ──────────────────

/** Conteúdo v7 ou posterior: leiaute definitivo. Prévias v1–v6 seguem o leiaute anterior. */
export function isDefinitivePcmso(content: ArchivedPcmsoContent): boolean {
  return typeof content.schemaVersion === "number" && content.schemaVersion >= 7;
}

const NO_DATA = (message: string) =>
  `<p class="no-data"><strong>Sem dado.</strong> ${message}</p>`;
const NOT_APPLICABLE = (message: string) =>
  `<p class="no-data"><strong>Não se aplica.</strong> ${message}</p>`;
const refLine = (reference: string | undefined | null) =>
  reference?.trim()
    ? `<p class="ref">Referência: ${escapeHtml(reference.trim())}</p>`
    : "";
const count = (value: number | null | undefined) =>
  typeof value === "number" ? String(value) : "—";
const SEM_DADO = '<span class="muted">sem dado</span>';

type BlockRenderer = (key: string, withTitle?: boolean) => string;

function identificationTable(content: ArchivedPcmsoContent): string {
  const c = content.company ?? {};
  const id = content.identification ?? {};
  return `<table class="def"><tbody>
<tr><td class="k">Razão social</td><td>${text(c.razaoSocial)}</td></tr>
<tr><td class="k">Nome fantasia</td><td>${text(id.nomeFantasia, SEM_DADO)}</td></tr>
<tr><td class="k">${companyRegistration(c).label}</td><td>${companyRegistration(c).value}</td></tr>
<tr><td class="k">Endereço</td><td>${text(id.address, SEM_DADO)}</td></tr>
<tr><td class="k">Telefone</td><td>${text(id.phone, SEM_DADO)}</td></tr>
</tbody></table>`;
}

function documentTable(content: ArchivedPcmsoContent, options: PcmsoPdfOptions): string {
  const cycle = content.planningCycle;
  const coordinator = content.coordinator;
  const words = vocabulary(options);
  return `<table class="def"><tbody>
<tr><td class="k">Documento</td><td>Programa de Controle Médico de Saúde Ocupacional (PCMSO), NR-7</td></tr>
<tr><td class="k">${words.versionLabel}</td><td>${options.version}</td></tr>
<tr><td class="k">${words.emissionLabel}</td><td>${formatDateBr(options.generatedAt)}</td></tr>
<tr><td class="k">Ciclo de planejamento</td><td>${formatDateBr(cycle?.start ?? null)} a ${formatDateBr(cycle?.end ?? null)}</td></tr>
<tr><td class="k">Médico responsável</td><td>${text(coordinator?.name)} · ${registration(coordinator)}${
    coordinator?.rqe?.trim() ? ` · RQE ${escapeHtml(coordinator.rqe.trim())}` : ""
  }</td></tr>
</tbody></table>`;
}

function revisionControl(
  content: ArchivedPcmsoContent,
  options: PcmsoPdfOptions,
  block: BlockRenderer,
): string {
  const history = content.revisionHistory;
  const items = history?.items ?? [];
  const rows = items
    .map(
      (r) =>
        `<tr><td>Prévia v${count(r.previewVersion)}</td><td class="date">${formatDateBr(
          r.signedOn ?? null,
        )}</td><td>${text(r.nature)}</td><td>${text(r.reason, '<span class="muted">—</span>')}</td><td>${text(r.signer)}</td></tr>`,
    )
    .join("");
  const words = vocabulary(options);
  const current = `<tr class="current"><td>${words.currentRevision(options.version)}</td><td class="date">${formatDateBr(
    options.generatedAt,
  )}</td><td>${words.currentRevisionNature}</td><td>—</td><td>${text(
    content.coordinator?.name,
  )}</td></tr>`;
  const revision = content.revision;
  return `<table class="grid revisions"><thead><tr><th class="v">Versão</th><th class="date">Data</th><th>Natureza</th><th>Motivo</th><th>Responsável</th></tr></thead><tbody>${rows}${current}</tbody></table>${
    items.length
      ? paragraphs(history?.note)
      : `<p class="small muted">Nenhuma versão assinada anterior registrada no sistema: esta é a primeira emissão.</p>`
  }${
    revision?.triggers?.length
      ? `<p class="body"><strong>Gatilhos de revisão:</strong></p><ul>${revision.triggers
          .map((t) => `<li>${text(t)}</li>`)
          .join("")}</ul>`
      : ""
  }${revision?.administrativeUpdate ? paragraphs(revision.administrativeUpdate) : ""}${block(
    "program_review",
    true,
  )}${refLine(history?.reference)}`;
}

/** Empregados na caracterização: o total do cadastro com ativos e afastados e a fonte; a contagem
 * da caracterização aparece ao lado quando diverge (nunca ajustada). */
function employeesLine(content: ArchivedPcmsoContent): string {
  const c = content.company ?? {};
  const h = content.headcount;
  const date = h?.referenceDate ? ` em ${formatDateBr(h.referenceDate)}` : "";
  if (!h || typeof h.totalActive !== "number")
    return `${count(c.activeEmployees)} (ativos e afastados${date || " na data da prévia"}; fonte: cadastro de trabalhadores)`;
  const registry =
    typeof h.total === "number"
      ? `${h.total} (${h.totalActive} ativo(s) e ${count(h.totalOnLeave)} afastado(s))`
      : `${h.totalActive} ativo(s) (afastados não carregados)`;
  const registryTotal = typeof h.total === "number" ? h.total : h.totalActive;
  const diverges =
    typeof c.activeEmployees === "number" && c.activeEmployees !== registryTotal;
  return `${registry}; fonte: cadastro de trabalhadores${date}${
    diverges
      ? `<br><span class="diverge">Divergência: a contagem da caracterização registra ${c.activeEmployees} empregado(s). Os dois números são mostrados; ver o efetivo.</span>`
      : ""
  }`;
}

function characterizationSection(content: ArchivedPcmsoContent): string {
  const c = content.company ?? {};
  const units = content.establishments
    ? (content.establishments.items ?? []).length
    : null;
  return `<table class="def"><tbody>
<tr><td class="k">Atividade principal</td><td>${text(c.mainActivity)}</td></tr>
<tr><td class="k">Empregados</td><td>${employeesLine(content)}</td></tr>
<tr><td class="k">Unidades cadastradas</td><td>${count(units)}</td></tr>
<tr><td class="k">GES no programa</td><td>${count(content.gesAnnexes?.items?.length)}</td></tr>
</tbody></table><p class="small muted">Unidades, jornadas, efetivo e riscos estão detalhados nas seções seguintes e nos anexos por GES.</p>`;
}

function cnaeSection(content: ArchivedPcmsoContent): string {
  const c = content.company ?? {};
  const grade = typeof c.riskGrade === "number" && c.riskGrade > 0 ? c.riskGrade : null;
  return `<table class="def"><tbody>
<tr><td class="k">CNAE</td><td>${text(c.cnae)}</td></tr>
<tr><td class="k">Grau de risco</td><td>${grade ?? SEM_DADO}</td></tr>
</tbody></table><p class="ref">Grau de risco conforme o cadastro da empresa (NR-4, Anexo I; NR-1 1.8.7).</p>`;
}

function establishmentsSection(content: ArchivedPcmsoContent): string {
  const e = content.establishments;
  if (!e) return NO_DATA("A estrutura da empresa não foi carregada nesta prévia.");
  const items = e.items ?? [];
  if (!items.length)
    return NO_DATA("Nenhuma unidade ou estabelecimento cadastrado para a empresa.");
  return `<table class="grid"><thead><tr><th>Unidade</th><th>Tipo</th><th>Município/UF</th><th>Situação</th></tr></thead><tbody>${items
    .map(
      (u) =>
        `<tr><td>${text(u.name)}</td><td>${text(u.typeLabel)}</td><td>${text(u.location)}</td><td>${text(u.statusLabel)}</td></tr>`,
    )
    .join("")}</tbody></table>${refLine(e.reference)}`;
}

function workSchedulesSection(content: ArchivedPcmsoContent): string {
  const w = content.workSchedules;
  if (!w) return NO_DATA("A estrutura da empresa não foi carregada nesta prévia.");
  const items = w.items ?? [];
  if (!items.length)
    return NO_DATA("Nenhuma função vinculada a GES na estrutura do PGR.");
  return `<table class="grid"><thead><tr><th class="ges">GES</th><th>Função</th><th>Jornada de trabalho</th></tr></thead><tbody>${items
    .map(
      (r) =>
        `<tr><td>${text(r.ges)}</td><td>${text(r.jobRole)}</td><td>${text(r.schedule, SEM_DADO)}</td></tr>`,
    )
    .join("")}</tbody></table>${
    w.missing
      ? `<p class="small muted">${w.missing} vínculo(s) sem jornada cadastrada: aparecem como "sem dado".</p>`
      : ""
  }${refLine(w.reference)}`;
}

function headcountSection(content: ArchivedPcmsoContent): string {
  const h = content.headcount;
  if (!h) return NO_DATA("A estrutura da empresa não foi carregada nesta prévia.");
  const rows = h.rows ?? [];
  const sources = h.sources ?? [];
  const byUnit = h.byUnit ?? [];
  const divergences = h.divergences ?? [];
  if (!rows.length && !h.totalActive && !sources.length)
    return NO_DATA(
      "Nenhuma função vinculada a GES e nenhum trabalhador no cadastro com GES e função.",
    );
  const date = (iso: string | null | undefined) =>
    iso ? formatDateBr(iso) : '<span class="muted">data da prévia</span>';
  const reconciliation = sources.length
    ? `<h3>Reconciliação do efetivo</h3><table class="grid reconcile"><thead><tr><th>Indicador</th><th class="num">Número</th><th>Fonte</th><th class="date">Data de referência</th></tr></thead><tbody>${sources
        .map(
          (s) =>
            `<tr><td>${text(s.label)}</td><td class="num">${
              typeof s.value === "number" ? String(s.value) : SEM_DADO
            }</td><td>${text(s.source)}</td><td class="date">${date(s.referenceDate)}</td></tr>`,
        )
        .join("")}</tbody></table>`
    : "";
  const sumOf = (values: (number | null | undefined)[]) =>
    values.reduce<number>((acc, v) => acc + (typeof v === "number" ? v : 0), 0);
  const units = byUnit.length
    ? `<h3>Distribuição por unidade</h3><table class="grid headcount"><thead><tr><th>Unidade</th><th class="num">Ativos</th><th class="num">Afastados</th><th class="num">Total</th></tr></thead><tbody>${byUnit
        .map(
          (u) =>
            `<tr><td>${text(u.unit)}</td><td class="num">${count(u.active)}</td><td class="num">${count(
              u.onLeave,
            )}</td><td class="num">${count(
              typeof u.onLeave === "number" ? sumOf([u.active, u.onLeave]) : u.active,
            )}</td></tr>`,
        )
        .join(
          "",
        )}</tbody><tfoot><tr><td><strong>Total do cadastro</strong></td><td class="num"><strong>${count(
        h.totalActive,
      )}</strong></td><td class="num"><strong>${count(h.totalOnLeave)}</strong></td><td class="num"><strong>${count(
        typeof h.total === "number" ? h.total : h.totalActive,
      )}</strong></td></tr></tfoot></table>`
    : "";
  const unclassifiedRow = (
    label: string,
    c: { active?: number | null; onLeave?: number | null } | undefined,
  ) =>
    c && sumOf([c.active, c.onLeave])
      ? `<tr class="unclassified"><td colspan="3">${label}</td><td class="num">—</td><td class="num">${count(
          c.active,
        )}</td><td class="num">${count(c.onLeave)}</td></tr>`
      : "";
  const distribution = `<h3>Distribuição por GES e função</h3><table class="grid headcount"><thead><tr><th class="ges">GES</th><th>Unidade</th><th>Função</th><th class="num">Previsto (PGR)</th><th class="num">Ativos</th><th class="num">Afastados</th></tr></thead><tbody>${rows
    .map(
      (r) =>
        `<tr><td>${text(r.ges)}</td><td>${text(r.unit)}</td><td>${text(r.jobRole)}</td><td class="num">${count(
          r.planned,
        )}</td><td class="num">${count(r.active)}</td><td class="num">${count(r.onLeave)}</td></tr>`,
    )
    .join(
      "",
    )}${unclassifiedRow("Sem classificação: trabalhador sem GES no cadastro", h.unclassified?.withoutGes)}${unclassifiedRow(
    "Sem classificação: trabalhador com GES e sem função no cadastro",
    h.unclassified?.withoutJobRole,
  )}</tbody><tfoot><tr><td colspan="3"><strong>Total</strong></td><td class="num"><strong>${count(
    h.totalPlanned,
  )}</strong></td><td class="num"><strong>${count(h.totalActive)}</strong></td><td class="num"><strong>${count(
    h.totalOnLeave,
  )}</strong></td></tr></tfoot></table>`;
  return `${paragraphs(h.basis)}${reconciliation}${units}${distribution}${
    divergences.length
      ? `<p class="body"><strong>Divergências e sinalizações (mostradas, não corrigidas):</strong></p><ul class="warn">${divergences
          .map((d) => `<li>${text(d)}</li>`)
          .join("")}</ul>`
      : `<p class="small muted">As fontes do efetivo conferem entre si na data de referência.</p>`
  }`;
}

type FlatRisk = {
  group: string;
  description?: string;
  agentType?: string;
  possibleInjuries?: string | null;
};

function flatRisks(content: ArchivedPcmsoContent): FlatRisk[] {
  return (content.groups ?? []).flatMap((g) =>
    (g.risks ?? []).map((r) => ({
      group: `${g.exposureGroup ?? ""}${g.jobRole?.trim() ? ` · ${g.jobRole.trim()}` : ""}`,
      description: r.description,
      agentType: r.agentType,
      possibleInjuries: r.possibleInjuries,
    })),
  );
}

/** Todos os GES do programa com a inexistência de riscos declarada formalmente (caso A)? */
function allAbsenceDeclared(content: ArchivedPcmsoContent): boolean {
  const annexes = content.gesAnnexes?.items ?? [];
  return annexes.length > 0 && annexes.every((a) => a.riskStatus === "absence_declared");
}

/** Situação do inventário de riscos de cada GES (v7), com o rótulo em texto. */
function riskInventoryTable(content: ArchivedPcmsoContent): string {
  const annexes = content.gesAnnexes?.items ?? [];
  if (!annexes.length || !annexes.some((a) => a.riskStatus)) return "";
  return `<h3>Situação do inventário de riscos por GES</h3><table class="grid inventory"><thead><tr><th class="ges">GES</th><th>Situação</th></tr></thead><tbody>${annexes
    .map(
      (a) =>
        `<tr${a.riskStatus && a.riskStatus !== "validated" && a.riskStatus !== "absence_declared" ? ' class="pending"' : ""}><td>${text(
          a.ges,
        )}</td><td>${text(a.riskStatusLabel)}</td></tr>`,
    )
    .join(
      "",
    )}</tbody></table><p class="small muted">A inexistência de riscos só consta quando declarada formalmente pelo profissional responsável pela validação dos riscos do PGR. Inventário não validado, riscos aguardando validação, fonte ausente e avaliação incompleta são pendências, detalhadas nos anexos.</p>`;
}

function risksSection(content: ArchivedPcmsoContent, block: BlockRenderer): string {
  const risks = flatRisks(content);
  const table = risks.length
    ? `<table class="grid"><thead><tr><th class="ges">GES / função</th><th class="cat">Categoria</th><th>Risco (PGR)</th></tr></thead><tbody>${risks
        .map(
          (r) =>
            `<tr><td>${text(r.group)}</td><td>${text(agentLabel(r.agentType))}</td><td>${text(
              r.description,
            )}</td></tr>`,
        )
        .join("")}</tbody></table>`
    : allAbsenceDeclared(content)
      ? NOT_APPLICABLE(
          "Inexistência de riscos ocupacionais específicos declarada formalmente para todos os GES do programa (declarações nos anexos).",
        )
      : NO_DATA(
          "Nenhum risco validado no PGR para uso no PCMSO. Isso não comprova a inexistência de riscos: a situação do inventário de cada GES está abaixo e nos anexos.",
        );
  return `${block("methodology")}${riskBasisSection(content)}<h3>Riscos por GES e função</h3>${table}${riskInventoryTable(content)}`;
}

function injuriesSection(content: ArchivedPcmsoContent): string {
  const risks = flatRisks(content);
  if (!risks.length)
    return allAbsenceDeclared(content)
      ? NOT_APPLICABLE(
          "Inexistência de riscos declarada para todos os GES: não há agravo relacionado a descrever.",
        )
      : NO_DATA(
          "Sem risco validado no PGR para uso no PCMSO: os agravos só podem ser relacionados depois da validação do inventário de riscos.",
        );
  const missing = risks.filter((r) => !r.possibleInjuries?.trim()).length;
  return `<p class="body">Possíveis agravos à saúde relacionados aos riscos, conforme descritos no PGR (NR-7 7.5.4 a).</p><table class="grid"><thead><tr><th class="ges">GES / função</th><th>Risco</th><th>Possíveis agravos</th></tr></thead><tbody>${risks
    .map(
      (r) =>
        `<tr><td>${text(r.group)}</td><td>${text(r.description)}</td><td>${text(
          r.possibleInjuries,
          '<span class="muted">sem dado: não descrito no PGR</span>',
        )}</td></tr>`,
    )
    .join("")}</tbody></table>${
    missing
      ? `<p class="small muted">${missing} risco(s) sem agravo descrito no PGR.</p>`
      : ""
  }`;
}

function examPlanningSection(
  content: ArchivedPcmsoContent,
  block: BlockRenderer,
): string {
  const plan = content.examPlan;
  const planLine = plan
    ? `<p class="body">Plano de exames versão ${count(plan.version)}, aprovado por ${text(
        plan.approvedBy,
        "médico coordenador",
      )} em ${formatDateBr(plan.approvedAt ?? null)}${
        plan.reference ? ` <span class="ref">(${escapeHtml(plan.reference)})</span>` : ""
      }.</p>`
    : "";
  return `${block("clinical_exam_guidelines")}${
    content.clinicalExam?.text ? paragraphs(content.clinicalExam.text) : ""
  }${planLine}${examPlanByTypeSection(content)}`;
}

function criteriaOrConducts(
  content: ArchivedPcmsoContent,
  field: "criteria" | "conduct",
) {
  const i = content.interpretation;
  if (!i) return NO_DATA("Prévia sem a seção de critérios.");
  const items = i.items ?? [];
  if (!items.length)
    return NOT_APPLICABLE("Nenhum exame complementar no plano aprovado.");
  return `${i.authorship ? `<p class="small muted">${text(i.authorship)}</p>` : ""}${items
    .map((item) =>
      item.status === "defined"
        ? `<div class="criterion"><h4>${text(item.procedureCode, "")} ${text(item.description)}</h4>${paragraphs(
            item[field],
          )}<p class="provenance">${text(item.author, "médico coordenador")} · versão ${count(
            item.version,
          )} · ${formatDateBr(item.authoredAt ?? null)}</p></div>`
        : `<div class="criterion pending"><h4>${text(item.procedureCode, "")} ${text(
            item.description,
          )}</h4><p class="body">${text(item.note, "Pendente de definição pelo médico coordenador.")}</p></div>`,
    )
    .join("")}${refLine(i.reference)}`;
}

function criticalSection(content: ArchivedPcmsoContent): string {
  return (
    criticalActivitiesBlock(content).replace(
      "<h3>Atividades críticas e aptidões específicas no ASO</h3>",
      "",
    ) ||
    NOT_APPLICABLE(
      "O plano de exames aprovado não declara atividade crítica (NR-7 7.5.3).",
    )
  );
}

function annualProgramSection(
  content: ArchivedPcmsoContent,
  block: BlockRenderer,
): string {
  const cycle = content.planningCycle;
  const summary = content.schedule?.summary;
  return `${block("health_actions")}${
    cycle
      ? `<p class="body"><strong>Ciclo de planejamento:</strong> ${formatDateBr(
          cycle.start ?? null,
        )} a ${formatDateBr(cycle.end ?? null)}.</p>${paragraphs(cycle.basis)}`
      : ""
  }${
    summary
      ? `<p class="body"><strong>Exames do ciclo (cronograma nominal):</strong> ${count(
          summary.employees,
        )} trabalhador(es) ativo(s); ${count(summary.planned)} exame(s) com mês previsto; ${count(
          summary.onDemand,
        )} sob demanda; ${count(summary.toDefine)} a definir.</p>`
      : ""
  }<p class="small muted">O mês a mês das ações está no cronograma anual de ações.</p>`;
}

/** v8: o cronograma anual traz `source` (ciclo cadastrado ou derivado); v7 não traz. */
function isV8Schedule(content: ArchivedPcmsoContent): boolean {
  return (
    typeof content.schemaVersion === "number" &&
    content.schemaVersion >= 8 &&
    typeof content.annualActionSchedule?.source === "string"
  );
}

const monthLong = (key: string | undefined) =>
  key && /^\d{4}-\d{2}/.test(key) ? `${key.slice(5, 7)}/${key.slice(0, 4)}` : "—";

/** v8, ciclo cadastrado: só o programado (mês atual de cada slot e as marcas de reprogramação). */
function registeredScheduleSection(
  a: NonNullable<ArchivedPcmsoContent["annualActionSchedule"]>,
): string {
  const months = a.months ?? [];
  const rows = a.rows ?? [];
  const head = `<p class="body"><strong>Ciclo cadastrado:</strong> ${monthLong(a.startMonth)} a ${monthLong(
    a.endMonth,
  )} · situação: <strong>${text(a.cycleStatusLabel)}</strong>${
    a.baselinedAt
      ? ` · programação aprovada em ${formatDateBr(a.baselinedAt)} · SHA-256 da linha de base ${text(a.baselineSha256)}`
      : ""
  }.</p>`;
  const draft = a.notice
    ? `<div class="draft-band" role="note">Programação não aprovada</div><ul class="warn"><li>${text(a.notice)}</li></ul>`
    : "";
  const table = `<table class="grid annual registered"><thead><tr><th class="it">Item</th><th class="ac">Ação</th><th class="re">Responsável</th>${months
    .map((m) => `<th class="m">${text(m.label)}</th>`)
    .join("")}<th class="st">Programação</th></tr></thead><tbody>${rows
    .map(
      (r) =>
        `<tr><td>${typeof r.item === "number" ? r.item : "—"}</td><td>${text(r.action)}${
          r.category ? `<br><span class="small muted">${text(r.category)}</span>` : ""
        }</td><td>${text(r.responsible)}</td>${
          r.cells
            ? r.cells
                .map((c) => `<td class="m${c ? " on" : ""}">${text(c, "")}</td>`)
                .join("")
            : `<td class="span" colspan="${months.length}">${text(r.text)}</td>`
        }<td>${text(r.status, "")}</td></tr>`,
    )
    .join("")}</tbody></table>`;
  return `${head}${draft}${a.basis ? paragraphs(a.basis) : ""}${table}${paragraphs(a.legend)}${
    a.overdueNote ? `<ul class="warn"><li>${text(a.overdueNote)}</li></ul>` : ""
  }`;
}

/** v8: plano de ações do ciclo no formato 5W1H (Modelo A item 16; REQ-PC-11). */
function plan5w1hSection(content: ArchivedPcmsoContent): string {
  const a = content.annualActionSchedule;
  if (!a || a.source !== "registered_cycle")
    return NO_DATA(
      `${text(a?.notice ?? "Cronograma anual não cadastrado.")} Sem ciclo cadastrado não há plano de ações 5W1H.`,
    );
  const plan = a.plan5w1h ?? [];
  if (!plan.length) return NO_DATA("Nenhuma ação cadastrada no ciclo.");
  return `${a.notice ? `<div class="draft-band" role="note">Programação não aprovada</div>` : ""}<table class="grid plan5w1h"><thead><tr><th class="it">Item</th><th>O quê</th><th>Quem</th><th>Como</th><th>Onde</th><th>Por quê</th><th class="wh">Quando</th></tr></thead><tbody>${plan
    .map(
      (r) =>
        `<tr><td>${typeof r.item === "number" ? r.item : "—"}</td><td><strong>${text(r.what)}</strong>${
          r.category ? `<br><span class="small muted">${text(r.category)}</span>` : ""
        }${r.addedAfterBaseline ? `<br><span class="small muted">acrescentada após a aprovação</span>` : ""}</td><td>${text(
          r.who,
        )}</td><td>${text(r.how)}</td><td>${text(r.where)}</td><td>${text(r.why)}</td><td>${text(r.when)}</td></tr>`,
    )
    .join("")}</tbody></table>`;
}

const PLAN_5W1H_POINTER =
  '<p class="small muted">As ações programadas no ciclo, com responsável e mês, estão no plano de ações do ciclo (5W1H) e no cronograma anual de ações.</p>';

const SCHEDULE_V8_STYLE = `
.draft-band { border: 1.5px solid #b45309; color: #7c4a03; background: #fff7ed; font-weight: 700; text-align: center; padding: 3px 6px; margin: 4px 0; font-size: 10px; }
table.annual.registered th.it { width: 4%; }
table.annual.registered th.ac { width: 22%; }
table.annual.registered th.re { width: 11%; }
table.annual.registered th.st { width: 12%; }
table.plan5w1h { font-size: 7.5px; table-layout: fixed; }
table.plan5w1h th.it { width: 4%; }
table.plan5w1h th.wh { width: 13%; }
`;

function annualScheduleSection(content: ArchivedPcmsoContent): string {
  const a = content.annualActionSchedule;
  if (!a) return NO_DATA("Prévia sem cronograma anual.");
  if (isV8Schedule(content) && a.source === "registered_cycle")
    return registeredScheduleSection(a);
  const derived =
    isV8Schedule(content) && a.notice
      ? `<ul class="warn"><li>${text(a.notice)}</li></ul>`
      : "";
  return `${derived}${derivedScheduleTable(a)}`;
}

function derivedScheduleTable(
  a: NonNullable<ArchivedPcmsoContent["annualActionSchedule"]>,
): string {
  const months = a.months ?? [];
  const rows = a.rows ?? [];
  return `<table class="grid annual"><thead><tr><th class="ac">Ação</th><th class="re">Responsável</th>${months
    .map((m) => `<th class="m">${text(m.label)}</th>`)
    .join("")}<th class="st">Situação</th></tr></thead><tbody>${rows
    .map(
      (r) =>
        `<tr><td>${text(r.action)}</td><td>${text(r.responsible)}</td>${
          r.cells
            ? r.cells
                .map((c) => `<td class="m${c ? " on" : ""}">${text(c, "")}</td>`)
                .join("")
            : `<td class="span" colspan="${months.length}">${text(r.text)}</td>`
        }<td>${text(r.status, "")}</td></tr>`,
    )
    .join("")}</tbody></table>${paragraphs(a.legend)}${
    a.overdueNote ? `<ul class="warn"><li>${text(a.overdueNote)}</li></ul>` : ""
  }`;
}

function professionalsSection(content: ArchivedPcmsoContent): string {
  return `<h3>Médico responsável pelo PCMSO</h3>${coordinatorSection(content)}<h3>Médicos examinadores</h3>${
    examinersSection(content) || NO_DATA("Nenhum médico examinador ativo cadastrado.")
  }`;
}

function retentionSection(content: ArchivedPcmsoContent, block: BlockRenderer): string {
  const r = content.recordRetention;
  return `${block("medical_records")}${
    r?.text
      ? `<p class="body retention"><strong>Guarda:</strong> ${text(r.text)}</p>${refLine(r.reference)}`
      : ""
  }`;
}

function analyticalDefinitiveSection(
  content: ArchivedPcmsoContent,
  block: BlockRenderer,
): string {
  return `${block("analytical_report_scope")}${
    content.analyticalReportOwnership ? paragraphs(content.analyticalReportOwnership) : ""
  }${analyticalSection(content)}`;
}

/**
 * Linha de identificação do anexo no cabeçalho da tabela: repete com o cabeçalho quando a tabela
 * passa de página, para a continuação nunca ficar sem o GES.
 */
const annexCaption = (caption: string, columns: number) =>
  `<tr class="annex-cap"><th colspan="${columns}">${caption}</th></tr>`;

function annexRisks(
  a: NonNullable<NonNullable<ArchivedPcmsoContent["gesAnnexes"]>["items"]>[number],
  caption: string,
) {
  const details = (a.riskStatusDetails ?? []).length
    ? `<ul class="status-details">${(a.riskStatusDetails ?? [])
        .map((d) => `<li>${text(d)}</li>`)
        .join("")}</ul>`
    : "";
  // Só a inexistência declarada formalmente (A) é afirmada; o resto é pendência, em texto neutro.
  if (a.riskStatus === "absence_declared")
    return `<div class="no-risks"><p><strong>${text(
      a.noRisksText,
      "Inexistência de riscos ocupacionais específicos",
    )}.</strong></p>${details}</div>`;
  const pending = a.riskStatus && a.riskStatus !== "validated";
  const pendingBox = pending
    ? `<div class="risk-pending"><p><strong>${text(a.riskStatusLabel)}.</strong></p>${details}</div>`
    : details;
  if (a.noRisks)
    return (
      pendingBox ||
      `<div class="risk-pending"><p><strong>Sem risco validado no PGR para este GES.</strong></p></div>`
    );
  return `${pending ? pendingBox : ""}<table class="grid annex-table"><thead>${annexCaption(
    `${caption} · riscos`,
    3,
  )}<tr><th class="cat">Categoria</th><th>Risco</th><th>Possíveis agravos</th></tr></thead><tbody>${(
    a.riskCategories ?? []
  )
    .flatMap((c) =>
      (c.risks ?? []).map(
        (r) =>
          `<tr><td>${text(c.label)}</td><td>${text(r.description)}${
            r.jobRoles?.trim()
              ? `<br><span class="small muted">funções: ${text(r.jobRoles)}</span>`
              : ""
          }</td><td>${text(r.possibleInjuries, SEM_DADO)}</td></tr>`,
      ),
    )
    .join("")}</tbody></table>${pending ? "" : details}`;
}

function annexExams(
  a: NonNullable<NonNullable<ArchivedPcmsoContent["gesAnnexes"]>["items"]>[number],
  caption: string,
) {
  const exams = (a.exams ?? []).length
    ? `<table class="grid annex-table"><thead>${annexCaption(
        `${caption} · exames`,
        4,
      )}<tr><th class="ty">Tipo de exame</th><th>Exame</th><th class="per">Periodicidade</th><th>Funções</th></tr></thead><tbody>${(
        a.exams ?? []
      )
        .flatMap((t) =>
          (t.procedures ?? []).map(
            (p) =>
              `<tr><td>${text(t.label)}</td><td><strong>${text(p.procedureCode, "")}</strong> ${text(
                p.description,
              )}</td><td>${text(p.periodicity)}</td><td class="small">${text(p.jobRoles)}</td></tr>`,
          ),
        )
        .join("")}</tbody></table>`
    : "";
  const toDefine = (a.examsToDefine ?? []).length
    ? `<p class="body pending-note">Exames do plano sem tipo de exame definido: ${(
        a.examsToDefine ?? []
      )
        .map((e) => `${text(e.procedureCode, "")} ${text(e.description)}`)
        .join("; ")}.</p>`
    : "";
  return `${exams}${toDefine}${a.noExamsNote ? NO_DATA(escapeHtml(a.noExamsNote)) : ""}`;
}

function annexesHtml(content: ArchivedPcmsoContent): string {
  const annexes = content.gesAnnexes;
  const items = annexes?.items ?? [];
  if (!items.length)
    return NO_DATA("Nenhum GES na estrutura, nos riscos validados ou no plano aprovado.");
  return `${paragraphs(annexes?.basis)}${refLine(annexes?.reference)}${items
    .map(
      (a, index) =>
        `<section class="annex" id="anexo-${index + 1}"><div class="annex-head"><h3 class="annex-title">Anexo I.${index + 1} — GES: ${text(
          a.ges,
        )}</h3><table class="def"><tbody>
<tr><td class="k">Unidade / setor</td><td>${text(a.unit, SEM_DADO)}</td></tr>
<tr><td class="k">Funções</td><td>${
          (a.jobRoles ?? []).length
            ? (a.jobRoles ?? []).map((r) => text(r)).join("; ")
            : SEM_DADO
        }</td></tr>
<tr><td class="k">Origem do quadro</td><td>${text(a.source)}</td></tr>${
          a.riskStatusLabel
            ? `<tr><td class="k">Inventário de riscos</td><td>${text(a.riskStatusLabel)}</td></tr>`
            : ""
        }
</tbody></table><h4>Riscos ocupacionais (PGR)</h4></div>${annexRisks(
          a,
          `Anexo I.${index + 1} — GES: ${text(a.ges)}`,
        )}<h4>Exames e periodicidade</h4>${annexExams(a, `Anexo I.${index + 1} — GES: ${text(a.ges)}`)}</section>`,
    )
    .join("")}`;
}

/** Pendências do documento (v7): etapas inexistentes e o inventário de riscos por GES (B–E). */
function definitivePendingSection(content: ArchivedPcmsoContent): string {
  const gesPending = content.gesAnnexes?.pendingGes ?? [];
  return `${pendingSection(content)}${
    gesPending.length
      ? `<h3>Inventário de riscos</h3><p class="body">GES cujo inventário de riscos não está concluído na data da prévia. Constam como pendência, nunca como inexistência de riscos.</p><ul>${gesPending
          .map((g) => `<li><strong>${text(g.ges)}</strong>: ${text(g.label)}.</li>`)
          .join("")}</ul>`
      : ""
  }`;
}

/** Assinatura do médico responsável: a única que valida o PCMSO e responde tecnicamente por ele. */
function definitiveSignature(
  content: ArchivedPcmsoContent,
  options: Pick<PcmsoPdfOptions, "variant">,
): string {
  const c = content.coordinator;
  return `<p class="body">O PCMSO é elaborado e assinado pelo médico responsável, que responde tecnicamente pelo programa.</p><div class="signature">
<div class="sign-line"></div>
<p class="sign-name">${text(c?.name, "Médico responsável pelo PCMSO")}</p>
<p class="sign-caption">${registration(c)}${c?.rqe?.trim() ? ` · RQE ${escapeHtml(c.rqe.trim())}` : ""}</p>
<p class="sign-caption">Médico responsável pelo PCMSO — assinatura</p>
<p class="sign-caption sign-place-center">Local e data: ______________________________________</p>
<p class="small muted sign-note">${vocabulary(options).signNote}</p>
</div>`;
}

/**
 * Ciência da organização: seção própria, separada da assinatura e da responsabilidade médica.
 * Opcional; não valida o programa nem substitui a assinatura do médico responsável.
 */
function organizationAcknowledgement(): string {
  return `<p class="body">Registro opcional de que o representante da organização recebeu este PCMSO. A ciência não é assinatura do programa, não substitui a assinatura do médico responsável e não altera a responsabilidade técnica dele pelo PCMSO.</p><div class="signature ack">
<div class="sign-line"></div>
<p class="sign-caption">Representante da organização — ciência</p>
<p class="sign-caption sign-place-center">Nome, cargo e data: ______________________________________</p>
</div>`;
}

function blockRenderer(content: ArchivedPcmsoContent, used?: Set<string>): BlockRenderer {
  const blocks = content.textTemplate?.blocks ?? [];
  return (key: string, withTitle = false) => {
    const found = blocks.find((b) => b.key === key);
    if (!found) return "";
    used?.add(key);
    return textBlock(found, withTitle);
  };
}

/** Seções numeradas do PCMSO definitivo, na ordem da estrutura-alvo; nenhuma some. */
function definitiveSections(content: ArchivedPcmsoContent): Section[] {
  const used = new Set<string>(["program_review"]);
  const block = blockRenderer(content, used);
  const orBlock = (key: string) =>
    block(key) || NO_DATA("Texto-base não disponível nesta prévia.");
  // v8: tabela 5W1H do ciclo e os blocos de imunização, educativas e inspeções remetem a ela.
  const v8 = isV8Schedule(content);
  const pointer = v8 ? PLAN_5W1H_POINTER : "";
  const list: Section[] = [
    { id: "introducao", title: "Introdução", html: orBlock("introduction") },
    { id: "objetivos", title: "Objetivos", html: orBlock("objective") },
    { id: "abrangencia", title: "Abrangência", html: orBlock("program_scope") },
    {
      id: "referencias",
      title: "Referências normativas",
      html: orBlock("normative_references"),
    },
    {
      id: "caracterizacao",
      title: "Caracterização da empresa",
      html: characterizationSection(content),
    },
    { id: "cnae", title: "CNAE e grau de risco", html: cnaeSection(content) },
    {
      id: "unidades",
      title: "Unidades e estabelecimentos",
      html: establishmentsSection(content),
    },
    {
      id: "jornadas",
      title: "Jornadas de trabalho",
      html: workSchedulesSection(content),
    },
    { id: "efetivo", title: "Efetivo por função e GES", html: headcountSection(content) },
    { id: "riscos", title: "Riscos ocupacionais", html: risksSection(content, block) },
    { id: "agravos", title: "Possíveis agravos à saúde", html: injuriesSection(content) },
    {
      id: "acoes-preventivas",
      title: "Ações preventivas",
      html: orBlock("preventive_actions"),
    },
    {
      id: "exames-por-tipo",
      title: "Planejamento dos exames",
      html: examPlanningSection(content, block),
    },
    {
      id: "criterios",
      title: "Critérios de interpretação",
      html: `${block("interpretation_reference")}${criteriaOrConducts(content, "criteria")}`,
    },
    { id: "condutas", title: "Condutas", html: criteriaOrConducts(content, "conduct") },
    {
      id: "atividades-criticas",
      title: "Atividades críticas e aptidões específicas",
      html: criticalSection(content),
    },
    {
      id: "acoes",
      title: "Programa anual de ações de saúde",
      html: annualProgramSection(content, block),
    },
    ...(v8
      ? [
          {
            id: "plano-acoes",
            title: "Plano de ações do ciclo (5W1H)",
            html: plan5w1hSection(content),
          },
        ]
      : []),
    {
      id: "campanhas",
      title: "Campanhas de saúde",
      html: healthCampaignsSection(content) || NO_DATA("Prévia sem campanhas."),
    },
    {
      id: "imunizacao",
      title: "Imunização ligada a riscos ocupacionais",
      html: `${orBlock("immunization")}${pointer}`,
    },
    {
      id: "acoes-educativas",
      title: "Ações educativas",
      html: `${orBlock("educational_actions")}${pointer}`,
    },
    {
      id: "inspecoes",
      title: "Visitas e inspeções aos locais de trabalho",
      html: `${orBlock("workplace_inspections")}${pointer}`,
    },
    {
      id: "primeiros-socorros",
      title: "Primeiros socorros e encaminhamentos",
      html: orBlock("first_aid"),
    },
    {
      id: "prontuario",
      title: "Guarda da documentação e sigilo",
      html: retentionSection(content, block),
    },
    {
      id: "responsabilidades",
      title: "Responsabilidades",
      html: `${block("responsibilities_employer", true)}${block("responsibilities_physician", true)}`,
    },
    { id: "profissionais", title: "Profissionais", html: professionalsSection(content) },
    {
      id: "cronograma",
      title: "Cronograma nominal de exames",
      html:
        definitiveScheduleSection(content) ||
        NO_DATA("Cronograma nominal não composto nesta prévia."),
    },
    {
      id: "cronograma-anual",
      title: "Cronograma anual de ações",
      html: annualScheduleSection(content),
    },
    {
      id: "consideracoes",
      title: "Considerações finais",
      html: orBlock("final_considerations"),
    },
    {
      id: "relatorio",
      title: "Relatório analítico",
      html: analyticalDefinitiveSection(content, block),
    },
    { id: "pendencias", title: "Pendências", html: definitivePendingSection(content) },
  ];
  const blocks = content.textTemplate?.blocks ?? [];
  const extra = blocks
    .filter((b) => b.key && !used.has(b.key))
    .map((b) => textBlock(b, true))
    .join("");
  if (extra) list.push({ id: "outros", title: "Textos complementares", html: extra });
  return list.filter((s) => s.html.trim());
}

function definitiveHtml(
  content: ArchivedPcmsoContent,
  options: PcmsoPdfOptions,
  logo: string | null,
): string {
  const company = content.company ?? {};
  const coordinator = content.coordinator;
  const cycle = content.planningCycle;
  const list = definitiveSections(content);
  const annexes = content.gesAnnexes?.items ?? [];
  const page = (id: string) =>
    `<span class="pg">${options.tocPages?.[id] ? String(options.tocPages[id]) : ""}</span>`;
  const body = list
    .map(
      (s, index) =>
        `<section class="doc" id="${s.id}"><h2>${index + 1}. ${escapeHtml(s.title)}</h2>${s.html}</section>`,
    )
    .join("\n");
  const toc = [
    `<li class="front-entry"><a href="#identificacao">Identificação</a>${page("identificacao")}</li>`,
    `<li class="front-entry"><a href="#revisoes">Controle de revisões</a>${page("revisoes")}</li>`,
    ...list.map(
      (s, index) =>
        `<li><a href="#${s.id}"><span class="n">${index + 1}.</span> ${escapeHtml(s.title)}</a>${page(s.id)}</li>`,
    ),
    `<li><a href="#anexos"><span class="n">${list.length + 1}.</span> Anexos por GES</a>${page("anexos")}</li>`,
    ...annexes.map(
      (a, index) =>
        `<li class="sub"><a href="#anexo-${index + 1}">Anexo I.${index + 1} — GES: ${text(a.ges)}</a>${page(`anexo-${index + 1}`)}</li>`,
    ),
    `<li><a href="#assinatura"><span class="n">${list.length + 2}.</span> Validação e assinatura do médico responsável</a>${page("assinatura")}</li>`,
    `<li><a href="#ciencia"><span class="n">${list.length + 3}.</span> Ciência da organização</a>${page("ciencia")}</li>`,
  ].join("");
  const words = vocabulary(options);
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>PCMSO ${text(company.razaoSocial)} — ${words.title} v${options.version}</title>
<style>${STYLE}${CAMPAIGNS_STYLE}${DEFINITIVE_STYLE}${SCHEDULE_V7_STYLE}${isV8Schedule(content) ? SCHEDULE_V8_STYLE : ""}${
    words.signing ? SIGNING_STYLE : ""
  }</style></head><body>
${words.signing ? "" : `<div class="watermark" aria-hidden="true">PRÉVIA</div>\n`}<div class="content definitive">
<div class="cover">
  ${
    words.signing
      ? `<div class="banner signing" role="note">${escapeHtml(PCMSO_PDF_SIGNING_NOTICE)}</div>`
      : `<div class="banner" role="note">${escapeHtml(PCMSO_PDF_PREVIEW_BANNER)}</div>`
  }
  <div class="logo">${logo ? `<img src="${logo}" alt="Logo da empresa">` : ""}</div>
  <h1>PCMSO</h1>
  <p class="subtitle">Programa de Controle Médico de Saúde Ocupacional (NR-7)</p>
  <p class="company">${text(company.razaoSocial)}</p>
  <table class="def"><tbody>
    <tr><td class="k">${companyRegistration(company).label}</td><td>${companyRegistration(company).value}</td></tr>
    <tr><td class="k">Médico responsável</td><td>${text(coordinator?.name)} · ${registration(coordinator)}${
      coordinator?.rqe?.trim() ? ` · RQE ${escapeHtml(coordinator.rqe.trim())}` : ""
    }</td></tr>
    <tr><td class="k">Ciclo de planejamento</td><td>${formatDateBr(cycle?.start ?? null)} a ${formatDateBr(cycle?.end ?? null)}</td></tr>
    <tr><td class="k">${words.emissionLabel}</td><td>${formatDateBr(options.generatedAt)}</td></tr>
    <tr><td class="k">${words.versionLabel}</td><td>${options.version}</td></tr>
  </tbody></table>
  <div class="spacer"></div>
  <p class="meta">${words.signing ? escapeHtml(words.signNote) : text(content.notice, "")}</p>
  <p class="meta">${words.origin} · SHA-256 do conteúdo ${escapeHtml(options.contentSha256)}${
    content.textTemplate?.version
      ? ` · modelo de texto ${escapeHtml(content.textTemplate.version)}`
      : ""
  } · esquema v${content.schemaVersion}.</p>
</div>
<div class="front">
<section class="doc" id="identificacao"><h2>Identificação</h2><h3>Organização</h3>${identificationTable(content)}<h3>Documento</h3>${documentTable(content, options)}</section>
<section class="doc" id="revisoes"><h2>Controle de revisões</h2>${revisionControl(content, options, blockRenderer(content))}</section>
</div>
<nav class="toc"><h2>Sumário</h2><ol class="toc-list">${toc}</ol></nav>
${body}
<section class="doc annexes" id="anexos"><h2>${list.length + 1}. Anexos por GES</h2>${annexesHtml(content)}</section>
<section class="doc sign-block" id="assinatura"><h2>${list.length + 2}. Validação e assinatura do médico responsável</h2>${definitiveSignature(content, options)}</section>
<section class="doc sign-block ack-block" id="ciencia"><h2>${list.length + 3}. Ciência da organização</h2>${organizationAcknowledgement()}</section>
</div>
</body></html>`;
}

/**
 * Ids das entradas do sumário do PCMSO definitivo, na ordem (para numerar as páginas na segunda
 * passagem). Prévias v1–v6: lista vazia.
 */
export function pcmsoTocAnchorIds(content: ArchivedPcmsoContent): string[] {
  if (!isDefinitivePcmso(content)) return [];
  return [
    "identificacao",
    "revisoes",
    ...definitiveSections(content).map((s) => s.id),
    "anexos",
    ...(content.gesAnnexes?.items ?? []).map((_, index) => `anexo-${index + 1}`),
    "assinatura",
    "ciencia",
  ];
}

/**
 * Cabeçalho de toda página do PCMSO definitivo (v7): identificação curta (empresa, CNPJ, versão e
 * emissão da prévia) e paginação. Prévias v1–v6 não têm cabeçalho (`null`): o PDF delas não muda.
 */
export function buildPcmsoPdfHeaderHtml(
  content: ArchivedPcmsoContent,
  options: Pick<PcmsoPdfOptions, "version" | "generatedAt" | "variant">,
): string | null {
  if (!isDefinitivePcmso(content)) return null;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body { margin: 0; }
.header { box-sizing: border-box; width: 100%; margin: 0; padding: 0 12mm; font-family: Arial, Helvetica, sans-serif; font-size: 7.5px; color: #444; }
.bar { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px solid #5b63f5; padding-bottom: 3px; }
.left { font-weight: 700; color: #1e293b; white-space: nowrap; }
.mid { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: center; }
.right { white-space: nowrap; }
</style></head><body>
<div class="header"><div class="bar"><span class="left">PCMSO · NR-7</span><span class="mid">${text(
    content.company?.razaoSocial,
    "",
  )} · ${companyRegistration(content.company).label} ${companyRegistration(content.company).value} · ${vocabulary(options).short(options.version)} · emitida em ${formatDateBr(
    options.generatedAt,
  )}</span><span class="right">Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div></div>
</body></html>`;
}

/** Faixa da versão para assinatura: sem o vermelho da prévia. */
const SIGNING_STYLE = `
.banner.signing { border-color: #1f3a8a; color: #1f3a8a; background: #f1f4fb; }
`;

const DEFINITIVE_STYLE = `
.front { break-after: page; page-break-after: always; }
.toc-list { list-style: none; padding-left: 0; }
.toc-list li { margin: 3px 0; border-bottom: 1px dotted #bbb; padding-bottom: 2px; display: flex; gap: 8px; }
.toc-list .pg { margin-left: auto; min-width: 18px; text-align: right; color: #334155; }
.toc-list li.sub { padding-left: 22px; font-size: 10px; }
.toc-list li.front-entry { color: #475569; }
.toc-list a { color: inherit; text-decoration: none; }
.toc-list .n { display: inline-block; min-width: 22px; color: #475569; }
.no-data { color: #475569; background: #f8fafc; border-left: 2px solid #94a3b8; padding: 3px 6px; margin: 4px 0; }
.no-risks { background: #f0fdf4; border-left: 2px solid #16a34a; padding: 4px 8px; margin: 4px 0; }
.risk-pending { background: #fff8e6; border-left: 2px solid #d97706; color: #5c3a06; padding: 4px 8px; margin: 4px 0; }
ul.status-details { margin: 2px 0 2px; font-size: 9.5px; }
section.doc ul.warn { font-size: 9px; }
table.annex-table tr.annex-cap th { background: #eef0f6; color: #334155; font-size: 8.5px; font-weight: 600; border-bottom: 1px solid #c7cbe0; }
.sign-place-center { margin-top: 10px; }
.sign-note { text-align: center; margin-top: 6px; }
section.ack-block { margin-top: 18px; }
table.inventory tr.pending td { background: #fff8e6; }
.retention { background: #f8fafc; padding: 3px 6px; }
table.revisions { font-size: 9.5px; }
table.revisions th.v { width: 70px; }
table.revisions tr.current td { background: #fff8e6; }
table.headcount { font-size: 9.5px; }
table.headcount th.ges { width: 22%; }
/* Total no fim da tabela, não repetido a cada página (o cabeçalho repete; o total, não). */
table.headcount tfoot, table.reconcile tfoot { display: table-row-group; }
table.headcount tfoot td { background: #f5f5f8; }
table.headcount tr.unclassified td { background: #fff8e6; color: #7c4a03; }
table.reconcile { font-size: 9.5px; }
table.reconcile th.date, table.reconcile td.date { width: 96px; }
.diverge { color: #7c4a03; font-size: 9px; }
table.grid th.ges { width: 24%; }
table.grid th.cat { width: 15%; }
table.grid th.ty { width: 18%; }
table.grid th.per { width: 15%; }
table.annual { font-size: 7.5px; table-layout: fixed; }
table.annual th, table.annual td { padding: 2px 2px; }
table.annual th.ac { width: 24%; }
table.annual th.re { width: 13%; }
table.annual th.m { width: 4.2%; text-align: center; font-size: 7px; }
table.annual th.st { width: 8%; }
table.annual td.m { text-align: center; }
table.annual td.m.on { background: #e0e7ff; font-weight: 700; }
table.annual td.span { color: #475569; font-style: italic; }
section.annexes { break-before: page; page-break-before: always; }
section.annex { margin: 8px 0 14px; border-top: 2px solid #5b63f5; padding-top: 4px; }
h3.annex-title { font-size: 11.5px; }
.annex-head { break-inside: avoid; page-break-inside: avoid; break-after: avoid; page-break-after: avoid; }
table.annual thead th { font-size: 7.5px; }
.signature.ack { margin-top: 24px; }
section.doc.sign-block { break-inside: avoid; page-break-inside: avoid; }
`;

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
  if (
    options.variant === "signing" &&
    (options.scheduleOnly || !isDefinitivePcmso(content))
  )
    throw new Error(
      "Versão para assinatura só existe no leiaute definitivo do PCMSO (v7+).",
    );
  if (options.scheduleOnly) return scheduleOnlyHtml(content, options, logo);
  if (isDefinitivePcmso(content)) return definitiveHtml(content, options, logo);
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
    <tr><td class="k">${companyRegistration(company).label}</td><td>${companyRegistration(company).value}</td></tr>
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
<style>${STYLE}${isDefinitivePcmso(content) ? SCHEDULE_V7_STYLE : ""}</style></head><body>
<div class="watermark" aria-hidden="true">PRÉVIA</div>
<div class="content">
<div class="banner" role="note">${escapeHtml(PCMSO_PDF_PREVIEW_BANNER)}</div>
<div class="schedule-head">
  ${logo ? `<img src="${logo}" alt="Logo da empresa" style="max-height:12mm;max-width:40mm;object-fit:contain">` : ""}
  <h1>Cronograma nominal de exames — PCMSO</h1>
  <p><strong>${text(company.razaoSocial)}</strong> · ${companyRegistration(company).label} ${companyRegistration(company).value}</p>
  <p>Médico responsável: ${text(coordinator?.name)} · ${registration(coordinator)} · ciclo de planejamento ${formatDateBr(
    cycle?.start ?? null,
  )} a ${formatDateBr(cycle?.end ?? null)} · prévia v${options.version}</p>
</div>
<section class="doc schedule-only" id="cronograma">${(isDefinitivePcmso(content) ? definitiveScheduleSection(content) : scheduleSection(content)) || `<p class="muted">Esta prévia não tem cronograma nominal (versão do esquema anterior à 5).</p>`}</section>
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
  options: Pick<PcmsoPdfOptions, "version" | "variant">,
): string {
  const words = vocabulary(options);
  if (words.signing && !isDefinitivePcmso(content))
    throw new Error(
      "Versão para assinatura só existe no leiaute definitivo do PCMSO (v7+).",
    );
  // v7: a paginação está no cabeçalho; o rodapé fica com a faixa de prévia e a origem.
  const right = isDefinitivePcmso(content)
    ? words.origin
    : `Página <span class="pageNumber"></span> de <span class="totalPages"></span>`;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body { margin: 0; }
.footer { box-sizing: border-box; width: 100%; margin: 0; padding: 0 12mm; font-family: Arial, Helvetica, sans-serif; font-size: 8px; color: #555; }
.bar { display: flex; justify-content: space-between; gap: 8px; border-top: 1px solid #ccc; padding-top: 3px; }
.left { color: ${words.signing ? "#1f3a8a" : "#b42828"}; font-weight: 700; white-space: nowrap; }
.mid { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: center; }
.right { white-space: nowrap; }
</style></head><body>
<div class="footer"><div class="bar"><span class="left">${escapeHtml(
    words.signing ? PCMSO_PDF_SIGNING_FOOTER : PCMSO_PDF_PREVIEW_BANNER,
  )}</span><span class="mid">PCMSO · ${text(
    content.company?.razaoSocial,
    "",
  )} · ${words.short(options.version)}</span><span class="right">${right}</span></div></div>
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

/** Página do PCMSO definitivo (v7): A4, com o cabeçalho de identificação na margem superior. */
export const PCMSO_PDF_PAGE_DEFINITIVE = { ...PCMSO_PDF_PAGE, marginTop: "0.8" } as const;

/** Papel e margens conforme a versão do conteúdo arquivado (v1–v6 inalteradas). */
export function pcmsoPdfPage(content: ArchivedPcmsoContent) {
  return isDefinitivePcmso(content) ? PCMSO_PDF_PAGE_DEFINITIVE : PCMSO_PDF_PAGE;
}
