"use client";

import { useState } from "react";

import { downloadErrorMessage } from "@/shared/domains/pgr/pgr-download-error";

import { Button } from "../../../_ui/button";

const FALLBACK_MESSAGE = "Não foi possível baixar a prévia em PDF.";
const CONNECTION_MESSAGE = "Falha de conexão ao baixar a prévia. Tente novamente.";

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function DownloadIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M7 10l5 5 5-5M12 15V3" />
    </svg>
  );
}

export function PgrPdfPreviewButton({ pgrId }: { pgrId: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setError(null);
    setPending(true);
    const response = await fetch(`/api/v1/pgr/${pgrId}/docx?format=pdf`).catch(
      () => null,
    );
    if (!response) {
      setPending(false);
      setError(CONNECTION_MESSAGE);
      return;
    }
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      setPending(false);
      setError(downloadErrorMessage(body, FALLBACK_MESSAGE));
      return;
    }
    const blob = await response.blob().catch(() => null);
    setPending(false);
    if (!blob) {
      setError(CONNECTION_MESSAGE);
      return;
    }
    const suggested = response.headers
      .get("Content-Disposition")
      ?.match(/filename="([^"]+)"/)?.[1];
    saveBlob(blob, suggested ?? "pgr-previa.pdf");
  }

  return (
    <>
      <Button
        label="Baixar prévia (PDF)"
        pendingLabel="Gerando PDF…"
        variant="secondary"
        pending={pending}
        onClick={download}
      >
        <DownloadIcon />
      </Button>
      {error ? (
        <p
          role="alert"
          className="order-last w-full rounded-2xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-xs font-semibold text-red-800"
        >
          {error}
        </p>
      ) : null}
    </>
  );
}
