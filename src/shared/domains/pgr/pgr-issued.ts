import type {
  ApprovalReview,
  ApprovalReviewEvent,
  FinalIssue,
} from "@/shared/domains/pgr/document-approval";
import { isPgrEditLocked } from "@/shared/domains/pgr/pgr-lock";
import type { PgrSignatureState } from "@/shared/domains/pgr/pgr-signature";

export type PgrIssuedFacts = {
  signatureState: PgrSignatureState;
  publishedAt: Date | null;
  review: ApprovalReview<ApprovalReviewEvent>;
  finalIssues: readonly Pick<FinalIssue, "status">[];
};

export function isPgrIssued(facts: PgrIssuedFacts): boolean {
  return (
    isPgrEditLocked(facts) ||
    facts.review.decision?.kind === "approved" ||
    facts.finalIssues.some((issue) => issue.status !== "cancelled")
  );
}
