/** Session routing stays stable; activity follows the message this work publishes or answers. */
export function activityThreadId(
  fallback: string | null,
  output: { threadId: string | null } | null | undefined,
  source: { threadId: string | null } | null | undefined,
) {
  if (output) return output.threadId;
  return source ? source.threadId : fallback;
}
