import type { Actor } from "../fixtures";
import type { HomedAgent } from "./agent-work";
import { expect } from "@playwright/test";
import { z } from "zod";

const claimResult = z.object({
  data: z.object({
    turns: z.array(
      z.object({
        turn: z.object({
          id: z.string(),
          attempt: z.number(),
          status: z.string(),
          userAgentId: z.string(),
        }),
      }),
    ),
  }),
});

export async function scheduledTurn(owner: Actor, agent: HomedAgent) {
  let claimed: { id: string; attempt: number } | undefined;
  await expect
    .poll(
      async () => {
        const response = await owner.request.post("/api/v1/agent-work/host/reconcile", {
          headers: { "x-substrate-installation": agent.installationId },
          data: { organizationId: owner.organizationId, installationId: agent.installationId },
        });
        expect(response.ok(), await response.text()).toBe(true);
        claimed = claimResult
          .parse(await response.json())
          .data.turns.find(
            ({ turn }) => turn.status === "assigned" && turn.userAgentId === agent.id,
          )?.turn;
        return !!claimed;
      },
      // Fire the routine first with `seedAgentWork`; the server's own timer can take 90 seconds.
      { intervals: [100, 250] },
    )
    .toBe(true);
  const { id: turnId, attempt } = claimed!;
  const started = await owner.request.post(`/api/v1/agent-work/host/turns/${turnId}/start`, {
    headers: { "x-substrate-installation": agent.installationId },
    data: { organizationId: owner.organizationId, installationId: agent.installationId, attempt },
  });
  expect(started.ok(), await started.text()).toBe(true);
  return { agent, context: { turnId, attempt } };
}

export async function createRoutine(
  owner: Actor,
  agent: HomedAgent,
  name: string,
  options: { cron?: string; enabled?: boolean; maxRuns?: number } = {},
) {
  const response = await owner.request.post("/api/v1/agent-work/routines", {
    data: {
      organizationId: owner.organizationId,
      agentId: agent.id,
      name,
      prompt: `Prepare the ${name.toLowerCase()}.`,
      cron: "* * * * *",
      timezone: "UTC",
      destination: null,
      enabled: true,
      ...options,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return z.object({ data: z.object({ id: z.string() }) }).parse(await response.json()).data;
}
