/** Trust-and-safety constants shared by the server and the report dialog. */

export const REPORT_REASONS = [
  "Harassment or bullying",
  "Hate speech or symbols",
  "Spam or scam",
  "Sexual or violent content",
  "Impersonation",
  "Something else",
] as const;

export type TargetType = "review" | "comment" | "list" | "member";
export const TARGET_TYPES: TargetType[] = ["review", "comment", "list", "member"];

/** Reports are answered within this many hours (the PRD's moderation target). */
export const RESPONSE_HOURS = 24;
