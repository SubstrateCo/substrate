import { parseOpenCodeQuota } from "./opencode-quota.ts";
import { expect, test } from "bun:test";

test("OpenCode Go windows and individual model budgets remain distinct", () => {
  const resetsAt = Date.parse("2027-01-01T00:00:00Z");
  const rolling = { percent: 18, limited: false, resetsAt };
  const data = {
    workspace: { id: "private" },
    go: { rolling, weekly: { ...rolling, limited: true }, monthly: { ...rolling, percent: 36 } },
    budgets: [
      {
        limit: 20,
        spent: 15,
        per: "model",
        coverage: "models",
        scope: "each",
        shared: false,
        resetsAt,
        models: [
          { name: "Claude", spent: 10 },
          { name: "GPT", spent: 5 },
        ],
      },
    ],
  };
  const snapshot = parseOpenCodeQuota(JSON.stringify({ data }));
  expect(snapshot?.pools.map((pool) => pool.meters.map((meter) => meter.usedPercent))).toEqual([
    [18, 100, 36],
    [50, 25],
  ]);
  expect(snapshot?.pools[1]?.meters.map((meter) => meter.label)).toEqual(["Claude", "GPT"]);
  expect(snapshot?.pools[0]?.meters[0]?.resetsAt).toBe("2027-01-01T00:00:00.000Z");
  expect(parseOpenCodeQuota('{"data":null}')).toBeNull();
});
