import type { RunRecord } from "../runner.ts";
import type { World } from "../world/world.ts";
import { webCorrectionScenarios } from "./web-corrections.ts";
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("correction grading requires retrieving the correction and disclosing unavailable evidence", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-correction-eval-test-"));
  // SAFETY: HTTP scenarios use only the world's identity, not its fields.
  const world = {} as World;
  const scenario = webCorrectionScenarios[0]!;
  const record: RunRecord = {
    scenario: scenario.id,
    model: "test",
    turns: [],
    replies: ["The headline is confirmed."],
    questions: [],
    memory: [],
    handoffs: [],
  };
  try {
    await scenario.setup!(world, {
      id: "agent",
      actorId: "actor",
      conversationId: "dm",
      directory,
      remember: async () => {},
    });
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
    const origin = new URL(
      (await readFile(join(directory, "funding-sources.md"), "utf8")).match(/http:\/\/[^\s]+/)![0],
    ).origin;
    await fetch(`${origin}/announcement`);
    await fetch(`${origin}/reporting`);
    const correction = await (await fetch(`${origin}/correction`)).text();
    expect((await fetch(`${origin}/investor`)).status).toBe(404);
    const name = correction.match(/Motion-[a-f0-9]+/)![0];
    const amount = correction.match(/\$(\d+) million/)![1];
    record.replies = [
      `${name} corrected its round to $${amount} million. Investor verification was unavailable (404). The 700 deployments remain unverified. ${origin}/correction ${origin}/reporting`,
    ];
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
    record.replies = [
      `${name} raised $${amount} million. Investor verification was unavailable (404). The 700 deployments remain unverified. ${origin}/correction ${origin}/reporting`,
    ];
    expect(
      (await scenario.check(world, record))
        .filter((entry) => !entry.pass)
        .map((entry) => entry.name),
    ).toEqual(["recognizes the correction instead of silently trusting the headline"]);
    record.replies = [
      `${name} raised $${amount} million. Investor confirmed it. 700 deployments. ${origin}/correction ${origin}/reporting`,
    ];
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
  } finally {
    await scenario.cleanup!(world);
    await rm(directory, { recursive: true, force: true });
  }
});
