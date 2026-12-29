import * as billing from "./core/billing/repository";
import * as stripeBilling from "./core/billing/stripe";
import { committedWrite } from "./core/effects";
import type { Database } from "./core/executor";
import * as storage from "./core/storage/repository";
import { attachmentReferences } from "./features/files/repository";
import { sharesConversation } from "./features/messaging/access";

export { createDatabase } from "./client";
export { initializeOrganizationApps } from "./core/apps/repository";
export {
  assertWorkspaceRuntimeReady,
  verifyWorkspaceRuntime,
} from "./features/workspace-schema/runtime-readiness";
export {
  readOperatorSession,
  verifyOperatorMfa,
  clearOperatorMfa,
} from "./core/authentication/operator";
export { changeOperatorBilling, readOperatorBillingAudit } from "./core/billing/operator";
export {
  operatorOrganizations,
  operatorOrganizationImpact,
  operatorUsers,
  operatorUser,
} from "./features/operator-admin/directory";
export { operatorBanImpact, banOperatorUser } from "./features/operator-admin/ban";
export {
  listFlags,
  flagMembers,
  flagDetail,
  organizationFlagValues,
} from "./core/feature-flags/reads";
export { changeFlag } from "./core/feature-flags/write";
export { resolveMessageAnalytics } from "./features/messaging/messages/analytics-read";
export { saveFreemailList, readFreemailList } from "./core/authentication/freemail";
export { measureDatabaseWork, type DatabaseMeasurement } from "./measurement";
export type { Database, DatabaseExecutor, Transaction } from "./core/executor";
export * from "./core/actors/provisioning/provisioning";
export {
  ensureOrganizationBilling,
  findOrganization,
  readOrganizationBilling,
  organizationsDueForDeletion,
} from "./core/billing/repository";
/** Operator actions on an organization's billing. Each hints the organization after commit. */
export const markComplimentary = committedWrite(billing.markComplimentary);
export const unmarkComplimentary = committedWrite(billing.unmarkComplimentary);
export {
  billedSeats,
  billingByStripeCustomer,
  stripeBillingWork,
  stripeCustomerDetails,
  type StripeBillingWork,
  type StripeSubscriptionFacts,
} from "./core/billing/stripe";
/** Stripe's billing facts for an organization. Each hints the organization when the row changes. */
export const storeStripeCustomer = committedWrite(stripeBilling.storeStripeCustomer);
export const storeStripeSubscription = committedWrite(stripeBilling.storeStripeSubscription);
export {
  claimDeletion,
  checkScheduledPurge,
  PurgeStopped,
  type ScheduledPurge,
  deletionSchedule,
  deletionStep,
  finalWarningLeadMs,
  lockNoticeDelayMs,
  organizationOwners,
  recordDeletionNotice,
  releaseDeletion,
  type DeletionRow,
  type DeletionStep,
} from "./core/billing/deletion";
export { registerDevice, touchDevice } from "./core/devices/repository";
export { createDevicePlatformRepository } from "./device-platform";
export { projectIconAccess } from "./features/files/project-icons";
export {
  claimOutbox,
  finishOutbox,
  outboxClaimLimit,
  recordOutbox,
  type OutboxBatch,
} from "./core/outbox/outbox";
export type { RealtimeChange } from "./core/outbox/schema";
export { pruneRecords } from "./maintenance";
export {
  endHeldViews,
  extendHeldViews,
  heldViewingSeconds,
  type HeldView,
} from "./features/messaging/read-state/held-views";
export {
  claimPushes,
  finishPush,
  forgetPushSubscription,
  loadPushDelivery,
  pushRetryDelayMs,
  type ClaimedPush,
  type PushDelivery,
} from "./features/notifications/push/push";
export { queueAgentPushes } from "./features/notifications/push/agent-pushes";
export { initializeNotificationPreviews } from "./features/notifications/preferences/preferences";
export {
  createPushDeliveryRepository,
  PushPersistenceError,
} from "./features/notifications/push/delivery-repository";
export {
  nextAgentSweepAt,
  sweepAgentLeases,
  sweepOfflineDevices,
} from "./features/agent-work/host/leases/sweep";
export { fireRoutines, nextRoutineFireAt } from "./features/agent-work/routines/scheduler";
export { fireReviews } from "./features/agent-work/subscriptions/review/review";
export {
  claimThreadReply,
  type AddressPacket,
} from "./features/agent-work/admission/messages/decision";
export { migrateDatabase } from "./migrations";
export {
  hasMeetingWork,
  sweepMeetingState,
  meetingCleanupWork,
  claimMeetingCleanup,
  claimRetiredMeetingCleanup,
  finishMeetingCleanup,
  meetingTurnCleanupWork,
  finishMeetingTurnCleanup,
} from "./features/meetings/repository";
export { endMeetingUsageSessions } from "./features/meetings/usage";
export {
  endOrganizationMeetings,
  purgeOrganization,
  type MeetingRelease,
  type OrganizationPurge,
} from "./features/organization-purge";
export {
  authorizedPresencePeople,
  readPresencePreferences,
  readPresenceAvailability,
  writePresencePreferences,
  type PresenceIdentity,
  type PresencePerson,
  type StoredPresencePreferences,
} from "./features/presence/repository";

export function createStorageRepository(db: Database, references = attachmentReferences) {
  return storage.createStorageRepository(db, references, (viewer, person) =>
    sharesConversation(db, viewer, person),
  );
}
