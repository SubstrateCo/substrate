import type { RealtimeEvent } from "@substrate/contracts/realtime";

import { queryKeys } from "../keys";
import { invalidateTargets } from "../targets";
import { expectInvalidates } from "../test-support";
import { changePolicy } from "./domain-policy";
import { testChange } from "./test-support";
import { test } from "bun:test";

type Change = Extract<RealtimeEvent, { type: "change" }>;

const changes: Omit<Change, "version" | "type" | "id" | "organizationId">[] = [
  { domain: "inbox-zero" },
  { domain: "tasks" },
  { domain: "tasks", projectId: "project", taskIds: ["task"], taskAspects: ["status"] },
  { domain: "records", entityType: "task", entityId: "task", aspects: ["detail"] },
  { domain: "records", entityType: "project", entityId: "project", aspects: ["detail"] },
  { domain: "records", availabilityObject: "task", projectId: "project" },
  { domain: "messaging", conversationId: "channel", scope: "messages", threadId: null },
  { domain: "messaging", conversationId: "channel", scope: "members" },
  { domain: "messaging", conversationId: "channel", scope: "removed" },
  {
    domain: "messaging",
    conversationId: "channel",
    scope: "settles",
    messageId: "root",
    threadId: null,
  },
  {
    domain: "messaging",
    conversationId: "channel",
    scope: "edits",
    messageId: "root",
    threadId: null,
  },
];

for (const detail of changes)
  test(`${detail.domain}/${detail.scope ?? detail.entityType ?? "change"} refreshes only this workspace's inbox`, () => {
    const event = testChange(detail);
    return expectInvalidates(
      (client) => invalidateTargets(client, changePolicy(event).targets(event, "user")),
      [queryKeys.inboxZero("org")],
      [queryKeys.inboxZero("other")],
    );
  });

for (const scope of ["read", "reactions", "sidebar", "agent-presence"] as const)
  test(`messaging/${scope} does not refresh the inbox`, () => {
    const event = testChange({ domain: "messaging", conversationId: "channel", scope });
    return expectInvalidates(
      (client) => invalidateTargets(client, changePolicy(event).targets(event, "user")),
      [],
      [queryKeys.inboxZero("org")],
    );
  });

for (const scope of ["messages", "edits", "settles"] as const)
  test(`messaging/${scope} on a reply does not refresh the inbox`, () => {
    const event = testChange({
      domain: "messaging",
      conversationId: "channel",
      scope,
      threadId: "root",
      messageId: "reply",
    });
    return expectInvalidates(
      (client) => invalidateTargets(client, changePolicy(event).targets(event, "user")),
      [],
      [queryKeys.inboxZero("org")],
    );
  });

for (const scope of ["invitations", "feature-flags"] as const)
  test(`organization/${scope} does not refresh the inbox`, () => {
    const event = testChange({ domain: "organization", scope });
    return expectInvalidates(
      (client) => invalidateTargets(client, changePolicy(event).targets(event, "user")),
      [],
      [queryKeys.inboxZero("org")],
    );
  });
