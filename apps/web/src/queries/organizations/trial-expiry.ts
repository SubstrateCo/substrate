import type { BillingNotice } from "@substrate/contracts/billing";

/** Time until a trial must be checked again, counted from the server clock at receipt. */
export function trialExpiryDelay(
  notice: BillingNotice | null | undefined,
  receivedAt: number,
  now = Date.now(),
) {
  if (notice?.state !== "trial" || !notice.trialEndsAt) return null;
  return Math.max(
    0,
    Date.parse(notice.trialEndsAt) - Date.parse(notice.serverNow) - (now - receivedAt),
  );
}
