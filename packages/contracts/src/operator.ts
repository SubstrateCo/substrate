import type { BillingState, SubscriptionStatus } from "./billing/billing";
import { billingNoteMaxLength } from "./billing/billing";
import { z } from "zod";

export const operatorLookupInput = z.object({ query: z.string().trim().min(1).max(200) });
export const operatorWorkspaceInput = z.object({ organizationId: z.string().min(1).max(200) });
export type OperatorBillingAction = "comp" | "uncomp";
export const operatorCompInput = z
  .object({
    expectedUserId: z.string().trim().min(1).max(200),
    until: z.iso.datetime({ offset: true }).nullable(),
    note: z.string().trim().min(1).max(billingNoteMaxLength),
  })
  .strict();
export const operatorUncompInput = z
  .object({
    expectedUserId: z.string().trim().min(1).max(200),
    note: z.string().trim().min(1).max(billingNoteMaxLength),
  })
  .strict();
export interface OperatorIdentity {
  user: { id: string; name: string; email: string };
  role: "operator";
  twoFactorEnabled: boolean;
  mfaVerified: boolean;
}
export interface OperatorWorkspace {
  id: string;
  name: string;
  slug: string;
}
export interface OperatorBilling {
  complimentary: boolean;
  state: BillingState;
  trialEndsAt: string | null;
  complimentaryUntil: string | null;
  complimentaryNote: string | null;
  lockedAt: string | null;
  deletionDueAt: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  currentPeriodEnd: string | null;
  everPaid: boolean;
  seats: number;
}
export interface OperatorOrganizationDetail {
  organization: OperatorWorkspace;
  billing: OperatorBilling;
  history: {
    id: string;
    operatorEmail: string;
    action: OperatorBillingAction;
    reason: string;
    createdAt: string;
  }[];
}
