import { attentionSummary } from "@substrate/contracts/attention";

import { z } from "zod";

const attentionResponse = z.object({ success: z.literal(true), data: attentionSummary });

/**
 * The badge count from an attention response. A signed-out or blocked account clears the badge.
 * Any other failure returns null, so the badge keeps its last count.
 */
export async function badgeCount(response: Response) {
  if (response.status === 401 || response.status === 403) return 0;
  const parsed = attentionResponse.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data.data.count : null;
}

/** Shows the count on the installed app's icon. Browsers without the Badging API ignore it. */
export async function applyAppBadge(count: number) {
  if (!("setAppBadge" in navigator)) return;
  await (count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => {});
}
