/** Session routing stays stable; activity follows the message this work publishes or answers. */
export function activityThreadId(
  fallback: string | null,
  output: { threadId: string | null } | null,
  source: { threadId: string | null } | null,
) {
  if (output) return output.threadId;
  return source ? source.threadId : fallback;
}
