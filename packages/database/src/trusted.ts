import type { Database } from "./core/executor";
import * as storage from "./core/storage/repository";
import { attachmentReferences } from "./features/files/repository";
import { sharesConversation } from "./features/messaging/access";

export { createDatabase } from "./client";
export { measureDatabaseWork, type DatabaseMeasurement } from "./measurement";
export type { Database, DatabaseExecutor, Transaction } from "./core/executor";
export * from "./core/actors/provisioning/provisioning";
export { registerDevice, touchDevice } from "./core/devices/repository";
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
  claimPushes,
  finishPush,
  forgetPushSubscription,
  loadPushDelivery,
  type ClaimedPush,
  type PushDelivery,
} from "./features/notifications/push/push";
export { queueAgentPushes } from "./features/notifications/push/agent-pushes";
export { sweepAgentLeases } from "./features/agent-work/host/leases/sweep";
export { fireRoutines } from "./features/agent-work/routines/scheduler";
export { fireReviews } from "./features/agent-work/subscriptions/review/review";
export { migrateDatabase } from "./migrations";
export {
  sweepMeetingState,
  meetingCleanupWork,
  claimMeetingCleanup,
  finishMeetingCleanup,
  meetingTurnCleanupWork,
  finishMeetingTurnCleanup,
} from "./features/meetings/repository";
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
