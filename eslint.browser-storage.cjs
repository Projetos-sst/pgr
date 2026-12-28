/**
 * F8 · P10 (09-DESENHO §6, "Rascunhos" e "Dado clínico"): `localStorage` e
 * `sessionStorage` são proibidos no código da aplicação. Nada de rascunho de
 * formulário nem de dado clínico ou pessoal no navegador (D-13). Usos legítimos —
 * só preferências de interface e chaves de tipo, nunca conteúdo — entram na lista
 * abaixo, cada um com o motivo. Arquivo CommonJS para o teste unitário poder
 * carregar a mesma configuração que o `eslint.config.mjs` usa.
 */
const MESSAGE =
  "Sem localStorage/sessionStorage (F8 §6): nada de rascunho nem de dado clínico ou pessoal no navegador. Uso legítimo (preferência de interface) entra na allowlist de eslint.browser-storage.cjs com o motivo.";

/** Exceções justificadas (caminho relativo à raiz do repositório). */
const BROWSER_STORAGE_ALLOWLIST = [
  {
    file: "src/app/(protected)/dashboard/_components/customize-view-modal.tsx",
    reason:
      "Preferência de layout do painel (quais cartões aparecem); sem dado de negócio.",
  },
  {
    file: "src/app/(protected)/notifications/_components/use-read-notifications.ts",
    reason:
      'Estado "lido" das notificações (P9): guarda só as chaves de tipo (ex.: "trainings_expired"), nunca o conteúdo.',
  },
  {
    file: "src/app/(protected)/_ui/notifications-bell.tsx",
    reason: 'Lê as mesmas chaves de "lido" do item acima para o ponto do sino (P9).',
  },
  {
    file: "src/app/(protected)/_ui/ai-review.tsx",
    reason:
      'Flag "não mostrar de novo" do aviso de revisão da IA; booleano, sem conteúdo.',
  },
];

const restrictedGlobals = ["localStorage", "sessionStorage"].map((name) => ({
  name,
  message: MESSAGE,
}));

const restrictedProperties = ["window", "globalThis", "self"].flatMap((object) =>
  ["localStorage", "sessionStorage"].map((property) => ({
    object,
    property,
    message: MESSAGE,
  })),
);

/** Bloco de configuração (flat config) aplicado ao código da aplicação. */
function browserStorageConfig() {
  return {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      // Testes podem simular o storage (ex.: o "lido" das notificações).
      "src/**/__tests__/**",
      "src/**/*.test.{ts,tsx}",
      ...BROWSER_STORAGE_ALLOWLIST.map((entry) => entry.file),
    ],
    rules: {
      "no-restricted-globals": ["error", ...restrictedGlobals],
      "no-restricted-properties": ["error", ...restrictedProperties],
    },
  };
}

module.exports = { BROWSER_STORAGE_ALLOWLIST, browserStorageConfig };
