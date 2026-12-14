import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { ActorType } from "@substrate/contracts/records";

import type { DatabaseExecutor } from "../../core/executor";
import type { RepositoryContext } from "../../core/repository-context";
import type { DeviceIdentity } from "../../core/session/device";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext } from "../../core/session/workspace";
import { proposalInput } from "../../features/agent-work/requests/proposals";
import { proposeToolCall } from "../../features/mcp/execution/proposals";
import { resolveAgentCall, type ServerTurn } from "../../features/mcp/execution/turn";
import { publishingTools } from "../../features/mcp/messaging/publishing";
import { createMessagingService } from "../../features/messaging/service";
import { createRepositories } from "../../repositories";
import type { setupDatabase } from "../database/database";
import { ownedAgent } from "./agents";
import { callerOf, turnContexts, type TurnSpec } from "./turns";

type Fixture = ReturnType<typeof setupDatabase>;

export async function ownerAgentWork(db: DatabaseExecutor, owner: SessionIdentity) {
  return (await createRepositories(db).forSession(owner)).agentWork;
}

export async function deviceAgentWork(db: DatabaseExecutor, identity: DeviceIdentity) {
  return (await createRepositories(db).forDeviceSession(identity)).agentWork;
}

export async function hostWork(db: DatabaseExecutor, identity: DeviceIdentity) {
  return (await createRepositories(db).forDeviceSession(identity)).host;
}

export async function agentWorkFixture(f: Fixture, name = "Research") {
  const agent = await ownedAgent(f, "alice", name);
  const alice = createMessagingService(f.db, { organizationId: f.orgA, userId: "alice" });
  const bob = createMessagingService(f.db, { organizationId: f.orgA, userId: "bob" });
  const dm = await alice.createConversation({ kind: "agent_dm", agentIds: [agent.agentId] });
  const owner = { userId: "alice", organizationId: f.orgA };
  const agentIdentity = { ...owner, actorEntityId: agent.actorId };
  const turn = turnContexts(f.db, agent);
  const inTurn = async <T>(
    spec: TurnSpec,
    work: (
      context: RepositoryContext,
      actor: { entityId: string; name: string; type: ActorType },
      live: ServerTurn,
    ) => Promise<T>,
  ) => {
    const context = await turn(spec);
    return f.db.transaction(async (tx) => {
      const resolved = await workspaceContext(tx, agentIdentity);
      const installationId = callerOf(spec, agent.identity.installationId);
      const live = (
        await resolveAgentCall(tx, { ...agentIdentity, installationId }, context)
      ).live();
      return work(resolved.context, resolved.actor, live);
    });
  };
  const call = async (tool: "reply", input: WorkspaceApiRequest["input"], spec: TurnSpec) => {
    const output = await inTurn(spec, (context, actor, live) =>
      publishingTools(context, agentIdentity, { ...actor, userAgentId: agent.agentId }, live).reply(
        mcpTools[tool].input.parse(input),
      ),
    );
    return mcpTools[tool].output.parse(output);
  };
  const propose = (tool: ServerToolName, input: WorkspaceApiRequest["input"], spec: TurnSpec) =>
    inTurn(spec, (context, actor, live) =>
      proposeToolCall(context, agentIdentity, { ...actor, userAgentId: agent.agentId }, live, {
        tool,
        input: proposalInput(mcpTools[tool].input.parse(input)),
      }),
    );
  return { agent, alice, bob, dm, owner, agentIdentity, turn, call, propose };
}
