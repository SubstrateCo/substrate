import { ApiError } from "../../results/http-result";
import {
  approvalOptions,
  replyConversation,
  requestFailure,
  requestPending,
  requestTitle,
  runAttentionAction,
} from "./actions";
import { describe, expect, test } from "bun:test";

const describeError = (_error: Error, fallback: string) => fallback;

describe("requestFailure", () => {
  test("a conflict says another device answered", () => {
    const error = new ApiError("CONFLICT", "taken", 409);
    expect(requestFailure(error, { kind: "decline", requestId: "r" }, describeError)).toBe(
      "Already answered on another device.",
    );
  });

  test("any other error falls back to the action's message", () => {
    expect(
      requestFailure(
        new Error("x"),
        { kind: "approve", requestId: "r", action: null },
        describeError,
      ),
    ).toBe("We couldn’t approve this. Try again.");
  });
});

test("requestPending marks the chosen approval option, or the answer for questions", () => {
  expect(
    requestPending({
      kind: "respond",
      requestId: "r",
      response: { type: "approval", optionId: "yes" },
    }),
  ).toEqual({ kind: "option", optionId: "yes" });
  expect(requestPending({ kind: "decline", requestId: "r" })).toEqual({ kind: "decline" });
});

test("requestTitle hides a request the owner can't open", () => {
  expect(requestTitle({ payload: undefined })).toBe("A request you can’t open");
});

describe("runAttentionAction", () => {
  const recorder = () => {
    const calls: string[] = [];
    return {
      calls,
      run: {
        turn: async (id: string, command: string) => void calls.push(`turn ${id} ${command}`),
        item: async (id: string, command: string) => void calls.push(`item ${id} ${command}`),
      },
    };
  };

  test("a turn action runs its turn command on every ID", async () => {
    const { calls, run } = recorder();
    await runAttentionAction({ kind: "startFresh", ids: ["t1", "t2"] }, run);
    expect(calls).toEqual(["turn t1 start-fresh", "turn t2 start-fresh"]);
  });

  test("an item action runs its item command", async () => {
    const { calls, run } = recorder();
    await runAttentionAction({ kind: "resend", ids: ["i1"] }, run);
    expect(calls).toEqual(["item i1 resend"]);
  });
});

describe("replyConversation", () => {
  const conversationId = "0c9d6f7a-3b1e-4f53-9a43-5f2e6d8b1c20";

  test("names the conversation a reply posts to", () => {
    expect(replyConversation({ tool: "reply", input: { to: { conversationId } } })).toBe(
      conversationId,
    );
  });

  test("is undefined when the input names no conversation", () => {
    expect(replyConversation({ tool: "reply", input: { to: { threadId: "x" } } })).toBeUndefined();
  });
});

describe("approvalOptions", () => {
  const option = (id: string, style: "approve" | "deny" | "neutral") => ({ id, label: id, style });

  test("styled options lead with approve then deny; neutral ones go under More", () => {
    const { primary, more } = approvalOptions({
      type: "approval",
      detail: null,
      title: "Run it?",
      options: [option("n", "neutral"), option("d", "deny"), option("a", "approve")],
    });
    expect(primary.map((entry) => entry.id)).toEqual(["a", "d"]);
    expect(more.map((entry) => entry.id)).toEqual(["n"]);
  });

  test("without styles the first two lead", () => {
    const { primary, more } = approvalOptions({
      type: "approval",
      detail: null,
      title: "Pick",
      options: [option("1", "neutral"), option("2", "neutral"), option("3", "neutral")],
    });
    expect(primary.map((entry) => entry.id)).toEqual(["1", "2"]);
    expect(more.map((entry) => entry.id)).toEqual(["3"]);
  });
});
