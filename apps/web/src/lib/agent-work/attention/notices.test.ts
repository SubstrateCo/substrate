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

test("visible requests do not create pills, even after their turn completes", () => {
  const entries = attentionEntries(
    {
      requests: [request()],
      turns: [],
      items: [],
      refreshInMs: null,
    },
    [],
  );
  expect(attentionNotices(entries, new Set(["request:request"]))).toEqual([]);
  expect(attentionNotices(entries, new Set())[0]?.entries[0]?.id).toBe("request:request");
});

test("another decision by the same agent stays discoverable and agents are counted once", () => {
  const entries = attentionEntries(
    {
      requests: [
        request(),
        request({ id: "second" }),
        request({ id: "third", userAgentId: "other", agent: { actorId: "other", name: "Nova" } }),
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
  const filtered = attentionNotices(entries, new Set(["request:request"]));
  expect(filtered[0]!.entries.map((entry) => entry.id)).toEqual(["request:second"]);
  expect(attentionNoticeLabel(filtered[0]!.entries)).toBe("Needs your answer");
});

describe("conversation attention", () => {
  const here = { id: conversationId, agentIds: new Set(["agent", "member"]) };
  const elsewhere = { ...assistantPlace, threadId: null, conversationId: "other" };
  const entries = attentionEntries(
    {
      requests: [request(), request({ id: "other-request", place: elsewhere })],
      assistantRequests: [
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
