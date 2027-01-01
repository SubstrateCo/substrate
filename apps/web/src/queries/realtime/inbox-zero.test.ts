import { defaultInboxConfig, type InboxPage } from "@substrate/contracts/inbox-zero";
import type { RealtimeEvent } from "@substrate/contracts/realtime";

import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { invalidateTargets } from "../targets";
import { expectInvalidates } from "../test-support";
import { changePolicy } from "./domain-policy";
import { testChange } from "./test-support";
import { expect, test } from "bun:test";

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

function inboxZeroData(sources: InboxPage["config"]["sources"]) {
  const page: InboxPage = {
    config: { ...defaultInboxConfig, sources },
    total: 0,
    counts: {},
    items: [],
    nextCursor: null,
  };
  return { pages: [page], pageParams: [undefined] };
}

for (const scope of ["messages", "edits", "settles", "members", "removed"] as const)
  test(`loaded Inbox Zero refreshes on messaging/${scope} only for enabled channel sources`, async () => {
    const watched = "00000000-0000-4000-8000-000000000001";
    const disabled = "00000000-0000-4000-8000-000000000002";
    const unrelated = "00000000-0000-4000-8000-000000000003";
    const key = queryKeys.inboxZero("org");
    const sources: InboxPage["config"]["sources"] = [
      ...defaultInboxConfig.sources,
      {
        id: "10000000-0000-4000-8000-000000000001",
        name: "Watched",
        kind: "channel",
        conversationId: watched,
        enabled: true,
      },
      {
        id: "10000000-0000-4000-8000-000000000002",
        name: "Paused",
        kind: "channel",
        conversationId: disabled,
        enabled: false,
      },
    ];
    for (const [conversationId, expected] of [
      [watched, true],
      [disabled, false],
      [unrelated, false],
    ] as const) {
      const client = new QueryClient();
      client.setQueryData(key, inboxZeroData(sources));
      try {
        const detail: Omit<Change, "version" | "type" | "id" | "organizationId"> = {
          domain: "messaging",
          conversationId,
          scope,
        };
        if (scope === "messages" || scope === "edits" || scope === "settles") {
          detail.messageId = "root";
          detail.threadId = null;
        }
        const event = testChange(detail);
        await invalidateTargets(client, changePolicy(event).targets(event, "user"));
        expect(client.getQueryState(key)?.isInvalidated).toBe(expected);
      } finally {
        client.clear();
      }
    }
  });
