import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import {
  mcpTools,
  type McpOutput,
  type ServerToolName,
} from "@substrate/contracts/agent-tools/tools";
import { sessionKeys } from "@substrate/contracts/agent-work";

import { registerDevice } from "../../core/devices/repository";
import type { DatabaseExecutor } from "../../core/executor";
import type { SessionIdentity } from "../../core/session/identity";
import { executeOwnerInstruction } from "../../features/mcp/execution/execution";
import { createMessagingService } from "../../features/messaging/service";
import { actors, messagingMessages, user, userAgents } from "../../schema";
import { discardEffects } from "../database/connection";
import type { setupDatabase } from "../database/database";
import { insertAgentActor } from "./agents";
import * as execution from "./tool-execution";
import { insertTurn, type TurnSpec } from "./turns";
import { eq } from "drizzle-orm";

type CallIdentity = SessionIdentity & { actorEntityId: string };

/** Calls server tools as an agent of the fixture, in turns that the helpers insert on demand. */
export function executionFixture(f: ReturnType<typeof setupDatabase>) {
  const served = new WeakMap<TurnSpec, Map<string, Promise<TurnContext>>>();

  function contextFor(identity: CallIdentity, spec: TurnSpec) {
    const byActor = served.get(spec) ?? new Map<string, Promise<TurnContext>>();
    served.set(spec, byActor);
    let context = byActor.get(identity.actorEntityId);
    if (!context) {
      context = (async () => {
        const [agent] = await f.db
          .select({
            agentId: userAgents.id,
            userId: userAgents.userId,
            homeDeviceId: userAgents.homeDeviceId,
            organizationId: actors.organizationId,
          })
          .from(actors)
          .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
          .where(eq(actors.entityId, identity.actorEntityId));
        const row = await insertTurn(
          f.db,
          {
            agentId: agent!.agentId,
            actorId: identity.actorEntityId,
            device: { id: agent!.homeDeviceId! },
            identity: { userId: agent!.userId, organizationId: agent!.organizationId },
          },
          spec,
        );
        return { turnId: row.id, attempt: row.attempt };
      })();
      byActor.set(identity.actorEntityId, context);
    }
    return context;
  }

  async function executeRaw<K extends ServerToolName>(
    db: DatabaseExecutor,
    identity: CallIdentity,
    tool: K,
    input: WorkspaceApiRequest["input"],
    spec: TurnSpec,
  ) {
    if (spec.kind === "interactive")
      return executeOwnerInstruction(
        db,
        { userId: identity.userId, organizationId: identity.organizationId },
        { ...identity, installationId: spec.installationId },
        tool,
        input,
        await contextFor(identity, spec),
        execution.unexpectedFileReader,
      );
    return execution.executeAgentTool(
      db,
      { ...identity, installationId: spec.installationId },
      tool,
      input,
      await contextFor(identity, spec),
    );
  }

  async function executeCommittedTool<K extends ServerToolName>(
    ...args: [DatabaseExecutor, CallIdentity, K, WorkspaceApiRequest["input"], TurnSpec]
  ) {
    const committed = await executeRaw(...args);
    const { result } = committed;
    if ("pending" in result) throw new Error(`${args[2]} waits for approval`);
    return { ...committed, result };
  }

  async function executeAgentTool<K extends ServerToolName>(
    db: DatabaseExecutor,
    identity: CallIdentity,
    tool: K,
    input: WorkspaceApiRequest["input"],
    spec: TurnSpec,
  ) {
    const { result } = await executeCommittedTool(db, identity, tool, input, spec);
    // SAFETY: execution parses this payload with the schema registered for K.
    return { ...result, output: result.output as McpOutput<K> };
  }
  function trackedTransactions(failAfterWork = false) {
    let count = 0;
    const failure = new Error("Abort tool transaction");
    const track = (db: DatabaseExecutor, root = true): DatabaseExecutor =>
      discardEffects(
        new Proxy(db, {
          get(target, property: keyof DatabaseExecutor) {
            if (property !== "transaction") return target[property];
            return <T>(work: (tx: DatabaseExecutor) => Promise<T>) => {
              count++;
              return target.transaction(async (tx) => {
                const result = await work(track(tx, false));
                if (root && failAfterWork) throw failure;
                return result;
              });
            };
          },
        }),
      );
    return { db: track(f.db), count: () => count, failure };
  }

  const homeInstallation: string = crypto.randomUUID();
  const turn = {
    key: sessionKeys.dm(crypto.randomUUID()),
    origin: null,
    kind: "interactive",
    installationId: homeInstallation,
  } satisfies TurnSpec;

  async function agentIdentity(userId = "alice", name = "Research") {
    await f.db.update(user).set({ emailVerified: true });
    const device = await registerDevice(f.db, userId, {
      installationId: turn.installationId,
      name: "Laptop",
      platform: "win32",
    });
    const [agent] = await f.db
      .insert(userAgents)
      .values({
        userId,
        organizationId: f.orgA,
        name,
        instructions: "",
        avatarCode: "100000",
        harness: "opencode",
        homeDeviceId: device.id,
      })
      .returning();
    const actor = await insertAgentActor(f.db, { organizationId: f.orgA, userAgentId: agent!.id });
    const identity = { organizationId: f.orgA, userId, actorEntityId: actor.entityId };
    return { actor, agentId: agent!.id, identity };
  }

  async function fixture() {
    const { actor, agentId, identity } = await agentIdentity();
    const human = createMessagingService(f.db, { organizationId: f.orgA, userId: "alice" });
    const project = await f.forActor(f.alice).projects.create({ name: "Work" });
    const call = async <K extends ServerToolName>(tool: K, input: WorkspaceApiRequest["input"]) =>
      // SAFETY: the result was parsed with the output schema registered for tool K.
      mcpTools[tool].output.parse(
        (await executeAgentTool(f.db, identity, tool, input, turn)).output,
      ) as McpOutput<K>;
    const createTask = async (input: WorkspaceApiRequest["input"]) => {
      const { requestId = crypto.randomUUID(), ...record } = input;
      return (
        await call("create_tasks", {
          requestId,
          records: [{ projectId: project.entityId, ...record }],
        })
      ).records[0]!.detail;
    };
    return { actor, agentId, identity, human, project, call, createTask };
  }

  async function setCreatedAt(id: string, createdAt: string) {
    await f.db
      .update(messagingMessages)
      .set({ createdAt: new Date(createdAt) })
      .where(eq(messagingMessages.id, id));
  }

  return {
    contextFor,
    executeRaw,
    executeCommittedTool,
    executeAgentTool,
    trackedTransactions,
    turn,
    agentIdentity,
    fixture,
    setCreatedAt,
  };
}
