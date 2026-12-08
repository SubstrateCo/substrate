import {
  assistantPlace,
  assistantRequest,
  attentionTurn,
  conversationId,
  request,
  status,
} from "../test-support";
import { attentionEntries } from "./inbox";
import { attentionNoticeLabel, attentionNotices, conversationAttention } from "./notices";
import { describe, expect, test } from "bun:test";

test("a request counts whether or not its card is on screen; recovery work leaves while in view", () => {
  const entries = attentionEntries(
    {
      requests: [request()],
      turns: [attentionTurn()],
      items: [],
      refreshInMs: null,
    },
    [],
  );
  const ids = (visible: ReadonlySet<string>) =>
    attentionNotices(entries, visible).flatMap((group) => group.entries.map((entry) => entry.id));
  expect(ids(new Set())).toEqual(["request:request", "turn:turn"]);
  expect(ids(new Set(["request:request", "turn:turn"]))).toEqual(["request:request"]);
});

test("a question in a thread and a proposal on screen that can only be dismissed are two decisions", () => {
  const deletedTarget = assistantRequest({
    id: "deleted-target",
    kind: "proposal",
    place: { ...assistantPlace, threadId: null, anchorMessageId: "banner" },
    payload: { type: "proposal", summary: "Delete 1 task" },
    proposal: {
      action: { tool: "delete_records", input: { recordType: "task", recordIds: ["task"] } },
      actionHash: "hash",
      outcome: null,
      deletedRecordIds: ["task"],
    },
  });
  const entries = attentionEntries(
    {
      requests: [assistantRequest(), deletedTarget],
      turns: [],
      items: [],
      refreshInMs: null,
    },
    [],
  );
  const [line] = attentionNotices(entries, new Set(["request:deleted-target"]));
  expect(line!.entries.map((entry) => entry.id).sort()).toEqual([
    "request:assistant-request",
    "request:deleted-target",
  ]);
  expect(attentionNoticeLabel(line!.entries)).toBe("2 decisions");
  // Alone, the blocked proposal still counts, but it asks for no approval: only a look.
  expect(attentionNoticeLabel(attentionNotices(entries.slice(1), new Set())[0]!.entries)).toBe(
    "Needs you",
  );
});

test("another decision by the same agent stays discoverable and agents are counted once", () => {
  const entries = attentionEntries(
    {
      requests: [
        request(),
        request({ id: "second" }),
        request({
          id: "third",
          userAgentId: "other",
          agent: { actorId: "other", name: "Nova", avatar: "100000", provider: null },
        }),
      ],
      turns: [],
      items: [],
      refreshInMs: null,
    },
    [],
  );
  const groups = attentionNotices(entries, new Set());
  expect(groups).toHaveLength(2);
  expect(attentionNoticeLabel(groups[0]!.entries)).toBe("2 decisions");
  expect(attentionNoticeLabel(groups[1]!.entries)).toBe("Needs your answer");
});

describe("conversation attention", () => {
  const here = { id: conversationId, agentIds: new Set(["agent", "member"]) };
  const elsewhere = { ...assistantPlace, threadId: null, conversationId: "other" };
  const entries = attentionEntries(
    {
      requests: [
        request(),
        request({ id: "other-request", place: elsewhere }),
        assistantRequest(),
        assistantRequest({ id: "other-question", place: { ...elsewhere, threadId: "root" } }),
      ],
      turns: [attentionTurn({ place: { conversationId: "other", threadId: null } })],
      items: [],
      refreshInMs: null,
    },
    [
      status({ userAgentId: "member", state: "needs_you" }),
      status({
        userAgentId: "absent",
        agent: { actorId: "absent", name: "Nova" },
        state: "needs_you",
      }),
    ],
  );
  const ids = (picked: readonly { id: string }[]) => picked.map((entry) => entry.id).sort();

  test("a conversation's composer shows its own requests, an assistant's too, and its agents", () => {
    expect(ids(conversationAttention(entries, here, null))).toEqual([
      "agent:member",
      "request:assistant-request",
      "request:request",
    ]);
  });

  test("a thread's composer shows only that thread's requests", () => {
    expect(ids(conversationAttention(entries, here, "root"))).toEqual([
      "request:assistant-request",
    ]);
  });
});
