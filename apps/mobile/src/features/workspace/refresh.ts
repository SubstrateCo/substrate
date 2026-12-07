/** Timers wrap a delay above 2^31 - 1 ms to 0; a later read computes the rest of the wait. */
const longestWaitMs = 6 * 60 * 60_000;
/** Other workspaces' attention may change without a hint here; this repairs it. */
const otherWorkspacesMs = 10 * 60_000;

function capped(ms: number) {
  return Math.min(longestWaitMs, Math.max(1_000, ms));
}

/**
 * When the attention summary reads again without a hint: just after the next local day starts,
 * when work can become due without any change. While it counts other workspaces too, whose hints
 * this connection does not receive, it also reads every 10 minutes.
 */
export function attentionRefetchMs(
  now: Date,
  summary: { organizations: { organizationId: string }[] } | undefined,
  organizationId: string,
) {
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 0, 0, 0);
  const others = summary?.organizations.some((row) => row.organizationId !== organizationId);
  return capped(
    Math.min(tomorrow.getTime() - now.getTime() + 1_000, others ? otherWorkspacesMs : Infinity),
  );
}

/**
 * When Needs you reads again without a hint: a little after the server says a listed request
 * expires, or never when nothing does.
 */
export function needsYouRefetchMs(
  now: number,
  state: { data: { refreshInMs: number | null } | undefined; dataUpdatedAt: number },
): number | false {
  const due = state.data?.refreshInMs;
  if (due === undefined || due === null) return false;
  return capped(state.dataUpdatedAt + due + 1_000 - now);
}
