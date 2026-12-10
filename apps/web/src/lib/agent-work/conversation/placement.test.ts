import {
  assistantPlace,
  assistantRequest,
  conversationId,
  hiddenRequest,
  item,
  output,
  request,
  source,
  turn,
} from "../test-support";
import {
  itemPlacements,
  queuedReplyItems,
  requestPlacements,
  turnConversation,
  turnPlacements,
  turnWorkThread,
} from "./placement";
import { describe, expect, test } from "bun:test";

const ids = (placements: Map<string, { id: string }[]>) =>
  Object.fromEntries(
    [...placements].map(([messageId, list]) => [messageId, list.map((x) => x.id)]),
  );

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
  test("DM thread work follows its source before it has an output, even if the source is unloaded", () => {
    const work = turn({
      sourceMessages: [{ ...source("reply", "2026-11-08T10:00:00Z"), threadId: "root" }],
    });
    const session = { origin: { conversationId, threadId: null }, destination: null };
    const { anchors } = turnPlacements([work], conversationId, [], new Set(["unrelated"]), null);
    expect(anchors.size).toBe(0);
    expect(turnWorkThread(work, conversationId, session)).toBe("root");
  });

  test("claimed DM work follows its input while source loading is pending", () => {
    const input = item({
      status: "submitted",
      sourceRef: { source: "owner_message", conversationId, messageId: "reply", threadId: "root" },
    });
    const work = turn({ status: "assigned", itemIds: [input.id] });
    const session = { origin: { conversationId, threadId: null }, destination: null };
    expect(turnWorkThread(work, conversationId, session, [input])).toBe("root");
  });

  test("work sourced from a channel root stays in its channel header before publishing a reply", () => {
    const work = turn({ sourceMessages: [source("root", "2026-11-08T10:00:00Z")] });
    const session = { origin: { conversationId, threadId: "root" }, destination: null };
    expect(turnWorkThread(work, conversationId, session)).toBeNull();
    expect(turnPlacements([work], conversationId, [], new Set(["newer"]), null).anchors.size).toBe(
      0,
    );
  });

  test("destination work and posted replies select their own thread", () => {
    const session = {
      origin: null,
      destination: { conversationId, threadId: "destination-thread" },
    };
    expect(turnWorkThread(turn(), conversationId, session)).toBe("destination-thread");
    const work = turn({
      outputs: [{ ...output("reply", "2026-11-08T10:01:00Z"), threadId: "reply-thread" }],
    });
    expect(turnWorkThread(work, conversationId, session)).toBe("reply-thread");
  });

  test("the latest output wins over the source, even when it returns to the top level", () => {
    const session = { origin: { conversationId, threadId: null }, destination: null };
    const work = turn({
      sourceMessages: [{ ...source("ask", "2026-11-08T10:00:00Z"), threadId: "source-thread" }],
      outputs: [
        output("latest", "2026-11-08T10:02:00Z"),
        { ...output("earlier", "2026-11-08T10:01:00Z"), threadId: "reply-thread" },
      ],
    });
    expect(turnWorkThread(work, conversationId, session)).toBeNull();
  });

  test("DM work follows its newest source rather than an earlier thread in the shared session", () => {
    const session = { origin: { conversationId, threadId: null }, destination: null };
    const work = turn({
      sourceMessages: [
        source("latest", "2026-11-08T10:02:00Z"),
        { ...source("earlier", "2026-11-08T10:01:00Z"), threadId: "root" },
      ],
    });
    expect(turnWorkThread(work, conversationId, session)).toBeNull();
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

  test("only the newest waiting owner message of a session stands in for the agent's reply", () => {
    const older = item({ id: "older", createdAt: "2026-11-08T10:00:00Z" });
    const newer = item({ id: "newer", createdAt: "2026-11-08T10:00:05Z" });
    const otherSession = item({ id: "other", sessionId: "s2" });
    const held = item({ id: "held", sessionId: "s3", held: true });
    const steered = item({ id: "steered", sessionId: "s4", status: "submitted" });
    const background = item({ id: "background", sessionId: "s5", lane: "background" });
    expect([...queuedReplyItems([older, newer, otherSession, held, steered, background])]).toEqual([
      "newer",
      "other",
    ]);
  });
});

describe("request placement", () => {
  test("a request shows under its anchor, else under its turn's place", () => {
    const cards = requestPlacements(
      [
        request({ id: "anchored" }),
        request({
          id: "turn-placed",
          turnId: "t2",
          place: {
            access: "visible",
            conversationId,
            threadId: null,
            conversationName: "Researcher",
            conversationKind: "agent_dm",
            anchorMessageId: null,
          },
        }),
      ],
      new Map([["t2", "ask"]]),
      conversationId,
    );
    expect(ids(cards)).toEqual({ reply: ["anchored"], ask: ["turn-placed"] });
  });

  test("only open requests show here; closed ones leave no result in the conversation", () => {
    const cards = requestPlacements(
      [
        request({ id: "open" }),
        request({ id: "answered", status: "resolved" }),
        request({ id: "late", status: "undelivered" }),
        request({ id: "expired", status: "expired" }),
      ],
      new Map<string, string>(),
      conversationId,
    );
    expect(ids(cards)).toEqual({ reply: ["open"] });
  });

  test("hidden requests and requests of other conversations never show here", () => {
    const cards = requestPlacements(
      [
        hiddenRequest({ id: "hidden" }),
        request({
          id: "other",
          place: {
            access: "visible",
            conversationId: "other",
            threadId: null,
            conversationName: "General",
            conversationKind: "channel",
            anchorMessageId: "reply",
          },
        }),
      ],
      new Map<string, string>(),
      conversationId,
    );
    expect(cards.size).toBe(0);
  });
});

describe("assistant request placement", () => {
  test("an assistant's question shows under the reply that asked it, open or decided", () => {
    const open = assistantRequest();
    const answered = assistantRequest({
      id: "answered",
      status: "resolved",
      place: { ...assistantPlace, anchorMessageId: "earlier" },
    });
    // An agent's decided request leaves the thread; its turn shows what ran.
    const agentDecided = request({ id: "agent-decided", status: "resolved" });
    expect(
      ids(
        requestPlacements(
          [open, answered, agentDecided],
          new Map<string, string>(),
          conversationId,
        ),
      ),
    ).toEqual({ reply: ["assistant-request"], earlier: ["answered"] });
  });

  test("an assistant's request of another conversation, or with no place, shows nowhere here", () => {
    const elsewhere = assistantRequest({ place: { ...assistantPlace, conversationId: "other" } });
    const unplaced = assistantRequest({ id: "unplaced", place: { access: "none" } });
    expect(
      ids(requestPlacements([elsewhere, unplaced], new Map<string, string>(), conversationId)),
    ).toEqual({});
  });
});
