import { groupAsoRisks, type AsoRiskGroup } from "./aso";
import { SPECIFIC_ACTIVITY_REFERENCE } from "./specific-aptitudes";

/**
 * HTML do PDF da PRÉVIA do ASO (NOB-110), montado só a partir do conteúdo ARQUIVADO da prévia
 * (imutável, com SHA-256). Puro: sem rede, sem banco; o logo chega pronto como data URI (ou não
 * chega). Aceita prévias v1–v6 (v6: CNPJ ou CAEPF): campos novos são opcionais e os ausentes são omitidos, nunca
 * inventados (prévia v1–v4 sai byte a byte igual: a seção da v5 só existe com aptidão registrada). Nada clínico entra aqui (resultado, diagnóstico, CID, questionário): o conteúdo
 * arquivado já não tem esses dados, e o template não lê os avisos da conferência.
 *
 * Duas variantes do MESMO conteúdo arquivado (mesmo SHA-256 do conteúdo; os bytes do PDF diferem,
 * então cada arquivo tem o próprio hash):
 * - `preview` (padrão, HTML byte a byte igual ao de antes): faixa e marca d'água "PRÉVIA". Rascunho
 *   para conferência; nunca é o documento a assinar.
 * - `signing` (NOB-110, P1-01): versão conferida e congelada, preparada para a assinatura do médico
 *   examinador. Sem "PRÉVIA" e sem "sem validade"; aviso próprio de que o documento só vale depois de
 *   assinado. Não se declara assinado nem válido. Só é emitida pelo núcleo depois dos mesmos gates do
 *   registro do ASO assinado (`renderAsoSigningPdf`, `aso-pdf-core`).
 * Linhas de assinatura em branco nas duas. Nunca imprime assinatura ou imagem de assinatura.
 */

/**
 * Lados do rodapé de assinaturas. Decisão editorial reversível (questionário 2026, P1). Página 1
 * do questionário indica o inverso; não é aprovação médica. Para inverter, troque os valores.
 */
export const ASO_FOOTER_LAYOUT = {
  left: "coordinator_and_worker",
  right: "examiner",
} as const satisfies Record<"left" | "right", AsoFooterBlock>;

export type AsoFooterBlock = "coordinator_and_worker" | "examiner";

export const ASO_PDF_PREVIEW_BANNER = "PRÉVIA — sem validade como ASO assinado";

/** Aviso da versão para assinatura (estado 2): não é prévia, não está assinada. */
export const ASO_PDF_SIGNING_NOTICE =
  "VERSÃO PARA ASSINATURA — este ASO só tem validade depois de assinado pelo médico examinador";

export type AsoPdfVariant = "preview" | "signing";

/** Conteúdo arquivado como lido do banco (qualquer versão do esquema, 1 a 6). */
export type ArchivedAsoContent = {
  schemaVersion?: number;
  notice?: string;
  examType?: { code?: string; label?: string };
  company?: {
    razaoSocial?: string;
    /** v1–v5: só o CNPJ. */
    cnpj?: string;
    /** v6 (F6c1): tipo e número da inscrição escolhida (CNPJ ou CAEPF). */
    registrationType?: string;
    registration?: string;
    logo?: { path?: string } | null;
  };
  employee?: { fullName?: string; cpf?: string; jobRole?: string };
  risks?: { description?: string; agentType?: string }[];
  riskGroups?: AsoRiskGroup[];
  risksAbsence?: {
    statement?: string;
    source?: { title?: string; version?: string };
    declaredBy?: string | null;
    declaredAt?: string;
  } | null;
  procedures?: {
    clinical?: {
      performedAt?: string;
      modality?: string | null;
      modalityLabel?: string | null;
    };
    complementary?: {
      procedureCode?: string;
      description?: string;
      performedAt?: string;
      origin?: "this_exam" | "previous_exam";
    }[];
  };
  conclusion?: { result?: string; label?: string; source?: string; basis?: string };
  /** v5 (NR-7 7.5.19.2): aptidões para atividades específicas registradas pelo examinador. */
  specificAptitudes?: {
    activityCode?: string;
    label?: string;
    result?: string;
    resultLabel?: string;
    reference?: string;
  }[];
  coordinator?: { name?: string; registration?: string; rqe?: string | null } | null;
  examiner?: {
    name?: string;
    registration?: string;
    rqe?: string | null;
    examDate?: string;
  };
};

export type AsoPdfOptions = {
  /** Logo da empresa como data URI, lido ao imprimir; `null` = sem logo. */
  logoDataUrl?: string | null;
  version: number;
  contentSha256: string;
  /** Instante (ISO) em que a prévia foi arquivada. */
  generatedAt: string;
  /** Padrão `preview` (HTML idêntico ao de antes da variante). */
  variant?: AsoPdfVariant;
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function text(value: string | null | undefined, fallback = "—"): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? escapeHtml(trimmed) : fallback;
}

/** AAAA-MM-DD (ou instante ISO) → dd/mm/aaaa, no calendário de São Paulo para instantes. */
export function formatDateBr(value: string | null | undefined): string {
  if (!value) return "—";
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (plain) return `${plain[3]}/${plain[2]}/${plain[1]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return escapeHtml(value);
  return date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function formatCnpj(value: string | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length !== 14) return text(value);
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

/**
 * Inscrição da empresa por versão (R5): v1–v5 imprimem "CNPJ" e o `cnpj` exatamente como antes
 * (mesmo PDF); v6 imprime o rótulo do tipo escolhido. O CAEPF sai só com os dígitos (máscara a
 * conferir).
 */
function companyRegistration(company: NonNullable<ArchivedAsoContent["company"]>): {
  label: string;
  value: string;
} {
  if (company.registrationType === "caepf")
    return { label: "CAEPF", value: text(company.registration?.replace(/\D/g, "")) };
  if (company.registrationType === "cnpj")
    return { label: "CNPJ", value: formatCnpj(company.registration) };
  return { label: "CNPJ", value: formatCnpj(company.cnpj) };
}

function formatCpf(value: string | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length !== 11) return text(value);
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

/** Data URI só de imagem raster comum; qualquer outra coisa é descartada (sem logo). */
export function safeLogo(dataUrl: string | null | undefined): string | null {
  if (!dataUrl) return null;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)
    ? dataUrl
    : null;
}

function professional(p: { name?: string; registration?: string; rqe?: string | null }) {
  const lines = [`<strong>${text(p.name)}</strong>`, text(p.registration)];
  if (p.rqe?.trim()) lines.push(`RQE ${escapeHtml(p.rqe.trim())}`);
  return lines.join("<br>");
}

function riskGroupsOf(content: ArchivedAsoContent): AsoRiskGroup[] {
  if (Array.isArray(content.riskGroups)) return content.riskGroups;
  // v1–v3: só a lista plana; o agrupamento é o mesmo da v4 (só apresentação).
  return groupAsoRisks(
    (content.risks ?? []).map((r) => ({
      description: r.description ?? "",
      agentType: r.agentType ?? "",
    })),
  );
}

function risksSection(content: ArchivedAsoContent): string {
  const groups = riskGroupsOf(content).filter((g) => g.risks.length);
  if (groups.length)
    return `<table class="grid risks"><tbody>${groups
      .map(
        (g) =>
          `<tr><th scope="row">${text(g.label)}</th><td>${g.risks
            .map((r) => text(r.description))
            .join("; ")}</td></tr>`,
      )
      .join("")}</tbody></table>`;
  const absence = content.risksAbsence;
  if (absence)
    return `<p>${text(absence.statement)}</p><p class="small muted">Fonte: ${text(
      absence.source?.title,
    )} — ${text(absence.source?.version)}${
      absence.declaredBy ? ` · declarada por ${text(absence.declaredBy)}` : ""
    }${absence.declaredAt ? ` em ${formatDateBr(absence.declaredAt)}` : ""}.</p>`;
  return `<p class="muted">Nenhum risco registrado na prévia.</p>`;
}

function examsSection(content: ArchivedAsoContent): string {
  const clinical = content.procedures?.clinical;
  const modality = clinical?.modalityLabel ? ` (${text(clinical.modalityLabel)})` : "";
  const rows = [
    `<tr><td>Exame clínico${modality}</td><td class="date">${formatDateBr(clinical?.performedAt)}</td></tr>`,
    ...(content.procedures?.complementary ?? []).map(
      (p) =>
        `<tr><td>${text(p.procedureCode, "")} ${text(p.description)}${
          p.origin === "previous_exam"
            ? ` <span class="small muted">(realizado em exame anterior nesta empresa)</span>`
            : ""
        }</td><td class="date">${formatDateBr(p.performedAt)}</td></tr>`,
    ),
  ];
  return `<table class="grid"><thead><tr><th>Exame</th><th class="date">Data</th></tr></thead><tbody>${rows.join(
    "",
  )}</tbody></table>`;
}

function conclusionSection(content: ArchivedAsoContent): string {
  const c = content.conclusion;
  const fromRecord = c?.source !== "examiner_account";
  return `<p class="conclusion">${text(c?.label)}</p>${
    fromRecord && c?.basis ? `<p class="small muted">${text(c.basis)}</p>` : ""
  }`;
}

/**
 * "Aptidões específicas" (v5, NR-7 7.5.19.2): só com aptidão registrada; sem nenhuma (e em toda
 * prévia v1–v4) a seção não existe e o HTML não muda.
 */
function specificAptitudesSection(content: ArchivedAsoContent): string {
  const lines = Array.isArray(content.specificAptitudes) ? content.specificAptitudes : [];
  if (!lines.length) return "";
  return `
<section><h2>Aptidões específicas (${escapeHtml(SPECIFIC_ACTIVITY_REFERENCE)})</h2>
<table class="grid"><thead><tr><th>Atividade</th><th>Aptidão</th><th>Referência</th></tr></thead><tbody>${lines
    .map(
      (l) =>
        `<tr><td>${text(l.label)}</td><td><strong>${text(l.resultLabel)}</strong></td><td>${text(l.reference)}</td></tr>`,
    )
    .join("")}</tbody></table></section>`;
}

function footerBlock(block: AsoFooterBlock, content: ArchivedAsoContent): string {
  if (block === "examiner") {
    const examiner = content.examiner ?? {};
    return `<div class="sign-block examiner">
      <p>Data do exame: <strong>${formatDateBr(examiner.examDate ?? content.procedures?.clinical?.performedAt)}</strong></p>
      <p class="label">Médico examinador</p>
      <p>${professional(examiner)}</p>
      <div class="line"></div>
      <p class="caption">Assinatura do médico examinador</p>
    </div>`;
  }
  const coordinator = content.coordinator;
  return `<div class="sign-block coordinator">
      <p class="label">Médico responsável pelo PCMSO</p>
      <p>${coordinator ? professional(coordinator) : "Não designado na data do exame."}</p>
      <div class="worker">
        <p>Assinatura do trabalhador (recebi a 1ª via)</p>
        <div class="line"></div>
        <p>Data ____/____/________</p>
      </div>
    </div>`;
}

export function buildAsoPdfHtml(
  content: ArchivedAsoContent,
  options: AsoPdfOptions,
): string {
  const logo = safeLogo(options.logoDataUrl);
  const company = content.company ?? {};
  const registration = companyRegistration(company);
  const employee = content.employee ?? {};
  const coordinator = content.coordinator;
  const examiner = content.examiner ?? {};
  const examLabel = text(content.examType?.label, "Exame ocupacional");
  const signing = options.variant === "signing";
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>ASO ${examLabel} — ${signing ? "versão para assinatura" : "prévia"} v${options.version}</title>
<style>
@page { size: A4; margin: 14mm 14mm 14mm 14mm; }
* { box-sizing: border-box; }
body { font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; font-size: 10.5px; margin: 0; overflow-wrap: anywhere; word-break: normal; }
.watermark { position: fixed; top: 38%; left: 0; right: 0; text-align: center; font-size: 110px; font-weight: 700; color: rgba(180, 40, 40, 0.08); transform: rotate(-30deg); z-index: 0; pointer-events: none; }
.content { position: relative; z-index: 1; }
.banner { border: 2px solid #b42828; color: #b42828; background: #fff4f4; font-weight: 700; text-align: center; padding: 6px 8px; font-size: 12px; letter-spacing: 0.3px; margin-bottom: 10px; }
header.top { display: flex; align-items: center; gap: 14px; border-bottom: 2px solid #333; padding-bottom: 8px; }
header.top img { max-height: 56px; max-width: 160px; object-fit: contain; }
header.top .title { flex: 1; }
header.top h1 { font-size: 16px; margin: 0 0 2px; }
header.top .company { font-size: 11px; }
section { margin-top: 10px; page-break-inside: avoid; }
h2 { font-size: 11.5px; margin: 0 0 4px; padding: 3px 6px; background: #eef0f6; border-left: 3px solid #5b63f5; }
table.def { border-collapse: collapse; width: 100%; }
table.def td { padding: 3px 6px; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
table.def td.k { width: 120px; color: #555; font-weight: 600; }
table.grid { border-collapse: collapse; width: 100%; }
table.grid th, table.grid td { border: 1px solid #d0d0d0; padding: 3px 6px; text-align: left; vertical-align: top; }
table.grid thead th { background: #f5f5f8; }
table.grid tr { page-break-inside: avoid; }
table.risks th { width: 170px; background: #f5f5f8; }
td.date, th.date { width: 90px; white-space: nowrap; }
.conclusion { font-size: 13px; font-weight: 700; margin: 2px 0; }
.small { font-size: 9px; }
.muted { color: #666; }
p { margin: 2px 0; }
footer.signatures { display: flex; gap: 18px; margin-top: 16px; page-break-inside: avoid; }
footer.signatures .side { flex: 1; border: 1px solid #ccc; border-radius: 4px; padding: 8px 10px; }
.sign-block .label { font-weight: 700; color: #444; margin-top: 2px; }
.sign-block .line { border-bottom: 1px solid #333; height: 30px; margin-top: 6px; }
.sign-block .caption { text-align: center; font-size: 9.5px; margin-top: 2px; }
.sign-block .worker { margin-top: 12px; padding-top: 6px; border-top: 1px dashed #bbb; }
.meta { margin-top: 10px; font-size: 8.5px; color: #777; }${
    signing
      ? `
.banner.signing { border-color: #1f3a8a; color: #1f3a8a; background: #f1f4fb; }`
      : ""
  }
</style></head><body>
${
  signing
    ? `<div class="content">
<div class="banner signing" role="note">${escapeHtml(ASO_PDF_SIGNING_NOTICE)}</div>`
    : `<div class="watermark" aria-hidden="true">PRÉVIA</div>
<div class="content">
<div class="banner" role="note">${escapeHtml(ASO_PDF_PREVIEW_BANNER)}</div>`
}
<header class="top">
  ${logo ? `<img src="${logo}" alt="Logo da empresa">` : ""}
  <div class="title">
    <h1>ASO — Atestado de Saúde Ocupacional · ${examLabel}</h1>
    <div class="company"><strong>${text(company.razaoSocial)}</strong> · ${registration.label} ${registration.value}</div>
  </div>
</header>
<section><h2>a) Empresa</h2>
<table class="def"><tbody>
<tr><td class="k">Razão social</td><td>${text(company.razaoSocial)}</td></tr>
<tr><td class="k">${registration.label}</td><td>${registration.value}</td></tr>
</tbody></table></section>
<section><h2>b) Trabalhador</h2>
<table class="def"><tbody>
<tr><td class="k">Nome</td><td>${text(employee.fullName)}</td></tr>
<tr><td class="k">CPF</td><td>${formatCpf(employee.cpf)}</td></tr>
<tr><td class="k">Função</td><td>${text(employee.jobRole)}</td></tr>
</tbody></table></section>
<section><h2>c) Riscos ocupacionais (PGR) com controle médico no PCMSO</h2>${risksSection(content)}</section>
<section><h2>d) Exames realizados</h2>${examsSection(content)}</section>
<section><h2>e) Conclusão</h2>${conclusionSection(content)}</section>${specificAptitudesSection(content)}
<section><h2>f) Médico responsável pelo PCMSO</h2>
<p>${coordinator ? professional(coordinator).replace(/<br>/g, " · ") : "Não designado na data do exame."}</p></section>
<section><h2>g) Médico examinador</h2>
<p>${professional(examiner).replace(/<br>/g, " · ")} · exame em ${formatDateBr(examiner.examDate)}</p>
<p class="small muted">${
    signing
      ? "Documento preparado para a assinatura do médico examinador: sem a assinatura dele, não tem validade."
      : "Assinatura pendente: esta prévia não foi assinada pelo médico examinador."
  }</p></section>
<footer class="signatures">
  <div class="side left">${footerBlock(ASO_FOOTER_LAYOUT.left, content)}</div>
  <div class="side right">${footerBlock(ASO_FOOTER_LAYOUT.right, content)}</div>
</footer>
<p class="meta">${
    signing
      ? `Versão ${options.version} para assinatura · conteúdo arquivado em ${formatDateBr(options.generatedAt)} · SHA-256 do conteúdo ${escapeHtml(options.contentSha256)} · ${escapeHtml(ASO_PDF_SIGNING_NOTICE)}.`
      : `Prévia versão ${options.version} · arquivada em ${formatDateBr(options.generatedAt)} · SHA-256 ${escapeHtml(options.contentSha256)} · ${escapeHtml(ASO_PDF_PREVIEW_BANNER)}.`
  }</p>
</div>
</body></html>`;
}
