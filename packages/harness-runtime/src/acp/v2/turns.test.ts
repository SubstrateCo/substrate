import { runtimeLimits } from "../../limits.ts";
import { SessionTurns } from "./turns.ts";
import type { PromptResponse } from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { expect, test } from "bun:test";

const { quietGraceMs } = runtimeLimits.acp;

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
    // The subagent finished: the turn now waits quietGraceMs for the agent's follow-up.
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
