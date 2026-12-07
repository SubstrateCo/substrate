import { hiddenConversation } from "../hidden-records";
import type { ProposalTarget, RecordKind, RecordVerbKind } from "./proposal-target";

/** What a proposal preview shows for a record the owner cannot open. It never names it. */
export const hiddenRecordText: Record<RecordKind, string> = {
  conversation: hiddenConversation,
  thread: "A thread you can't open",
  project: "A project you can't open",
  task: "A task you can't open",
  message: "A message you can't open",
  person: "Someone you can't see",
  record: "A record you can't open",
  interaction: "An interaction you can't open",
};

export function replyActionLabel(target: Extract<ProposalTarget, { type: "reply" }>) {
  if (target.discussion) return "Post in a record's discussion";
  return target.thread ? "Reply in a thread" : "Post a message";
}

export const moveActionLabels = {
  thread: "Move messages into a thread",
  top_level: "Move messages out of their thread",
  new_thread: "Start a new thread with these messages; the earliest one starts it",
  channel: "Move these threads, with all their replies, to another channel",
};

export const recordVerbLabels: Record<RecordVerbKind, string> = {
  task: "Task",
  project: "Project",
  interaction: "Interaction",
  record: "Record",
};

export const deleteEffects = {
  task: "Permanently deletes these tasks and their subtasks.",
  project: "Permanently deletes these projects and all their tasks.",
  contact_interaction: "Permanently deletes these interactions.",
  file: "Permanently deletes these saved files. Copies attached elsewhere remain.",
  file_folder: "Permanently deletes these empty folders.",
  table: "Permanently deletes these tables and all their rows.",
  interface: "Permanently deletes these interfaces and all their versions.",
};

export const archiveActionLabels: Record<RecordVerbKind, string> = {
  task: "Archive a record",
  project: "Archive a project and make its tasks read-only",
  interaction: "Archive a record",
  record: "Archive a record",
};

export const restoreActionLabels: Record<RecordVerbKind, string> = {
  task: "Restore a record",
  project: "Restore an archived project",
  interaction: "Restore a record",
  record: "Restore a record",
};
