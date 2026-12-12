import { runtimeLimits } from "../../limits.ts";
import { SessionTurns } from "./turns.ts";
import type { PromptResponse } from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { expect, test } from "bun:test";

const { quietGraceMs } = runtimeLimits.acp;

test(
  "mirrored child activity cancels a pending finish until the last child is quiet",
  async () => {
    let ended = false;
    const turns = new SessionTurns(() => (ended = true));
    const done = turns.prompt(async () => ({ messageId: "u1" }));
    turns.onUserMessage("u1");
    await Bun.sleep(0);
    turns.onState({ state: "running" });
    turns.onSubagent({ sessionId: "one", state: { state: "running" } });
    turns.onState({ state: "idle", stopReason: "end_turn" });
    expect(ended).toBe(false);
    turns.onSubagent({ sessionId: "one", state: { state: "idle", background: [] } });
    turns.onSubagent({ sessionId: "two", state: { state: "running" } });
    turns.onSubagent({ sessionId: "one", state: { state: "idle", background: [] } });
    turns.onSubagent({ sessionId: "two", state: null });
    await Bun.sleep(quietGraceMs + 100);
    expect(ended).toBe(false);
    turns.onSubagent({ sessionId: "two", state: { state: "idle", background: [] } });
    expect(await done).toEqual({ stopReason: "end_turn" });
  },
  2 * quietGraceMs + 3_000,
);

test("missing background reports cannot release a turn with outstanding children", async () => {
  const turns = new SessionTurns(() => {});
  const done = turns.prompt(async () => ({ messageId: "u1" }));
  turns.onUserMessage("u1");
  await Bun.sleep(0);
  turns.onState({ state: "running", background: [{ type: "subagent", sessionId: "one" }] });
  turns.onState({ state: "idle", stopReason: "end_turn" });
  turns.onState({ state: "idle", background: null });
  await Bun.sleep(quietGraceMs + 100);
  turns.onState({ state: "running", background: [] });
  turns.onState({ state: "idle", stopReason: "max_tokens", background: [] });
  expect(await done).toEqual({ stopReason: "max_tokens" });
});

test(
  "a steer sent during the follow-up wait keeps the turn open until the steer settles",
  async () => {
    const turns = new SessionTurns(() => {});
    let ended = false;
    const done = turns.prompt(async () => ({ messageId: "u1" }));
    void done.then(() => (ended = true));
    turns.onUserMessage("u1");
    await Bun.sleep(0);
    turns.onState({ state: "running" });
    turns.onState({
      state: "idle",
      stopReason: "end_turn",
      background: [{ type: "subagent", sessionId: "child-1" }],
    });
    turns.onState({ state: "idle", stopReason: "end_turn", background: [] });
    const answer = Promise.withResolvers<PromptResponse>();
    const steered = turns.steer(() => answer.promise);
    await Bun.sleep(quietGraceMs + 200);
    expect(ended).toBe(false);
    turns.onUserMessage("u2");
    answer.resolve({ messageId: "u2" });
    expect(await steered).toBe("injected");
    turns.onState({ state: "running" });
    expect(ended).toBe(false);
    turns.onState({ state: "idle", stopReason: "end_turn", background: [] });
    expect(await done).toEqual({ stopReason: "end_turn" });
  },
  quietGraceMs + 5_000,
);

test("a repeated idle does not replace the foreground stop reason", async () => {
  const turns = new SessionTurns(() => {});
  const done = turns.prompt(async () => ({ messageId: "u1" }));
  turns.onUserMessage("u1");
  await Bun.sleep(0);
  turns.onState({ state: "running" });
  turns.onState({
    state: "idle",
    stopReason: "end_turn",
    background: [{ type: "subagent", sessionId: "child-1" }],
  });
  turns.onState({ state: "idle", stopReason: "max_tokens", background: [] });
  turns.cancel();
  expect(await done).toEqual({ stopReason: "end_turn" });
});

test("a background follow-up ends at its own idle without a second grace period", async () => {
  const turns = new SessionTurns(() => {});
  let ended = false;
  const done = turns.prompt(async () => ({ messageId: "u1" }));
  void done.then(() => (ended = true));
  try {
    turns.onUserMessage("u1");
    await Bun.sleep(0);
    turns.onState({ state: "running" });
    turns.onState({
      state: "idle",
      stopReason: "end_turn",
      background: [{ type: "subagent", sessionId: "child-1" }],
    });
    turns.onState({ state: "idle", stopReason: "end_turn", background: [] });
    await Bun.sleep(0);
    expect(ended).toBe(false);
    turns.onState({ state: "running" });
    turns.onState({ state: "idle", stopReason: "end_turn", background: [] });
    await Bun.sleep(0);
    expect(ended).toBe(true);
    expect(await done).toEqual({ stopReason: "end_turn" });
  } finally {
    turns.cancel();
    await done;
  }
});
