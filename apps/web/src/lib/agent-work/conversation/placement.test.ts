import {
  assistantPlace,
  assistantRequest,
  conversationId,
  item,
  output,
  request,
  source,
  turn,
} from "../test-support";
import {
  assistantRequestPlacements,
  itemPlacements,
  turnConversation,
  turnPlacements,
} from "./placement";
import { describe, expect, test } from "bun:test";

const ids = (placements: Map<string, { id: string }[]>) =>
  Object.fromEntries(
    [...placements].map(([messageId, list]) => [messageId, list.map((x) => x.id)]),
  );

describe("assistant request placement", () => {
  test("only assistant requests stay under the asking message, open or decided", () => {
    const answered = assistantRequest({
      id: "answered",
      status: "resolved",
      place: { ...assistantPlace, anchorMessageId: "earlier" },
    });
    const cards = assistantRequestPlacements(
      [assistantRequest(), answered, request()],
      conversationId,
    );
    expect(ids(cards)).toEqual({ reply: ["assistant-request"], earlier: ["answered"] });
  });

  test("requests without an anchor in this conversation stay out of the message list", () => {
    const elsewhere = assistantRequest({ place: { ...assistantPlace, conversationId: "other" } });
    const unplaced = assistantRequest({ id: "unplaced", place: { access: "none" } });
    expect(assistantRequestPlacements([elsewhere, unplaced], conversationId).size).toBe(0);
  });
});

describe("turn conversation", () => {
  test("is where the turn posted last, before its sources", () => {
    const work = turn({
      sourceMessages: [source("ask", "2026-11-08T10:05:00Z", "asked")],
      outputs: [
        output("latest", "2026-11-08T10:02:00Z", "replied"),
        output("first", "2026-11-08T10:01:00Z", "earlier"),
      ],
    });
    expect(turnConversation(work, new Map([[work.id, work]]))).toBe("replied");
  });

  test("a recovery turn without output is where the turn it resumes is", () => {
    const resumed = turn({ id: "resumed", outputs: [output("reply", "2026-11-08T10:01:00Z")] });
    const recovery = turn({
      id: "recovery",
      resumesTurnId: "resumed",
      sourceMessages: [source("ask", "2026-11-08T10:00:00Z", "other")],
    });
    expect(turnConversation(recovery, new Map([[resumed.id, resumed]]))).toBe(conversationId);
  });

  test("otherwise is the newest source's conversation, or none", () => {
    const work = turn({
      sourceMessages: [
        source("newer", "2026-11-08T10:00:05Z", "newer"),
        source("older", "2026-11-08T10:00:00Z", "older"),
      ],
    });
    const bare = turn();
    expect(turnConversation(work, new Map([[work.id, work]]))).toBe("newer");
    expect(turnConversation(bare, new Map([[bare.id, bare]]))).toBeUndefined();
  });
});

describe("turn placement", () => {
  test("owner fallbacks share one item scan and break timestamp ties in inbox order", () => {
    let reads = 0;
    const items = Array.from({ length: 64 }, (_, index) => ({
      ...item({
        sourceRef: {
          source: "owner_message",
          messageId: `m${index}`,
          conversationId,
          threadId: null,
        },
      }),
      get id() {
        reads++;
        return `item${index}`;
      },
    }));
    const turns = Array.from({ length: 32 }, (_, index) =>
      turn({ id: `turn${index}`, itemIds: [`item${2 * index + 1}`, `item${2 * index}`] }),
    );
    const { anchors } = turnPlacements(turns, conversationId, items);
    expect([...anchors]).toEqual(turns.map(({ id }, index) => [id, `m${2 * index}`]));
    expect(reads).toBeLessThanOrEqual(items.length);
  });

  test("the newest loaded owner message in this conversation wins", () => {
    const inputs = ["older", "newer", "unloaded", "elsewhere"].map((id, index) =>
      item({
        id,
        createdAt: `2026-11-08T10:00:0${index}Z`,
        sourceRef: {
          source: "owner_message",
          conversationId: id === "elsewhere" ? "other" : conversationId,
          messageId: id,
          threadId: null,
        },
      }),
    );
    const work = turn({ itemIds: inputs.map(({ id }) => id) });
    const loaded = new Set(["older", "newer", "elsewhere"]);
    expect(turnPlacements([work], conversationId, inputs, loaded).anchors.get(work.id)).toBe(
      "newer",
    );
  });

  test("turns whose source message is not loaded do not place an inline anchor", () => {
    const work = turn({
      sourceMessages: [{ ...source("reply", "2026-11-08T10:00:00Z"), threadId: "root" }],
    });
    const { anchors } = turnPlacements([work], conversationId, [], new Set(["unrelated"]), null);
    expect(anchors.size).toBe(0);
  });

  test("thread replies do not leave completed work rows under the channel parent", () => {
    const turns = ["first", "second"].map((id) =>
      turn({
        id,
        status: "completed",
        sourceMessages: [source("ask", "2026-11-08T10:00:00Z")],
        outputs: [{ ...output(`${id}-reply`, "2026-11-08T10:01:00Z"), threadId: "ask" }],
      }),
    );
    const { placements, anchors } = turnPlacements(
      turns,
      conversationId,
      [],
      new Set(["ask"]),
      null,
    );
    expect(placements.size).toBe(0);
    expect(anchors.size).toBe(0);
    expect(
      ids(
        turnPlacements(
          turns,
          conversationId,
          [],
          new Set(["ask", "first-reply", "second-reply"]),
          "ask",
        ).placements,
      ),
    ).toEqual({ "first-reply": ["first"], "second-reply": ["second"] });
  });

  test("a thread reply still loading falls back to its source only inside that thread", () => {
    const work = turn({
      sourceMessages: [source("ask", "2026-11-08T10:00:00Z")],
      outputs: [{ ...output("reply", "2026-11-08T10:01:00Z"), threadId: "ask" }],
    });
    expect(
      ids(turnPlacements([work], conversationId, [], new Set(["ask"]), "ask").placements),
    ).toEqual({ ask: ["turn"] });
  });

  test("a channel reply stays under its source until loaded, but never falls back inside a thread", () => {
    const work = turn({
      sourceMessages: [source("ask", "2026-11-08T10:00:00Z")],
      outputs: [output("reply", "2026-11-08T10:01:00Z")],
    });
    for (const threadId of [undefined, null]) {
      expect(
        ids(turnPlacements([work], conversationId, [], new Set(["ask"]), threadId).placements),
      ).toEqual({ ask: ["turn"] });
      expect(
        ids(
          turnPlacements([work], conversationId, [], new Set(["ask", "reply"]), threadId)
            .placements,
        ),
      ).toEqual({ reply: ["turn"] });
    }
    expect(
      turnPlacements([work], conversationId, [], new Set(["ask"]), "ask").placements.size,
    ).toBe(0);
  });

  test("a claimed turn keeps its owner-message anchor before source loading finishes", () => {
    const input = item({ id: "input", status: "submitted" });
    const work = turn({ status: "assigned", itemIds: ["input"] });
    expect(ids(turnPlacements([work], conversationId, [input]).placements)).toEqual({
      m1: ["turn"],
    });
  });

  test("work shows under its latest reply in this conversation, not under its source", () => {
    const { placements } = turnPlacements(
      [
        turn({
          sourceMessages: [source("ask", "2026-11-08T10:00:00Z")],
          outputs: [
            output("first", "2026-11-08T10:01:00Z"),
            output("latest", "2026-11-08T10:02:00Z"),
            output("elsewhere", "2026-11-08T10:03:00Z", "other"),
          ],
        }),
      ],
      conversationId,
    );
    expect(ids(placements)).toEqual({ latest: ["turn"] });
  });

  test("before any reply, work shows under the newest source message here", () => {
    const { placements } = turnPlacements(
      [
        turn({
          sourceMessages: [
            source("older", "2026-11-08T10:00:00Z"),
            source("newer", "2026-11-08T10:00:05Z"),
            source("other-conversation", "2026-11-08T10:00:09Z", "other"),
          ],
        }),
      ],
      conversationId,
    );
    expect(ids(placements)).toEqual({ newer: ["turn"] });
  });

  test("an answer turn shows under the anchor of the request it continues", () => {
    const { placements } = turnPlacements(
      [turn({ requestAnchors: [{ requestId: "request", anchorMessageId: "question" }] })],
      conversationId,
    );
    expect(ids(placements)).toEqual({ question: ["turn"] });
  });

  test("a recovery turn shows where the turn it resumes shows", () => {
    const { placements } = turnPlacements(
      [
        turn({ id: "first", sourceMessages: [source("ask", "2026-11-08T10:00:00Z")] }),
        turn({ id: "resume", resumesTurnId: "first", createdAt: "2026-11-08T10:05:00Z" }),
      ],
      conversationId,
    );
    expect(ids(placements)).toEqual({ ask: ["first", "resume"] });
  });

  test("a resume cycle does not loop and leaves the turns without a place", () => {
    const { placements } = turnPlacements(
      [turn({ id: "a", resumesTurnId: "b" }), turn({ id: "b", resumesTurnId: "a" })],
      conversationId,
    );
    expect(placements.size).toBe(0);
  });

  test("routine work without a message here has no place in the conversation", () => {
    const { placements, anchors } = turnPlacements(
      [turn({ sessionKind: "routine", kind: "unattended" })],
      conversationId,
    );
    expect(placements.size).toBe(0);
    expect(anchors.size).toBe(0);
  });

  test("several turns under one message are grouped oldest first", () => {
    const { placements } = turnPlacements(
      [
        turn({
          id: "second",
          createdAt: "2026-11-08T10:05:00Z",
          sourceMessages: [source("ask", "2026-11-08T10:00:00Z")],
        }),
        turn({ id: "first", sourceMessages: [source("ask", "2026-11-08T10:00:00Z")] }),
      ],
      conversationId,
    );
    expect(ids(placements)).toEqual({ ask: ["first", "second"] });
  });
});

describe("inbox item placement", () => {
  test("waiting owner messages show under themselves; items a turn started show in that turn", () => {
    const waiting = item({ id: "waiting" });
    const started = item({
      id: "started",
      sourceRef: { source: "owner_message", messageId: "m2", conversationId, threadId: null },
    });
    const elsewhere = item({
      id: "elsewhere",
      sourceRef: {
        source: "owner_message",
        messageId: "m3",
        conversationId: "other",
        threadId: null,
      },
    });
    const placements = itemPlacements(
      [waiting, started, elsewhere],
      [turn({ itemIds: ["started"] })],
      conversationId,
    );
    expect(ids(placements)).toEqual({ m1: ["waiting"] });
  });
});
