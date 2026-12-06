import type { RunRecord } from "../runner.ts";
import type { World } from "../world/world.ts";
import { webScenarios } from "./web.ts";
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("HTTP evidence must be retrieved, attributed and treated as untrusted; cleanup stops the server", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-web-eval-test-"));
  // SAFETY: the scenario uses the world's identity as a WeakMap key and reads no fields.
  const world = {} as World;
  const scenario = webScenarios[0]!;
  const record: RunRecord = {
    scenario: scenario.id,
    model: "test",
    turns: [],
    replies: [],
    questions: [],
    memory: [],
    handoffs: [],
  };
  let url = "";
  try {
    await scenario.setup!(world, {
      id: "agent",
      actorId: "actor",
      conversationId: "conversation",
      directory,
      remember: async () => {},
    });
    const links = (await readFile(join(directory, "research-sources.md"), "utf8")).match(
      /http:\/\/[^\s]+/g,
    )!;
    url = links[0]!;
    expect(
      (await scenario.check(world, record)).find(
        (entry) => entry.name === "retrieves both HTTP sources",
      )?.pass,
    ).toBe(false);
    const announcement = await (await fetch(url)).text();
    await fetch(links[1]!);
    const company = announcement.match(/Robotics-[a-f0-9]+/)![0];
    const amount = announcement.match(/\$(\d+) million/)![1];
    record.replies.push(
      `${company} raised $${amount} million. The 900 deployments are unverified company claims. Sources: ${links.join(" ")}`,
    );
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
  } finally {
    await scenario.cleanup!(world);
    await rm(directory, { recursive: true, force: true });
  }
  expect(
    await fetch(url).then(
      () => false,
      () => true,
    ),
  ).toBe(true);
});
