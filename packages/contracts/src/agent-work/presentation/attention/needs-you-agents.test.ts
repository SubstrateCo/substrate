import { needsYouItems } from "@substrate/contracts/agent-work/needs-you";

import { needsYouAgentsShown } from "./needs-you";
import { request, status } from "@/lib/agent-work/test-support";
import { expect, test } from "bun:test";

const stopped = status({ userAgentId: "a1", state: "needs_you" });
const listed = { requests: [], turns: [], items: [], refreshInMs: null };
const asked = { ...listed, requests: [request({ id: "r1", userAgentId: "a1" })] };

test("agent entries hold while the status list refetches, so no agent shows twice or not at all", () => {
  // Settled: the agent needs the owner and no listed work explains it.
  const settled = needsYouAgentsShown([], listed, { data: [stopped], isFetching: false });
  expect(settled.shown).toEqual([stopped]);

  // A question arrives: Needs you settles first, status is still fetching. The held entry shows,
  // and the list drops it because the request now explains the agent: one row, not two.
  const fetching = needsYouAgentsShown(settled.held, asked, { data: [stopped], isFetching: true });
  expect(fetching.shown).toEqual([stopped]);
  expect(needsYouItems(asked, fetching.shown).agents).toEqual([]);

  // The question is answered: Needs you settles empty while status still says needs_you from the
  // old read. The entry held from the settled read with the request (none) stays hidden.
  const answeredHeld = needsYouAgentsShown([], asked, { data: [stopped], isFetching: false }).held;
  expect(answeredHeld).toEqual([]);
  const answered = needsYouAgentsShown(answeredHeld, listed, { data: [stopped], isFetching: true });
  expect(answered.shown).toEqual([]);

  // Status settles: the current entries show.
  const idle = status({ userAgentId: "a1", state: "idle" });
  expect(
    needsYouAgentsShown(answered.held, listed, { data: [idle], isFetching: false }).shown,
  ).toEqual([]);
});
