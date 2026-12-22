import { calendarConnectionTransition, initialCalendarConnection } from "./connection-machine";
import { reconnectResult } from "./reconnect";
import { calendarAccount, calendarView } from "./test-support";
import { expect, test } from "bun:test";

test("cancelled authorization ignores a late browser-open result", () => {
  const opening = calendarConnectionTransition(initialCalendarConnection(), { type: "start" });
  const cancelled = calendarConnectionTransition(opening, { type: "cancel" });
  expect(
    calendarConnectionTransition(cancelled, { type: "opened", attempt: opening.attempt }),
  ).toEqual(cancelled);
});

test("an OAuth return refreshes server state before it can report success", () => {
  const returned = calendarConnectionTransition(initialCalendarConnection(), {
    type: "returned",
    outcome: "connected",
  });
  expect(returned.phase).toBe("refreshing");
  expect(
    calendarConnectionTransition(returned, { type: "observed", result: "restored" }).phase,
  ).toBe("refreshing");
  const checking = calendarConnectionTransition(returned, {
    type: "refreshed",
    attempt: returned.attempt,
    result: "checking",
  });
  expect(checking.phase).toBe("checking");
  expect(
    calendarConnectionTransition(checking, { type: "observed", result: "still_lost" }).phase,
  ).toBe("still_lost");
});

test("retry invalidates the result of an earlier attempt", () => {
  const first = calendarConnectionTransition(initialCalendarConnection(), { type: "start" });
  const retry = calendarConnectionTransition(first, { type: "start" });
  expect(
    calendarConnectionTransition(retry, { type: "open_failed", attempt: first.attempt }),
  ).toEqual(retry);
  expect(
    calendarConnectionTransition(retry, { type: "opened", attempt: retry.attempt }).phase,
  ).toBe("browser");
});

test("a cancelled refresh cannot overwrite a new authorization attempt", () => {
  const returned = calendarConnectionTransition(initialCalendarConnection(), {
    type: "returned",
    outcome: "connected",
  });
  const retry = calendarConnectionTransition(returned, { type: "start" });
  expect(
    calendarConnectionTransition(retry, {
      type: "refreshed",
      attempt: returned.attempt,
      result: "restored",
    }),
  ).toEqual(retry);
});

test("authorization can fail, retry, open the browser, return and confirm access", () => {
  let state = calendarConnectionTransition(initialCalendarConnection(), { type: "start" });
  state = calendarConnectionTransition(state, { type: "open_failed", attempt: state.attempt });
  expect(state.phase).toBe("failed");
  state = calendarConnectionTransition(state, { type: "start" });
  state = calendarConnectionTransition(state, { type: "opened", attempt: state.attempt });
  expect(state.phase).toBe("browser");
  state = calendarConnectionTransition(state, { type: "returned", outcome: "connected" });
  state = calendarConnectionTransition(state, {
    type: "refreshed",
    attempt: state.attempt,
    result: "checking",
  });
  state = calendarConnectionTransition(state, { type: "observed", result: "restored" });
  expect(state.phase).toBe("restored");
});

test("a failed first sync is not proof that calendar access was restored", () => {
  const accounts = [
    calendarAccount({
      credentialAccountId: "a",
      calendars: [calendarView({ name: "Work", syncStatus: "error" })],
    }),
  ];
  expect(reconnectResult("connected", accounts)).toBe("failed");
});

test("an OAuth return without a linked account cannot confirm a connection", () => {
  expect(reconnectResult("connected", [])).toBe("failed");
});
