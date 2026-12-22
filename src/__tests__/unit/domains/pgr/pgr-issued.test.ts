import {
  reduceApprovalReview,
  type ApprovalReviewEvent,
} from "@/shared/domains/pgr/document-approval";
import { isPgrIssued } from "@/shared/domains/pgr/pgr-issued";
import type { PgrSignatureState } from "@/shared/domains/pgr/pgr-signature";

type Kind = ApprovalReviewEvent["kind"];

function event(seq: number, kind: Kind, assignmentId: string | null = null) {
  return { id: `event-${seq}`, seq, kind, assignmentId };
}

const approvedEvents = [
  event(1, "required"),
  event(2, "assigned"),
  event(3, "approved", "event-2"),
];

function facts(patch: {
  signatureState?: PgrSignatureState;
  publishedAt?: Date | string | null;
  events?: ApprovalReviewEvent[];
  finalIssues?: { status: "current" | "superseded" | "cancelled" }[];
}) {
  return {
    signatureState: patch.signatureState ?? "none",
    publishedAt: patch.publishedAt ?? null,
    review: reduceApprovalReview(patch.events ?? []),
    finalIssues: patch.finalIssues ?? [],
  };
}

describe("isPgrIssued", () => {
  it("não conta o rascunho puro", () => {
    expect(isPgrIssued(facts({}))).toBe(false);
  });

  it("conta o PGR assinado", () => {
    expect(isPgrIssued(facts({ signatureState: "signed" }))).toBe(true);
  });

  it("não conta assinatura pendente, expirada ou cancelada", () => {
    expect(isPgrIssued(facts({ signatureState: "pending" }))).toBe(false);
    expect(isPgrIssued(facts({ signatureState: "expired" }))).toBe(false);
    expect(isPgrIssued(facts({ signatureState: "cancelled" }))).toBe(false);
  });

  it("conta o PGR publicado", () => {
    expect(isPgrIssued(facts({ publishedAt: new Date("2026-11-01") }))).toBe(true);
    expect(isPgrIssued(facts({ publishedAt: "2026-11-01T10:00:00Z" }))).toBe(true);
  });

  it("conta o parecer vigente aprovado", () => {
    expect(isPgrIssued(facts({ events: approvedEvents }))).toBe(true);
  });

  it("não conta o parecer pendente nem o rejeitado", () => {
    const awaiting = [event(1, "required"), event(2, "assigned")];
    const rejected = [...awaiting, event(3, "rejected", "event-2")];
    expect(isPgrIssued(facts({ events: awaiting }))).toBe(false);
    expect(isPgrIssued(facts({ events: rejected }))).toBe(false);
  });

  it("não conta o parecer aprovado e depois revogado", () => {
    const revoked = [...approvedEvents, event(4, "revoked", "event-2")];
    expect(isPgrIssued(facts({ events: revoked }))).toBe(false);
  });

  it("conta a emissão final vigente ou substituída", () => {
    expect(isPgrIssued(facts({ finalIssues: [{ status: "current" }] }))).toBe(true);
    expect(isPgrIssued(facts({ finalIssues: [{ status: "superseded" }] }))).toBe(true);
  });

  it("não conta a emissão final cancelada", () => {
    expect(isPgrIssued(facts({ finalIssues: [{ status: "cancelled" }] }))).toBe(false);
  });

  it("conta quando só uma das emissões foi cancelada", () => {
    const issues = [{ status: "cancelled" }, { status: "current" }] as const;
    expect(isPgrIssued(facts({ finalIssues: [...issues] }))).toBe(true);
  });
});
