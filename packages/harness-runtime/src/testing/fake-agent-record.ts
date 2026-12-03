import type { FakeAgentRecord, FakeRecordChanged } from "./fake-agent.ts";

/** Writers that add to a fake agent's record and wake the tests waiting on it. */
export function fakeRecorder(record: FakeAgentRecord, changed: FakeRecordChanged) {
  return {
    log: <Params extends object>(method: string, params: Params) => {
      record.calls.push({ method, params });
      changed();
    },
    wait: (step: FakeAgentRecord["waits"][number]) => {
      record.waits.push(step);
      changed();
    },
  };
}

export function promptText(prompt: { type: string; text?: string }[]) {
  return prompt.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join("");
}
