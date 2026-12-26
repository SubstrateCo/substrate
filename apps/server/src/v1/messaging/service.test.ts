import { createCommittedPublisher } from "../../shared/committed";
import { serviceResult } from "../../shared/service-result";
import { scopeFixture } from "../../test-support";
import { listConversationLinks, sendConversationMessage } from "./service";
import { expect, test } from "bun:test";

type SourcePage = Awaited<
  ReturnType<ReturnType<typeof scopeFixture>["repositories"]["messaging"]["listLinkSources"]>
>;

/** Serves `bodies`, newest first, in source pages of 50; the repository's pages hold 100. */
function linkSourceScope(bodies: string[]) {
  const scope = scopeFixture();
  const sources = bodies.map((body, index) => ({
    messageId: `message-${index}`,
    threadId: null,
    createdAt: new Date(Date.UTC(2026, 0, 1) - index * 1000),
    authorName: "Alice",
    body,
  }));
  scope.repositories = {
    ...scope.repositories,
    messaging: {
      ...scope.repositories.messaging,
      listLinkSources: async (_conversationId: string, options) => {
        const before = options?.beforeMessageId;
        const start = before ? sources.findIndex((source) => source.messageId === before) + 1 : 0;
        const items = sources.slice(start, start + 50);
        return {
          items,
          nextCursor: sources.length > start + 50 ? items.at(-1)!.messageId : null,
        } satisfies SourcePage;
      },
    },
  };
  return scope;
}

const publish = createCommittedPublisher({
  publish: async () => {},
  sharingMail: { trigger: () => {} },
  wakes: { trigger: () => {} },
  threadDecisions: { wake: () => {} },
  push: { trigger: () => {}, queueAgentWork: () => {} },
  routines: { wake: () => {} },
  analytics: { track: () => {} },
});
const input = { organizationId: "org", conversationId: crypto.randomUUID() };

test("a staged message cannot be sent as a different account even within the same workspace", async () => {
  const scope = scopeFixture();
  let writes = 0;
  scope.repositories = {
    ...scope.repositories,
    messaging: {
      ...scope.repositories.messaging,
      sendMessage: async () => {
        writes++;
        throw new Error("The account guard must reject this before writing.");
      },
    },
  };
  expect(
    await serviceResult(() =>
      sendConversationMessage(
        scope,
        {
          ...input,
          expectedUserId: "previous-account",
          body: "Private shared content",
        },
        publish,
      ),
    ),
  ).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  expect(writes).toBe(0);
});

test("shared links offer no next page when only messages without links are older", async () => {
  const scope = linkSourceScope([
    "https://github.com/acme/app/issues/1",
    ...Array.from({ length: 60 }, (_, index) => `No link ${index}`),
  ]);
  const result = await serviceResult(() => listConversationLinks(scope, input));
  expect(result).toMatchObject({
    success: true,
    data: { items: [{ messageId: "message-0" }], nextCursor: null },
  });
});

test("shared links page through every link message exactly once", async () => {
  const scope = linkSourceScope(
    Array.from({ length: 120 }, (_, index) =>
      index % 2 ? `No link ${index}` : `https://example.org/${index}`,
    ),
  );
  const seen: string[] = [];
  let beforeMessageId: string | undefined;
  for (let page = 0; page < 3; page++) {
    const result = await serviceResult(() =>
      listConversationLinks(scope, { ...input, beforeMessageId }),
    );
    if (!result.success) throw new Error(result.error.message);
    seen.push(...result.data.items.map((item) => item.messageId));
    beforeMessageId = result.data.nextCursor ?? undefined;
    if (!beforeMessageId) break;
  }
  expect(beforeMessageId).toBeUndefined();
  expect(seen).toEqual(Array.from({ length: 60 }, (_, index) => `message-${index * 2}`));
});

test.each(["missing", "failed"] as const)(
  "a committed send succeeds without resending when its history row is %s",
  async (history) => {
    const scope = scopeFixture();
    const sent: Awaited<ReturnType<typeof scope.repositories.messaging.sendMessage>>["result"] = {
      id: crypto.randomUUID(),
      conversationId: input.conversationId,
      authorActorEntityId: crypto.randomUUID(),
      body: "Sent",
      threadId: null,
      originTurnId: null,
      editedAt: null,
      deletedAt: null,
      settledAt: null,
      createdAt: new Date(),
      attachments: [],
      authorName: "Alice",
      authorType: "human",
      reactions: [],
      replyCount: 0,
      hasLiveReplies: false,
      settledByName: null,
    };
    let sends = 0;
    scope.repositories = {
      ...scope.repositories,
      messaging: {
        ...scope.repositories.messaging,
        sendMessage: async () => {
          sends++;
          return { result: sent, hints: [] };
        },
        sentMessageRow: async () => {
          if (history === "failed") throw new Error("History unavailable");
          return undefined;
        },
      },
    };
    expect(
      await serviceResult(() =>
        sendConversationMessage(scope, { ...input, body: sent.body }, publish),
      ),
    ).toEqual({
      success: true,
      data: sent,
    });
    expect(sends).toBe(1);
  },
);
