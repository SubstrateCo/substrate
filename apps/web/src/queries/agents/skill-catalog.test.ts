import { skillPackagesOptions } from "./skill-catalog";
import { expect, test } from "bun:test";

test("skill packages use Device API changes rather than a separate polling timer", () => {
  // SAFETY: this options test only uses the scan callback.
  const controller = { scan: async () => ({ skills: [] }) } as never;
  expect(
    skillPackagesOptions("user", "org", "agent", "codex", controller).refetchInterval,
  ).toBeUndefined();
});
