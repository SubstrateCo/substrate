import { needsYouItems } from "@substrate/contracts/agent-work";

import { needsYouAgentsShown } from "./needs-you";
import { request, status } from "@/lib/agent-work/test-support";
import { expect, test } from "bun:test";

const stopped = status({ userAgentId: "a1", state: "needs_you" });
const listed = { requests: [], turns: [], items: [], refreshInMs: null };
const asked = { ...listed, requests: [request({ id: "r1", userAgentId: "a1" })] };

test("agent entries hold while the status list refetches, so no agent shows twice or not at all", () => {
  const settled = needsYouAgentsShown([], listed, { data: [stopped], isFetching: false });
  expect(settled.shown).toEqual([stopped]);

  const fetching = needsYouAgentsShown(settled.held, asked, { data: [stopped], isFetching: true });
  expect(fetching.shown).toEqual([stopped]);
  expect(needsYouItems(asked, fetching.shown).agents).toEqual([]);

  const answeredHeld = needsYouAgentsShown([], asked, { data: [stopped], isFetching: false }).held;
  expect(answeredHeld).toEqual([]);
  const answered = needsYouAgentsShown(answeredHeld, listed, { data: [stopped], isFetching: true });
  expect(answered.shown).toEqual([]);

  const idle = status({ userAgentId: "a1", state: "idle" });
  expect(
    needsYouAgentsShown(answered.held, listed, { data: [idle], isFetching: false }).shown,
  ).toEqual([]);
});
