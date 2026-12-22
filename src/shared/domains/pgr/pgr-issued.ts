import type {
  ApprovalReview,
  ApprovalReviewEvent,
  FinalIssue,
} from "@/shared/domains/pgr/document-approval";
import type { PgrSignatureState } from "@/shared/domains/pgr/pgr-signature";

export type PgrIssuedFacts = {
  signatureState: PgrSignatureState;
  publishedAt: Date | string | null;
  review: ApprovalReview<ApprovalReviewEvent>;
  finalIssues: readonly Pick<FinalIssue, "status">[];
};

export function isPgrIssued(facts: PgrIssuedFacts): boolean {
  return (
    facts.signatureState === "signed" ||
    facts.publishedAt !== null ||
    facts.review.decision?.kind === "approved" ||
    facts.finalIssues.some((issue) => issue.status !== "cancelled")
  );
}
