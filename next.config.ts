import type { NextConfig } from "next";

const allowedOrigins = (process.env.APP_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const CLERK_HOSTS = [
  "https://*.clerk.com",
  "https://*.clerk.accounts.dev",
  "https://*.clerk.services",
  "https://img.clerk.com",
  "https://clerk-telemetry.com",
];

// Bot-protection do Clerk (sign-up/sign-in) roda o desafio via Cloudflare Turnstile,
// que carrega script + iframe de challenges.cloudflare.com. Sem isso na CSP, o
// desafio falha silenciosamente e o Clerk devolve "falhas nas validações de
// seguranca" no cadastro (reproduzido em qualquer ambiente, nao so producao).
const TURNSTILE_HOST = "https://challenges.cloudflare.com";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${CLERK_HOSTS.join(" ")} ${TURNSTILE_HOST}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${CLERK_HOSTS.join(" ")}`,
  "font-src 'self' data:",
  `connect-src 'self' ${CLERK_HOSTS.join(" ")} ${TURNSTILE_HOST}`,
  `frame-src 'self' ${CLERK_HOSTS.join(" ")} ${TURNSTILE_HOST}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const baseSecurityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
];

const noStoreHeaders = [
  { key: "Cache-Control", value: "no-store, no-cache, must-revalidate, private" },
  { key: "Pragma", value: "no-cache" },
  { key: "Expires", value: "0" },
];

const PGR_DOCX_TEMPLATE_TRACE = "./templates/pgr/pgr-template.docx";

const S2220_TRACE = [
  "./src/shared/domains/esocial/xsd/**/*.xsd",
  "./node_modules/xmllint-wasm/**/*",
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // `@mastra/core` é Node puro (execa, ws, croner) e quebra se o bundler tentar
  // empacotá-lo; roda só no servidor, nos agentes de IA.
  // `xmllint-wasm` (validação do S-2220 no XSD) sobe um worker pelo caminho do próprio pacote
  // (`__dirname`): empacotado, o caminho quebraria.
  serverExternalPackages: ["zod", "@mastra/core", "xmllint-wasm"],
  // O PGR em DOCX lê o template do disco (`fs.readFile`), que o trace não enxerga. O hash do
  // template entra na versão do PGR (`pgrDocxTemplateSha256`), lida pela aprovação, pela
  // assinatura, pela emissão conferida e pela Trilha: páginas (`/pgr/[id]`, `/pgr/[id]/reviews`,
  // `/getting-started`, `/companies/[id]`) e rotas REST. Por isso o template vai para todas as
  // rotas (`/*`, ~124 KiB): só na rota `/docx`, a página do PGR não achava o arquivo e o editor
  // mostrava "Não foi possível verificar a aprovação", sem assinatura nem emissão (NOB-110).
  // O S-2220 lê os XSD oficiais do disco e o worker/WASM do xmllint pelo caminho (NOB-140).
  outputFileTracingIncludes: {
    "/*": [PGR_DOCX_TEMPLATE_TRACE],
    "/api/v1/health-exams/\\[id\\]/signed-asos/\\[signedId\\]/s2220": S2220_TRACE,
    "/health-exams/\\[id\\]/aso": S2220_TRACE,
  },
  experimental: {
    authInterrupts: true,
    // GED upload: teto de ARQUIVO do módulo é 25 MiB (`MAX_FILE_BYTES` em
    // `domains/documents/files.ts`, validado por `validateFile` contra `file.size`
    // exato). `bodySizeLimit`/`proxyClientMaxBodySize` abaixo medem o CORPO
    // multipart inteiro (arquivo + boundaries + demais campos do form), que é
    // sempre um pouco maior que o arquivo puro — por isso levam uma folga de 2MiB
    // acima do teto de 25MiB da app: sem essa folga, um arquivo de EXATAMENTE
    // 25MiB era barrado pelo transporte antes de chegar em `validateFile`, que é
    // quem deveria decidir (e devolver o 422 amigável de verdade). Arquivos bem
    // maiores (> 27mb de corpo) continuam sendo barrados antes da Server Action —
    // esse caminho é tratado como erro amigável na UI do formulário, não como
    // crash (ver `document-upload-form.tsx`/`new-version-modal.tsx`).
    serverActions: {
      allowedOrigins: allowedOrigins.length > 0 ? allowedOrigins : undefined,
      bodySizeLimit: "27mb",
    },
    // Toda request passa por src/proxy.ts (middleware) ANTES da Server Action —
    // o Next clona o corpo nesse ponto com um teto PRÓPRIO (`DEFAULT_BODY_CLONE_SIZE_LIMIT`,
    // 10MB, independente de `serverActions.bodySizeLimit`). Sem isto, upload de
    // GED entre 10MB e 25MB era bloqueado no proxy antes de chegar à Server Action
    // (bug de QA). Precisa acompanhar `serverActions.bodySizeLimit` (mesma folga
    // de multipart acima).
    proxyClientMaxBodySize: "27mb",
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: baseSecurityHeaders,
      },
      {
        source: "/api/:path*",
        headers: noStoreHeaders,
      },
      {
        source: "/dashboard/:path*",
        headers: noStoreHeaders,
      },
      {
        source: "/sign-in/:path*",
        headers: noStoreHeaders,
      },
      {
        source: "/sign-up/:path*",
        headers: noStoreHeaders,
      },
    ];
  },
};

export default nextConfig;
