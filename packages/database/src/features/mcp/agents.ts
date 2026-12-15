import { mcpTools, type McpInput } from "@substrate/contracts/agent-tools/tools";
import {
  canonicalJson,
  staleProposalError,
  type ProposalAction,
} from "@substrate/contracts/agent-work";
import { defaultExecutionLimits, type ExecutionLimits } from "@substrate/contracts/agents";

import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { desktopDevices } from "../../core/devices/schema";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { homeDeviceOf } from "../agent-work/device/home";
import { agentSaveError, createAgentRepository } from "../agents/repository";
import { agentRefreshHints } from "../realtime/routing";
import type { ToolRun } from "./handlers";
import { and, eq, isNull, sql } from "drizzle-orm";

type Review = NonNullable<ProposalAction["agentReview"]>;

function owned(identity: SessionIdentity, id?: string) {
  return and(
    eq(userAgents.userId, identity.userId),
    eq(userAgents.organizationId, identity.organizationId),
    isNull(userAgents.deletedAt),
    id ? eq(userAgents.id, id) : undefined,
  );
}

async function creationSettings(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  creator: string,
) {
  const home = await homeDeviceOf(ctx.db, creator);
  if (!home) throw new ValidationError("Set a home desktop for the requesting agent first.");
  const [source] = await ctx.db
    .select({
      deviceName: desktopDevices.name,
      harness: userAgents.harness,
      disabledApps: userAgents.disabledApps,
      concurrency: userAgents.maxConcurrentTurns,
      limits: userAgents.executionLimits,
    })
    .from(userAgents)
    .innerJoin(
      desktopDevices,
      and(eq(desktopDevices.id, home), eq(desktopDevices.userId, identity.userId)),
    )
    .where(
      and(
        owned(identity, creator),
        eq(userAgents.enabled, true),
        eq(userAgents.homeDeviceId, home),
      ),
    );
  if (!source) throw new AccessDeniedError();
  const executionLimits: ExecutionLimits = { ...defaultExecutionLimits };
  // SAFETY: the defaults are a closed literal checked against ExecutionLimits.
  for (const key of Object.keys(defaultExecutionLimits) as (keyof ExecutionLimits)[]) {
    const limit = defaultExecutionLimits[key];
    executionLimits[key] = Math.min(limit, source.limits[key] ?? limit);
  }
  return {
    kind: "create",
    homeDeviceId: home,
    deviceName: source.deviceName,
    harness: source.harness,
    disabledApps: source.disabledApps,
    maxConcurrentTurns: Math.min(3, source.concurrency ?? 3),
    executionLimits,
  } satisfies Review;
}

export async function reviewAgentChange(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  creator: string,
  action: ProposalAction,
): Promise<Review> {
  if (action.tool === "create_agent") return creationSettings(ctx, identity, creator);
  const input = mcpTools.update_agent.input.parse({
    ...action.input,
    requestId: crypto.randomUUID(),
  });
  const [before] = await ctx.db
    .select({ name: userAgents.name, instructions: userAgents.instructions })
    .from(userAgents)
    .where(owned(identity, input.agentId));
  if (!before) throw new AccessDeniedError();
  if (
    (input.name ?? before.name) === before.name &&
    (input.instructions ?? before.instructions) === before.instructions
  )
    throw new ValidationError(
      "This agent already has those settings. Supply a changed name or instructions.",
    );
  return { kind: "update", ...before };
}

export function mcpAgentTools(ctx: RepositoryContext, identity: SessionIdentity, run: ToolRun) {
  async function list({ agentId, query, includeInstructions }: McpInput<"list_agents">) {
    const summary = {
      id: userAgents.id,
      actorId: actors.entityId,
      name: userAgents.name,
      enabled: userAgents.enabled,
    };
    const items = await ctx.db
      .select(includeInstructions ? { ...summary, instructions: userAgents.instructions } : summary)
      .from(userAgents)
      .innerJoin(
        actors,
        and(
          eq(actors.userAgentId, userAgents.id),
          eq(actors.organizationId, identity.organizationId),
        ),
      )
      .where(
        and(
          owned(identity, agentId),
          query ? sql`strpos(lower(${userAgents.name}), lower(${query})) > 0` : undefined,
        ),
      )
      .orderBy(userAgents.name);
    return { items };
  }
  async function result(agentId: string) {
    const [agent] = (await list({ agentId })).items;
    if (!agent) throw new AccessDeniedError();
    return agent;
  }
  return {
    list_agents: list,
    async create_agent({ name, instructions }: McpInput<"create_agent">) {
      if (run.kind !== "proposal" || run.agentReview?.kind !== "create")
        throw new AccessDeniedError();
      const review = run.agentReview;
      // Bind the creator through the insert so a concurrent move cannot change placement.
      const [bound] = await ctx.db
        .update(userAgents)
        .set({ homeDeviceId: review.homeDeviceId })
        .where(
          and(owned(identity, run.userAgentId), eq(userAgents.homeDeviceId, review.homeDeviceId)),
        )
        .returning({ id: userAgents.id });
      if (
        !bound ||
        canonicalJson(await creationSettings(ctx, identity, bound.id)) !== canonicalJson(review)
      )
        throw new ConflictError(staleProposalError);
      const repository = createAgentRepository(
        ctx.db,
        identity.userId,
        undefined,
        identity.organizationId,
      );
      const agent = await repository.saveAgent(
        {
          name,
          instructions,
          enabled: true,
          substrateGuide: true,
          homeDeviceId: review.homeDeviceId,
          harness: review.harness,
          maxConcurrentTurns: review.maxConcurrentTurns,
          executionLimits: review.executionLimits,
          disabledApps: review.disabledApps,
        },
        { proactiveEnabled: false },
      );
      return result(agent.id);
    },
    async update_agent({ agentId, name, instructions }: McpInput<"update_agent">) {
      if (run.kind === "interface") throw new AccessDeniedError();
      const before =
        run.kind === "turn"
          ? await reviewAgentChange(ctx, identity, run.turn.userAgentId, {
              tool: "update_agent",
              input: {
                agentId,
                ...(name !== undefined && { name }),
                ...(instructions !== undefined && { instructions }),
              },
            })
          : run.agentReview;
      if (before?.kind !== "update") throw new AccessDeniedError();
      const [updated] = await ctx.db
        .update(userAgents)
        .set({ name, instructions })
        .where(
          and(
            owned(identity, agentId),
            eq(userAgents.name, before.name),
            eq(userAgents.instructions, before.instructions),
          ),
        )
        .returning({ id: userAgents.id })
        .catch(agentSaveError);
      if (!updated) throw new ConflictError(staleProposalError);
      for (const hint of await agentRefreshHints(ctx.db, identity.userId)) ctx.effects.hint(hint);
      return result(updated.id);
    },
  };
}
