import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { queryKeys, type QueryScope } from "@/queries/keys";

type RecordDomain = "tasks" | "crm" | "contacts" | "interactions";

/** The record family a write changed, and the action that changed it. */
export type RecordWrite =
  | { family: "tasks"; action: string; fields?: readonly string[] }
  | { family: "crm" | "contacts" | "interactions"; action: string }
  /** A context link between two records: only their related groups change. */
  | { family: "links"; entityIds: readonly string[] }
  /** Work created from a message: the work's domain and that message's context. */
  | { family: "source"; domain: RecordDomain };

/** The domains whose views show a family's records, as the web invalidates after the same writes. */
const shownIn: Record<"tasks" | "crm" | "contacts" | "interactions", RecordDomain[]> = {
  tasks: ["tasks"],
  // Companies list their deals; deal properties name stages and owners.
  crm: ["crm", "contacts"],
  // Deals and interactions name their contacts and companies.
  contacts: ["contacts", "crm", "interactions"],
  // Contacts and companies show their interaction history and rollups.
  interactions: ["interactions", "contacts", "crm"],
};

/** Writes that change no record name or access, so message context and search stay. */
const quiet = new Set([
  "configureStages",
  "updateSettings",
  "transitionDeal",
  "assignOwner",
  "setProjectPicture",
  "addTaskLink",
  "removeTaskLink",
  "addIdentifier",
  "updateIdentifier",
  "removeIdentifier",
  "addUrl",
  "updateUrl",
  "removeUrl",
  "addAddress",
  "updateAddress",
  "removeAddress",
]);
/** Task fields that only the task views show. */
const quietTaskFields = new Set(["status", "priority", "assigneeActorEntityId", "dueDate"]);
/** Writes after which some readers may lose a record, so views that showed it are dropped. */
const removing = new Set([
  "deleteProject",
  "deleteTask",
  "moveTask",
  "deleteInteraction",
  "revoke",
]);

export type WriteTargets = {
  invalidate: QueryKey[];
  reset: QueryKey[];
  /** Follow-up lists under CRM records, which show tasks. */
  followUps: boolean;
};

/**
 * What a records write refreshes. Each family refreshes the domains that show its records, not the
 * whole workspace; a write that may rename a record or change who reads it also refreshes message
 * context and search, and a removal drops them.
 */
export function recordWriteTargets(scope: QueryScope, write: RecordWrite): WriteTargets {
  const messageContext = [...queryKeys.domain(scope, "messaging"), "context"];
  const search = queryKeys.domain(scope, "search");
  if (write.family === "links")
    return {
      invalidate: write.entityIds.map((id) => [...queryKeys.detail(scope, "crm", id), "related"]),
      reset: [],
      followUps: false,
    };
  if (write.family === "source")
    return {
      invalidate: [queryKeys.domain(scope, write.domain), messageContext],
      reset: [],
      followUps: write.domain === "tasks",
    };
  const domains = shownIn[write.family].map((domain) => queryKeys.domain(scope, domain));
  const fields = write.family === "tasks" ? write.fields : undefined;
  const silent =
    quiet.has(write.action) ||
    (write.action === "updateTask" && !!fields?.every((field) => quietTaskFields.has(field)));
  if (removing.has(write.action))
    return { invalidate: [], reset: [...domains, messageContext, search], followUps: true };
  return {
    invalidate: silent ? domains : [...domains, messageContext, search],
    reset: [],
    followUps: write.family === "tasks",
  };
}

const isFollowUps = (key: QueryKey) => key.at(-1) === "follow-ups";

/** Refreshes what a records write changed, for the writer. */
export function refreshRecordWrite(client: QueryClient, scope: QueryScope, write: RecordWrite) {
  const targets = recordWriteTargets(scope, write);
  const workspace = queryKeys.workspace(scope);
  return Promise.all([
    ...targets.invalidate.map((queryKey) => client.invalidateQueries({ queryKey })),
    ...targets.reset.map((queryKey) => client.resetQueries({ queryKey })),
    targets.followUps
      ? client.invalidateQueries({
          queryKey: workspace,
          predicate: ({ queryKey }) => isFollowUps(queryKey),
        })
      : undefined,
  ]);
}

/**
 * The whole workspace refresh that every records write used before scoped targets. Only the
 * messaging app's "link work" still uses it; prefer `refreshRecordWrite`.
 */
export function refreshRecords(client: QueryClient, scope: QueryScope, reset = false) {
  const queryKey = queryKeys.workspace(scope);
  return reset ? client.resetQueries({ queryKey }) : client.invalidateQueries({ queryKey });
}
