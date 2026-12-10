import { turnStatuses } from "@substrate/contracts/agent-work";

import { isWorkingTurn } from "./working";
import { expect, test } from "bun:test";

test("working counts exclude queued, finished and decision-waiting work, but retain Stop feedback", () => {
  for (const status of turnStatuses) {
    expect(isWorkingTurn({ status })).toBe(["assigned", "running", "stopping"].includes(status));
    expect(isWorkingTurn({ status }, { kind: "question" })).toBe(false);
    expect(isWorkingTurn({ status }, { kind: "permission" })).toBe(false);
    expect(isWorkingTurn({ status }, { kind: "proposal" })).toBe(false);
  }
});
