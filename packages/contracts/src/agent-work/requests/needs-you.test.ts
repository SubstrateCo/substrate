import type { AgentStatusView } from "../status.ts";
import { needsYouCount, needsYouItems } from "./needs-you.ts";
import type {
  AgentAttentionTurnView,
  AgentNeedsYou,
  AgentUncertainItemView,
} from "./request-views.ts";
import { expect, test } from "bun:test";

const agent = { actorId: "actor", name: "Agent" };
const turn = (id: string): AgentAttentionTurnView => ({
  id,
  userAgentId: id,
  agent,
  sessionId: `session-${id}`,
  attentionReason: "uncertain_input",
  place: null,
  createdAt: "2026-12-26T00:00:00Z",
  finishedAt: null,
});
const item = (id: string, turnId: string | null): AgentUncertainItemView => ({
  id,
  userAgentId: turnId ?? id,
  agent,
  turnId,
  source: "owner_message",
  place: null,
  createdAt: "2026-12-26T00:00:00Z",
});
const status = (userAgentId: string): AgentStatusView => ({
  userAgentId,
  agent,
  state: "needs_you",
  queuedCount: 0,
  liveConversationId: null,
  liveThreadId: null,
  activity: null,
  updatedAt: "2026-12-26T00:00:00Z",
  device: null,
  refreshInMs: null,
});

test("attention turns absorb their items in input order without hiding standalone work", () => {
  const data: AgentNeedsYou = {
    requests: [],
    turns: [turn("second"), turn("first"), turn("empty")],
    items: [
      item("first-a", "first"),
      item("unlinked", null),
      item("second-a", "second"),
      item("missing-turn", "missing"),
      item("first-b", "first"),
    ],
    refreshInMs: null,
  };
  const statuses = ["first", "second", "empty", "unlinked", "missing", "unexplained"].map(status);
  const result = needsYouItems(data, statuses);
  expect(result.turns.map(({ id, uncertainItemIds }) => ({ id, uncertainItemIds }))).toEqual([
    { id: "second", uncertainItemIds: ["second-a"] },
    { id: "first", uncertainItemIds: ["first-a", "first-b"] },
    { id: "empty", uncertainItemIds: [] },
  ]);
  expect(result.items).toEqual([data.items[1]!, data.items[3]!]);
  expect(result.agents).toEqual([statuses[5]!]);
  expect(needsYouCount(data, statuses)).toBe(6);
  expect(data.turns[0]).not.toHaveProperty("uncertainItemIds");
});

test("classifying uncertain items reads each turn reference at most twice, regardless of turn count", () => {
  let reads = 0;
  const data: AgentNeedsYou = {
    requests: [],
    turns: Array.from({ length: 20 }, (_, index) => turn(`turn-${index}`)),
    items: Array.from({ length: 40 }, (_, index) => ({
      ...item(`item-${index}`, null),
      get turnId() {
        reads++;
        return `turn-${index % 20}`;
      },
    })),
    refreshInMs: null,
  };
  const result = needsYouItems(data, undefined);
  expect(result.items).toEqual([]);
  expect(result.turns.map((turn) => turn.uncertainItemIds)).toEqual(
    Array.from({ length: 20 }, (_, index) => [`item-${index}`, `item-${index + 20}`]),
  );
  expect(reads).toBeLessThanOrEqual(data.items.length * 2);
});
