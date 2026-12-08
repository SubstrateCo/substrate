import type { BillingNotice } from "@substrate/contracts/billing";

const setupKey = (organizationId: string) => `substrate:billing-setup:${organizationId}`;

/**
 * Asks the workspace to open billing setup once, when it first loads. The creator of an
 * organization sets this right after creating it; the request lives only in this window.
 */
export function requestBillingSetup(storage: Pick<Storage, "setItem">, organizationId: string) {
  storage.setItem(setupKey(organizationId), "1");
}

/**
 * Takes a pending billing setup request once the workspace's billing is known. True only for the
 * owner of a workspace in its trial whose billing is not set up yet; the request is gone either
 * way, so a closed or abandoned Checkout never opens again on its own.
 */
export function takeBillingSetup(
  storage: Pick<Storage, "getItem" | "removeItem">,
  organizationId: string,
  notice: BillingNotice | null | undefined,
  owner: boolean,
) {
  if (!notice || !storage.getItem(setupKey(organizationId))) return false;
  storage.removeItem(setupKey(organizationId));
  return owner && notice.state === "trial" && !notice.billingSetUp;
}

/** The owner's billing action in the workspace banner. */
export function billingActionLabel(notice: Pick<BillingNotice, "state" | "billingSetUp">) {
  if (notice.state === "past_due") return "Update payment method";
  return notice.billingSetUp ? "Add payment method" : "Set up billing";
}
