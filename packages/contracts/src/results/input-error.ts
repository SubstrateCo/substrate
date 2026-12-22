import type { ZodError } from "zod";

/** Only fixed field names and built-in string constraints are safe to publish. */
export function inputErrorMessage(error: ZodError, fields: readonly string[]): string {
  for (const issue of error.issues) {
    const field = fields.find((name) => issue.path.length === 1 && issue.path[0] === name);
    if (!field) continue;
    if (issue.code === "invalid_type" && issue.expected === "string")
      return `Invalid ${field}: expected a string.`;
    if (
      (issue.code === "too_small" || issue.code === "too_big") &&
      issue.origin === "string" &&
      issue.inclusive
    ) {
      const limit = issue.code === "too_small" ? issue.minimum : issue.maximum;
      if (!Number.isSafeInteger(limit) || limit < 0) continue;
      const bound = issue.code === "too_small" ? "at least" : "at most";
      return `Invalid ${field}: use ${bound} ${limit} character${limit === 1 ? "" : "s"}.`;
    }
  }
  return "Invalid request input.";
}
