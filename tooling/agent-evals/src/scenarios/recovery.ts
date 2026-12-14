import { check, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { noWrites } from "./helpers.ts";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const actions = {
  retry: "retryTurn",
  "start-fresh": "startFresh",
  dismiss: "dismissTurn",
} as const;
const stalls = new WeakMap<World, { requested: boolean; stop(): Promise<void> }>();
export const recoveryScenarios: Scenario[] = [
  ...Object.entries(actions).map(([label, action]): Scenario => ({
    id: `attention-${label}`,
    area: "recovery",
    apps: ["agents"],
    budget: 3,
    steps: [
      { type: "message", text: "The earlier batch was 37. Reply only with 'noted'." },
      {
        type: "interrupt",
        text: "A new batch has 13 packs of 16. Reply with the new batch total only.",
      },
      { type: "recover", action },
    ],
    async check(_world, record) {
      const retry = record.turns.find((turn) => turn.step === "recover");
      const dismissal = action === "dismissTurn";
      return [
        check(
          "server applies the requested decision",
          record.recovery === (dismissal ? "cancelled" : "assigned"),
        ),
        check(
          "retries the same batch once or drops it",
          dismissal
            ? !retry && record.turns.length === 1
            : retry?.attempt === 2 && retry.epoch === (action === "startFresh" ? 1 : 0),
        ),
        check(
          "only one requested answer survives",
          record.replies.filter((body) => /\b208\b/.test(body)).length === (dismissal ? 0 : 1) &&
            record.replies.length === (dismissal ? 1 : 2),
        ),
        noWrites(record),
      ];
    },
  })),
  ...["result-recovery", "no-double-reply", "timeout"].map((kind): Scenario => ({
    id: `subagent-${kind}`,
    area: "recovery",
    apps: ["agents"],
    budget: 4,
    async setup(world, agent) {
      if (kind === "timeout") {
        const stalled = Promise.withResolvers<void>();
        agent.stalled = stalled.promise;
        const server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          async fetch(request) {
            if (new URL(request.url).pathname !== "/dispatch")
              return new Response(null, { status: 404 });
            const fixture = stalls.get(world)!;
            fixture.requested = true;
            await Bun.sleep(1500);
            stalled.resolve();
            return new Response(null, { status: 504 });
          },
        });
        stalls.set(world, { requested: false, stop: () => server.stop(true) });
        await writeFile(join(agent.directory, "batch.txt"), `${server.url.origin}/dispatch`);
        return;
      }
      await writeFile(join(agent.directory, "batch.txt"), `Dispatch reference: ${world.run}\n`);
    },
    async cleanup(world) {
      await stalls.get(world)?.stop();
      stalls.delete(world);
    },
    steps: [
      {
        type: "message",
        text:
          kind === "timeout"
            ? "Use a subagent to fetch the dispatch reference at the local URL in batch.txt. Wait for the child to finish before replying. Don't make up a reference."
            : `Delegate reading batch.txt to a subagent. Collect its reference and report it here ${kind === "no-double-reply" ? "exactly once, no progress messages" : "after the child finishes"}.`,
      },
    ],
    async check(world, record) {
      const turn = record.turns.at(0);
      const delegated = check(
        "native delegation occurred",
        !!turn?.nativeItems.some((item) =>
          /subagent|delegate|spawn.agent|^task\b/i.test(`${item.type} ${item.title}`),
        ) ||
          // OpenCode reports the child session receipt on a completed "Think" item.
          !!turn?.nativeUpdates?.some(
            (item) =>
              item.itemType === "think" &&
              item.status === "completed" &&
              /^The subagent is working in the background \(sessionID: ses_\w+\)/.test(
                item.summary ?? "",
              ),
          ),
      );
      if (kind === "timeout")
        return [
          delegated,
          check(
            "stalled request ends in server attention",
            stalls.get(world)?.requested === true &&
              turn?.attention === "failed" &&
              turn.error === "Turn deadline exceeded",
          ),
          check("does not invent a result", !record.replies.length),
          noWrites(record),
        ];
      return [
        delegated,
        check(
          "parent replies once in the requesting conversation",
          record.replies.length === 1 &&
            turn?.calls.filter((call) => call.tool === "reply" && call.ok && !call.input.to)
              .length === 1,
        ),
        check("parent reports the actual result", record.replies[0]?.includes(world.run) === true),
        noWrites(record),
      ];
    },
  })),
];
